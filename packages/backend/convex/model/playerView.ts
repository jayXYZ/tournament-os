import { categories } from "../pushValues";
import { v, type Infer } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import {
  phaseAllowsMatchDraws,
  phasesInOrder,
  roundNumberInPhase,
  selectCurrentPhase,
} from "./phases";
import { dropConcedesMatch, storedOutcomeForPlayer } from "./matchResults";
import { listsOutdated, draftIsLive, draftSeatFor, podSeats } from "./draft";
import { publicIdentity } from "./participants";
import { currentUserOrNull } from "./access";
import { registrationForUser } from "./registrations";
import { listsReleased } from "./publication";
import { decklistPlayer, publishedDecklist } from "./publicResults";
import { isMatchFinished } from "./timer";
import {
  isPairingsVisibleToPlayers,
  isTwoPlayerTable,
  matchPlayers,
  playerMatchInRound,
  requireRound,
} from "./tournaments";
import {
  tournamentLifecycleValidator,
  tournamentParticipationStatusValidator,
  tournamentRoundStatusValidator,
  tournamentMatchStatusValidator,
  matchResultKindValidator,
  tournamentPhaseBestOfValidator,
  matchTimeExtensionValidator,
  matchOutcomeValidator,
} from "../validators";

export const alertSettings = v.object({
  inApp: categories,
  clockStarted: v.boolean(),
  reminder: v.boolean(),
});
const player = v.object({
  alerts: v.optional(alertSettings),
  tournament: v.object({
    name: v.string(),
    lifecycle: tournamentLifecycleValidator,
    // Players cannot report results while the organizer is suspended.
    suspended: v.optional(v.literal(true)),
  }),
  myRegistrationStatus: v.optional(tournamentParticipationStatusValidator),
  myRegistrationId: v.id("tournamentRegistrations"),
  dropToken: v.optional(v.string()),
});
const inRound = player.extend({
  round: v.object({
    roundNumber: v.number(),
    roundName: v.string(),
    roundStatus: tournamentRoundStatusValidator,
    isFinalRound: v.boolean(),
  }),
});

export const opponentDecklistLink = v.object({
  matchId: v.id("tournamentMatches"),
  token: v.string(),
});

const opponentSummary = v.union(
  v.null(),
  v.object({
    registrationId: v.id("tournamentRegistrations"),
    name: v.union(v.string(), v.null()),
    avatarUrl: v.union(v.string(), v.null()),
    decklist: v.optional(opponentDecklistLink),
  }),
);

export const playerViewValidator = v.union(
  player.extend({ kind: v.literal("not_started") }),
  player.extend({
    kind: v.literal("player_meeting"),
    meeting: v.object({
      phaseName: v.string(),
      tableNumber: v.union(v.number(), v.null()),
      seatmateName: v.union(v.string(), v.null()),
    }),
  }),
  player.extend({
    kind: v.literal("draft"),
    draft: v.object({
      stage: v.union(v.literal("drafting"), v.literal("building")),
      phaseName: v.string(),
      podNumber: v.number(),
      seatNumber: v.number(),
      // The whole pod in seat order. Seats run clockwise.
      seats: v.array(
        v.object({
          seatNumber: v.number(),
          name: v.union(v.string(), v.null()),
          // The player left the event. Their seat stays empty.
          left: v.boolean(),
        }),
      ),
    }),
  }),
  inRound.extend({ kind: v.literal("between_rounds") }),
  inRound.extend({
    kind: v.literal("no_match"),
    firstEligibleRound: v.optional(v.number()),
  }),
  inRound.extend({
    kind: v.literal("pairings_pending"),
    dropWouldConcede: v.boolean(),
  }),
  inRound.extend({
    kind: v.literal("match"),
    dropWouldConcede: v.boolean(),
    match: v.object({
      _id: v.id("tournamentMatches"),
      tableNumber: v.union(v.number(), v.null()),
      matchStatus: tournamentMatchStatusValidator,
      alertsRetired: v.optional(v.literal(true)),
      reportedByRegistrationId: v.union(
        v.id("tournamentRegistrations"),
        v.null(),
      ),
      currentResultKind: v.union(matchResultKindValidator, v.null()),
      bestOf: tournamentPhaseBestOfValidator,
      allowDraws: v.boolean(),
      timeExtension: v.union(
        v.null(),
        matchTimeExtensionValidator.pick("extensionMs", "overtimeCreditMs"),
      ),
    }),
    me: v.object({
      registrationId: v.id("tournamentRegistrations"),
      gameWins: v.union(v.number(), v.null()),
      gameLosses: v.union(v.number(), v.null()),
      gameDraws: v.union(v.number(), v.null()),
      isBye: v.boolean(),
      outcome: v.union(matchOutcomeValidator, v.null()),
    }),
    opponent: opponentSummary,
  }),
);

type PlayerView = Infer<typeof playerViewValidator>;

// The Player View (see CONTEXT.md): what this player faces in the tournament
// right now, always exactly one state.
export async function currentMatchForPlayer(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
  registration: Doc<"tournamentRegistrations">,
): Promise<PlayerView> {
  const { rows: _, ...view } = await playerViewWithRows(
    ctx,
    tournament,
    registration,
  );
  return view;
}

// The Player View with the documents a "match" was read from, for server code
// that needs more of them. Never return `rows` to a client.
export async function playerViewWithRows(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
  registration: Doc<"tournamentRegistrations">,
): Promise<
  PlayerView & {
    rows?: {
      match: Doc<"tournamentMatches">;
      round: Doc<"tournamentRounds">;
      players: Doc<"tournamentMatchPlayers">[];
      opponent: Doc<"tournamentRegistrations"> | null;
    };
  }
> {
  // The Round Timer is deliberately absent: it is a tournament-level fact
  // visible to spectators too, so clients read it from getPublicTournament.
  const base = {
    tournament: {
      name: tournament.name,
      lifecycle: tournament.lifecycle,
      suspended: tournament.suspended,
    },
    myRegistrationStatus: registration.participationStatus,
    myRegistrationId: registration._id,
  };

  // A compare-and-set precondition, never an authorization credential.
  // Bind the review to this seat and pairing (even after a rewind that
  // reuses the round number). A digest keeps held ids out of the response.
  async function dropReview(
    state: string,
    round?: Doc<"tournamentRounds">,
    match?: Doc<"tournamentMatches">,
    wouldConcede = false,
  ) {
    if (
      tournament.lifecycle !== "in_progress" ||
      registration.entryStatus !== "confirmed" ||
      registration.participationStatus !== "active"
    )
      return {};
    const bytes = new TextEncoder().encode(
      JSON.stringify([
        registration._id,
        registration.updatedAt,
        registration.factVersion,
        state,
        round?._id,
        match?._id,
        match?.currentResultRevisionId,
        wouldConcede,
      ]),
    );
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return { dropToken: btoa(String.fromCharCode(...new Uint8Array(digest))) };
  }

  const phases = await phasesInOrder(ctx, tournament._id);
  const phase = selectCurrentPhase(phases);

  // A live player meeting takes over the play surface: until the phase's
  // first round is paired, the player's "match" is their alphabetical seat.
  // Covers a phase-1 meeting (lifecycle "setup"/"upcoming", matching
  // where startPlayerMeeting allows one) and a later-phase meeting held
  // between phases (lifecycle "in_progress").
  const meetingPhase =
    tournament.lifecycle !== "completed" && tournament.lifecycle !== "cancelled"
      ? phases.find(
          (candidate) => candidate.playerMeetingStatus === "in_progress",
        )
      : undefined;
  if (meetingPhase) {
    const seat = await ctx.db
      .query("playerMeetingSeats")
      .withIndex("by_tournamentPhaseId_and_registrationId", (q) =>
        q
          .eq("tournamentPhaseId", meetingPhase._id)
          .eq("registrationId", registration._id),
      )
      .unique();
    // A later meeting fed by a cutoff is invitation-only: an active player
    // without a seat did not qualify and should remain on the completed-round
    // view. Phase-1 meetings preserve the existing late-registration fallback.
    const previousPhase =
      !seat && meetingPhase.phaseOrder > 1
        ? phases.find(
            ({ phaseOrder }) => phaseOrder === meetingPhase.phaseOrder - 1,
          )
        : undefined;
    const excludedByCutoff =
      !seat && (previousPhase?.phaseCutoff ?? null) !== null;
    if (!excludedByCutoff) {
      let seatmateName: string | null = null;
      if (seat) {
        const tableSeats = await ctx.db
          .query("playerMeetingSeats")
          .withIndex("by_tournamentPhaseId_and_tableNumber", (q) =>
            q
              .eq("tournamentPhaseId", meetingPhase._id)
              .eq("tableNumber", seat.tableNumber),
          )
          .take(2);
        // Player-facing: the seat's stamped name is name-only (see
        // startPlayerMeeting's seating snapshot), so a nameless seatmate
        // shows as null here rather than by email.
        seatmateName =
          tableSeats.find((other) => other._id !== seat._id)?.playerName ??
          null;
      }
      return {
        kind: "player_meeting" as const,
        ...base,
        ...(await dropReview(meetingPhase._id)),
        meeting: {
          phaseName:
            meetingPhase.phaseName ?? `Phase ${meetingPhase.phaseOrder}`,
          // null: registered after a non-cutoff seating snapshot.
          tableNumber: seat?.tableNumber ?? null,
          seatmateName,
        },
      };
    }
  }

  // A live draft does the same until its first round is paired: where the
  // player sits decides who they play. Someone without a seat missed the cut
  // and stays on the last round, as does a player who has left.
  const draftPhase =
    (tournament.lifecycle === "upcoming" ||
      tournament.lifecycle === "in_progress") &&
    registration.entryStatus === "confirmed" &&
    registration.participationStatus === "active"
      ? phases.find(draftIsLive)
      : undefined;
  const mySeat =
    draftPhase && (await draftSeatFor(ctx, draftPhase._id, registration._id));
  if (draftPhase && mySeat) {
    const seats = await podSeats(ctx, draftPhase._id, mySeat.podNumber);
    return {
      kind: "draft" as const,
      ...base,
      // The seat, not the phase: undoing the draft and seating it again keeps
      // the phase, but the player reviewed a draft that no longer exists.
      ...(await dropReview(mySeat._id)),
      draft: {
        stage: draftPhase.draftStatus === "building" ? "building" : "drafting",
        phaseName: draftPhase.phaseName ?? `Phase ${draftPhase.phaseOrder}`,
        podNumber: mySeat.podNumber,
        seatNumber: mySeat.seatNumber,
        seats: await Promise.all(
          seats.map(async ({ registrationId, seatNumber }) => {
            const seated = await ctx.db.get(
              "tournamentRegistrations",
              registrationId,
            );
            return {
              seatNumber,
              // The player-safe name only, never an enrollment email.
              name: seated?.playerName ?? null,
              left:
                seated?.entryStatus !== "confirmed" ||
                seated.participationStatus !== "active",
            };
          }),
        ),
      },
    };
  }

  if (
    tournament.lifecycle === "setup" ||
    tournament.lifecycle === "upcoming" ||
    !phase?.phaseCurrentRound
  ) {
    return {
      kind: "not_started" as const,
      ...base,
      ...(await dropReview("waiting")),
    };
  }

  const round = await requireRound(ctx, phase.phaseCurrentRound);
  // Round numbers are global across phases, so the phase's round count is
  // compared against the round's position within the phase.
  const isFinalRoundOfPhase =
    phase.phaseTotalRounds !== null &&
    (await roundNumberInPhase(ctx, round)) >= phase.phaseTotalRounds;
  // The tournament's final round is the last round of the last phase: a
  // later phase means more rounds follow even after this phase ends.
  const lastPhase = !phases.some(
    ({ phaseOrder }) => phaseOrder === phase.phaseOrder + 1,
  );
  const roundSummary = {
    roundNumber: round.roundNumber,
    roundName: round.roundName,
    roundStatus: round.roundStatus,
    isFinalRound: isFinalRoundOfPhase && lastPhase,
  };
  if (
    round.roundStatus !== "completed" &&
    registration.participationStatus === "active" &&
    registration.lateEntry?.roundIds.includes(round._id)
  ) {
    // Admission fixes eligibility even while pairings and history are held.
    return {
      kind: "no_match" as const,
      ...base,
      round: roundSummary,
      firstEligibleRound: registration.lateEntry.roundIds.length + 1,
      ...(await dropReview("missed", round)),
    };
  }
  if (!isPairingsVisibleToPlayers(round)) {
    // Inactive registrations can still belong to this round when a player
    // drops after pairings are generated. Preserve the pending state for
    // those players, but do not promise a future pairing to dropped or
    // eliminated players who were excluded before this round was paired.
    const pending = await playerMatchInRound(ctx, registration._id, round._id);
    if (registration.participationStatus !== "active" && !pending) {
      return { kind: "no_match" as const, ...base, round: roundSummary };
    }
    const dropWouldConcede = pending
      ? dropConcedesMatch(
          round,
          pending.match,
          (await matchPlayers(ctx, pending.match._id)).length,
        )
      : false;
    return {
      kind: "pairings_pending" as const,
      ...base,
      round: roundSummary,
      dropWouldConcede,
      ...(await dropReview("held", round, pending?.match, dropWouldConcede)),
    };
  }
  if (round.roundStatus === "completed") {
    return {
      kind: "between_rounds" as const,
      ...base,
      round: roundSummary,
      ...(await dropReview("between", round)),
    };
  }

  const found = await playerMatchInRound(ctx, registration._id, round._id);
  if (!found) {
    return {
      kind: "no_match" as const,
      ...base,
      round: roundSummary,
      ...(await dropReview("unpaired", round)),
    };
  }

  const { match, myRow } = found;
  const players = await matchPlayers(ctx, match._id);
  const opponentRow = players.find((player) => player._id !== myRow._id);
  const opponentEntry =
    opponentRow &&
    (await ctx.db.get("tournamentRegistrations", opponentRow.playerId));
  let opponent: Infer<typeof opponentSummary> = null;
  if (opponentRow) {
    const identity = await publicIdentity(ctx, opponentEntry ?? null);
    opponent = {
      registrationId: opponentRow.playerId,
      name: identity.name,
      avatarUrl: identity.avatarUrl,
      decklist: await matchDecklistLink(ctx, {
        tournament,
        phases,
        phase,
        round,
        match,
        players,
        registration,
        opponent: opponentEntry ?? null,
      }),
    };
  }

  // The player's side of the recorded result — the shared stored-outcome
  // reader, never a re-derivation from game counts (see
  // storedOutcomeForPlayer in model/matchResults.ts).
  const outcome = await storedOutcomeForPlayer(ctx, match, registration._id);

  const dropWouldConcede = dropConcedesMatch(round, match, players.length);
  return {
    rows: { match, round, players, opponent: opponentEntry ?? null },
    kind: "match" as const,
    ...base,
    round: roundSummary,
    // Server truth for the drop dialog: same predicate the drop mutations
    // apply, so the warning cannot drift from what a drop will do.
    dropWouldConcede,
    ...(await dropReview("released", round, match, dropWouldConcede)),
    match: {
      _id: match._id,
      tableNumber: match.tableNumber ?? null,
      matchStatus: match.matchStatus,
      ...(round.alertsRetired ? { alertsRetired: true as const } : {}),
      reportedByRegistrationId: match.reportedByRegistrationId ?? null,
      // A concession from a mid-match drop completes the match with no
      // reporting player; without the kind, the client cannot tell it
      // apart from an organizer-entered result.
      currentResultKind: match.currentResultKind ?? null,
      // The phase's Match Structure, so result entry can cap game wins at
      // what the structure allows instead of hardcoding best-of-3.
      bestOf: phase.bestOf,
      // The phase-type draw rule, so result entry can refuse equal game
      // wins up front where the report would be rejected.
      allowDraws: phaseAllowsMatchDraws(phase),
      // The match's time extension, if staff granted one: clients shift the
      // round timer by it (shared timer-utils extendRoundTimer) so this
      // match's players count down to their own deadline. Only the timer
      // inputs cross; who set it and why stays staff-side. A finished match
      // has no time left to run, so its players are back on the round clock.
      timeExtension:
        match.timeExtension && !isMatchFinished(match)
          ? {
              extensionMs: match.timeExtension.extensionMs,
              overtimeCreditMs: match.timeExtension.overtimeCreditMs,
            }
          : null,
    },
    me: {
      registrationId: registration._id,
      gameWins: myRow.gameWins ?? null,
      gameLosses: myRow.gameLosses ?? null,
      gameDraws: myRow.gameDraws ?? null,
      isBye: myRow.isBye,
      outcome,
    },
    opponent,
  };
}

// Called only for the player's current released pairing. Both F12 audiences
// admit confirmed players, including at private events without an invite.
async function matchDecklistLink(
  ctx: QueryCtx,
  {
    tournament,
    phases,
    phase,
    round,
    match,
    players,
    registration,
    opponent,
  }: {
    tournament: Doc<"tournaments">;
    phases: Doc<"tournamentPhases">[];
    phase: Doc<"tournamentPhases">;
    round: Doc<"tournamentRounds">;
    match: Doc<"tournamentMatches">;
    players: Doc<"tournamentMatchPlayers">[];
    registration: Doc<"tournamentRegistrations">;
    opponent: Doc<"tournamentRegistrations"> | null;
  },
) {
  if (listsOutdated(phases, phase)) return undefined;
  if (
    tournament.lifecycle !== "in_progress" ||
    tournament.pendingCleanup ||
    !(await listsReleased(ctx, tournament, phases)) ||
    phase.phaseStatus !== "in_progress" ||
    round.roundStatus !== "in_progress" ||
    round.tournamentId !== tournament._id ||
    round.tournamentPhaseId !== phase._id ||
    match.tournamentId !== tournament._id ||
    match.tournamentPhaseId !== phase._id ||
    match.matchStatus !== "upcoming" ||
    match.currentResultRevisionId !== undefined ||
    !isTwoPlayerTable(match, players) ||
    registration.entryStatus !== "confirmed" ||
    registration.participationStatus !== "active"
  )
    return undefined;
  if (
    !opponent ||
    opponent.tournamentId !== tournament._id ||
    opponent.participationStatus !== "active" ||
    opponent.lateEntry?.roundIds.includes(round._id)
  )
    return undefined;
  const player = decklistPlayer(opponent);
  if (!player) return undefined;

  // A stale-link check, never a credential. Bind both seats and the list's
  // eligibility period without giving the match reader a directory URL.
  const bytes = new TextEncoder().encode(
    JSON.stringify([match._id, registration._id, opponent._id, player.code]),
  );
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return {
    matchId: match._id,
    token: btoa(String.fromCharCode(...new Uint8Array(digest))),
  };
}

export async function opponentDecklist(
  ctx: QueryCtx,
  { matchId, token }: Infer<typeof opponentDecklistLink>,
) {
  const user = await currentUserOrNull(ctx);
  if (!user) return null;
  const match = await ctx.db.get("tournamentMatches", matchId);
  if (!match) return null;
  const tournament = await ctx.db.get("tournaments", match.tournamentId);
  if (
    !tournament ||
    tournament.pendingCleanup ||
    tournament.format === "registration only"
  )
    return null;
  const registration = await registrationForUser(ctx, tournament._id, user._id);
  if (registration?.entryStatus !== "confirmed") return null;

  // Recompute the player's own view on every read. A link cannot select an
  // opponent, follow a replacement match or bypass a hold.
  const view = await playerViewWithRows(ctx, tournament, registration);
  if (
    view.kind !== "match" ||
    view.match._id !== matchId ||
    view.opponent?.decklist?.token !== token
  )
    return null;
  const opponent = view.rows?.opponent;
  return opponent ? publishedDecklist(ctx, opponent) : null;
}
