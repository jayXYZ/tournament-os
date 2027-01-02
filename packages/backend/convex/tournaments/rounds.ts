import schema from "../schema";
import { v } from "convex/values";

import type { Id } from "../_generated/dataModel";
import { internalMutation, mutation, query } from "../_generated/server";
import type { MutationCtx } from "../_generated/server";
import { attendanceTotals } from "../model/attendance";
import { userError } from "../model/errors";
import {
  standingsReview,
  releaseStandings as release,
} from "../model/publicResults";
import { readRoundPrint, roundPrint } from "../model/roundPrint";
import {
  readStandingsCsv,
  csvScope,
  standingsCsv,
} from "../model/standingsCsv";
import {
  assignByeManually,
  changeTable as changeTableTransition,
  breakPairing as breakPairingTransition,
  pairPlayersManually,
  unpairedActiveRegistrations,
} from "../model/manualPairing";
import { pairingsNextStepValidator } from "../model/nextStep";
import { applyMatchResult } from "../model/matchResults";
import {
  phaseTimelines,
  requireCurrentPhase,
  requirePhase,
} from "../model/phases";
import { participationCounts } from "../model/participation";
import {
  advanceReviewedStep as advanceTransition,
  advanceTarget,
  analyzeProgression,
  cleanupRewoundRows as cleanupRows,
  completeRound as completeRoundTransition,
  generateNextRound as generateNextRoundTransition,
  liveRoundSummary,
  loadPhaseBoards,
  publishPairings as publishPairingsTransition,
  rewindLatestRound as rewindLatestRoundTransition,
  startTournament as startTournamentTransition,
} from "../model/progression";
import {
  drainStandings as drainRetiredStandings,
  staffStandings,
} from "../model/standings";
import {
  organizerRoundEntries,
  organizerPlayerName,
  organizerDropToken,
  registrationOrganizerLabel,
} from "../model/registrations";
import {
  matchPlayers,
  requireCompetition,
  requireMatch,
  requireOrganizerAccess,
  requireRound,
  matchesWithPlayers,
  setTableEmpty as setTableEmptyTransition,
  tournamentByPublicCode,
} from "../model/tournaments";
import {
  publicStanding,
  displayedPlayoffStatus,
  managedTournament,
  project,
  managedRound,
  managedPhase,
  storedDoc,
  managedTournamentView,
} from "../model/views";
import {
  participationCountsValidator,
  tournamentParticipationStatusValidator,
} from "../validators";

// Every mutation here is an adapter: auth + args + one call into
// model/progression, which owns the sequencing and the readiness rules.

export const advance = mutation({
  args: {
    tournamentId: v.id("tournaments"),
    expectedTarget: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const access = await requireOrganizerAccess(ctx, args.tournamentId);
    await advanceTransition(ctx, access, args.expectedTarget);
    return null;
  },
});

export const startTournament = mutation({
  args: { tournamentId: v.id("tournaments") },
  returns: v.id("tournamentRounds"),
  handler: async (ctx, args): Promise<Id<"tournamentRounds">> => {
    const access = await requireOrganizerAccess(ctx, args.tournamentId);
    return await startTournamentTransition(ctx, access);
  },
});

export const generateNextRound = mutation({
  args: { tournamentId: v.id("tournaments") },
  returns: v.id("tournamentRounds"),
  handler: async (ctx, args): Promise<Id<"tournamentRounds">> => {
    const access = await requireOrganizerAccess(ctx, args.tournamentId);
    return await generateNextRoundTransition(ctx, access);
  },
});

export const publishPairings = mutation({
  args: { roundId: v.id("tournamentRounds") },
  returns: v.id("tournamentRounds"),
  handler: async (ctx, args) => {
    const round = await requireRound(ctx, args.roundId);
    const access = await requireOrganizerAccess(ctx, round.tournamentId);
    return await publishPairingsTransition(ctx, access, args.roundId);
  },
});

// Held table moves and manual Swiss pairing edits. The model owns both
// sets of gates and invalidates the reviewed sheet in the same transaction.

export const changeTable = mutation({
  args: {
    roundId: v.id("tournamentRounds"),
    matchId: v.id("tournamentMatches"),
    from: v.number(),
    to: v.number(),
    expectedOccupant: v.union(v.id("tournamentMatches"), v.null()),
    expectedRevision: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const round = await ctx.db.get("tournamentRounds", args.roundId);
    if (!round)
      throw userError("This round was removed. Review the current pairings.");
    const { tournament, user } = await requireOrganizerAccess(
      ctx,
      round.tournamentId,
    );
    await changeTableTransition(ctx, { ...args, round, tournament, user });
    return null;
  },
});

export const breakPairing = mutation({
  args: { matchId: v.id("tournamentMatches") },
  returns: v.id("tournamentRounds"),
  handler: async (ctx, args): Promise<Id<"tournamentRounds">> => {
    const match = await requireMatch(ctx, args.matchId);
    const { tournament, user } = await requireOrganizerAccess(
      ctx,
      match.tournamentId,
    );
    return await breakPairingTransition(ctx, { tournament, user, match });
  },
});

export const pairPlayers = mutation({
  args: {
    roundId: v.id("tournamentRounds"),
    playerOneRegistrationId: v.id("tournamentRegistrations"),
    playerTwoRegistrationId: v.id("tournamentRegistrations"),
  },
  returns: v.id("tournamentMatches"),
  handler: async (ctx, args): Promise<Id<"tournamentMatches">> => {
    const round = await requireRound(ctx, args.roundId);
    const { tournament, user } = await requireOrganizerAccess(
      ctx,
      round.tournamentId,
    );
    return await pairPlayersManually(ctx, {
      tournament,
      user,
      round,
      playerOneRegistrationId: args.playerOneRegistrationId,
      playerTwoRegistrationId: args.playerTwoRegistrationId,
    });
  },
});

export const assignBye = mutation({
  args: {
    roundId: v.id("tournamentRounds"),
    registrationId: v.id("tournamentRegistrations"),
  },
  returns: v.id("tournamentMatches"),
  handler: async (ctx, args): Promise<Id<"tournamentMatches">> => {
    const round = await requireRound(ctx, args.roundId);
    const { tournament, user } = await requireOrganizerAccess(
      ctx,
      round.tournamentId,
    );
    return await assignByeManually(ctx, {
      tournament,
      user,
      round,
      registrationId: args.registrationId,
    });
  },
});

// The active players holding no pairing in the round — the pool the manual
// pairing picker offers, and the players the publish gate is waiting on.
export const listUnpairedPlayers = query({
  args: { roundId: v.id("tournamentRounds") },
  returns: v.array(
    v.object({
      registrationId: v.id("tournamentRegistrations"),
      playerName: v.optional(v.string()),
    }),
  ),
  handler: async (ctx, args) => {
    const round = await requireRound(ctx, args.roundId);
    await requireOrganizerAccess(ctx, round.tournamentId);
    const unpaired = await unpairedActiveRegistrations(
      ctx,
      round.tournamentId,
      args.roundId,
    );
    // Every entrant in play carries a name (the start gate), so the stamp
    // is the whole answer.
    return unpaired.map((registration) => ({
      registrationId: registration._id,
      playerName: registrationOrganizerLabel(registration),
    }));
  },
});

// Resolves everything an organizer result entry or adjudication needs —
// match, organizer access, phase, round, and pairing rows — and enforces
// that results only change while their round is active (see CONTEXT.md
// "Rewind": corrections are active-round-only).
async function requireAdjudicableMatch(
  ctx: MutationCtx,
  matchId: Id<"tournamentMatches">,
) {
  const match = await requireMatch(ctx, matchId);
  const { tournament, user } = await requireOrganizerAccess(
    ctx,
    match.tournamentId,
  );
  requireCompetition(tournament);
  const round = await requireRound(ctx, match.tournamentRoundId);
  // The round check alone lets a cancelled event through: cancelling leaves
  // its current round in progress, and the record it reached is what the
  // event page keeps showing, so it is frozen with the tournament. It gets
  // its own refusal, since that round still reads as active.
  if (tournament.lifecycle !== "in_progress") {
    throw userError("Tournament is not in progress");
  }
  if (round.roundStatus !== "in_progress") {
    throw userError(
      "Match results can only be recorded during an active round",
    );
  }
  return {
    match,
    tournament,
    user,
    round,
    phase: await requirePhase(ctx, match.tournamentPhaseId),
    players: await matchPlayers(ctx, matchId),
  };
}

export const recordMatchResult = mutation({
  args: {
    matchId: v.id("tournamentMatches"),
    playerOneRegistrationId: v.id("tournamentRegistrations"),
    playerTwoRegistrationId: v.id("tournamentRegistrations"),
    playerOneGameWins: v.number(),
    playerTwoGameWins: v.number(),
    gameDraws: v.optional(v.number()),
    // Interactive editors pin the table and result revision they opened.
    // A move retires the old slip. A report must not become an override.
    expectedTable: v.optional(v.number()),
    expectedResultRevisionId: v.optional(
      v.union(v.id("matchResultRevisions"), v.null()),
    ),
    // Optional note explaining a correction, stored on the result revision.
    note: v.optional(v.string()),
  },
  returns: v.id("tournamentMatches"),
  handler: async (ctx, args) => {
    const { match, phase, round, players, user } =
      await requireAdjudicableMatch(ctx, args.matchId);
    if (
      args.expectedTable !== undefined &&
      args.expectedTable !== match.tableNumber
    )
      throw userError(
        "This match moved. Check the new table and score slip before entering a result.",
      );
    if (
      args.expectedResultRevisionId !== undefined &&
      args.expectedResultRevisionId !== (match.currentResultRevisionId ?? null)
    ) {
      throw userError(
        "The result changed. Review the current score before saving.",
      );
    }
    const playerOne = players.find(
      (player) => player.playerId === args.playerOneRegistrationId,
    );
    const playerTwo = players.find(
      (player) => player.playerId === args.playerTwoRegistrationId,
    );
    if (!playerOne || !playerTwo) {
      throw new Error("Result players must match the pairing");
    }
    await applyMatchResult(ctx, {
      match,
      phase,
      round,
      players: [playerOne, playerTwo],
      playerOneGameWins: args.playerOneGameWins,
      playerTwoGameWins: args.playerTwoGameWins,
      gameDraws: args.gameDraws ?? 0,
      policy: {
        kind: "organizer",
        actor: user,
        note: cleanNote(args.note, "Result"),
      },
    });
    return args.matchId;
  },
});

// Empty and whitespace-only notes are dropped rather than stored.
function cleanNote(note: string | undefined, label: "Result" | "Table") {
  const trimmed = note?.trim();
  if (!trimmed) {
    return undefined;
  }
  if (trimmed.length > 500) {
    throw userError(`${label} note must be at most 500 characters`);
  }
  return trimmed;
}

export const setTableEmpty = mutation({
  args: {
    roundId: v.id("tournamentRounds"),
    matchId: v.id("tournamentMatches"),
    expectedRevision: v.number(),
    empty: v.boolean(),
    note: v.optional(v.string()),
  },
  returns: v.id("tournamentMatches"),
  handler: async (ctx, args) => {
    const match = await requireMatch(ctx, args.matchId);
    const access = await requireOrganizerAccess(ctx, match.tournamentId);
    return await setTableEmptyTransition(ctx, access, match, {
      ...args,
      note: cleanNote(args.note, "Table"),
    });
  },
});

export const completeRound = mutation({
  args: { roundId: v.id("tournamentRounds") },
  returns: v.id("tournamentRounds"),
  handler: async (ctx, args) => {
    const round = await requireRound(ctx, args.roundId);
    const access = await requireOrganizerAccess(ctx, round.tournamentId);
    return await completeRoundTransition(ctx, access, args.roundId);
  },
});

export const cleanupRewoundRows = internalMutation({
  args: {
    seats: v.array(v.id("tournamentMatchPlayers")),
    automatic: v.array(v.id("tournamentMatches")),
    byes: v.array(v.id("tournamentMatches")),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await cleanupRows(ctx, args);
    return null;
  },
});

export const drainStandings = internalMutation({
  args: { snapshotId: v.id("standingsSnapshots") },
  returns: v.null(),
  handler: async (ctx, args) => {
    await drainRetiredStandings(ctx, args);
    return null;
  },
});

export const rewindLatestRound = mutation({
  args: { tournamentId: v.id("tournaments") },
  returns: v.union(v.id("tournamentRounds"), v.null()),
  handler: async (ctx, args) => {
    const access = await requireOrganizerAccess(ctx, args.tournamentId);
    return await rewindLatestRoundTransition(ctx, access);
  },
});

export const getCurrentRound = query({
  args: { tournamentId: v.id("tournaments") },
  returns: v.union(managedRound, v.null()),
  handler: async (ctx, args) => {
    const { tournament } = await requireOrganizerAccess(ctx, args.tournamentId);
    requireCompetition(tournament);
    const phase = await requireCurrentPhase(ctx, tournament._id);
    if (!phase.phaseCurrentRound) {
      return null;
    }

    const round = await ctx.db.get("tournamentRounds", phase.phaseCurrentRound);
    return round && project(managedRound, round);
  },
});

const managedMatch = storedDoc("tournamentMatches").pick(
  "_id",
  "_creationTime",
  "tournamentId",
  "tournamentPhaseId",
  "tournamentRoundId",
  "tableNumber",
  "bracketSeat",
  "matchStatus",
  "reportedByRegistrationId",
  "currentResultRevisionId",
  "currentResultKind",
  "timeExtension",
  "timeExtensionRevision",
  "tableEmpty",
  "tableStatusRevision",
  "updatedAt",
);

const managedMatchPlayer = storedDoc("tournamentMatchPlayers").pick(
  "_id",
  "_creationTime",
  "tournamentMatchId",
  "playerId",
  "playerName",
  "opponentPlayerId",
  "matchPointsEarned",
  "gameWins",
  "gameLosses",
  "gameDraws",
  "isBye",
  "updatedAt",
);

// Players are named as they were when the round was paired. The organizer's
// labels come from listRoundPlayerLabels: they need the whole roster, which a
// reported result never changes.
export const listRoundPairings = query({
  // Omit the slice for the whole round (tournamentMatches.slice).
  args: { roundId: v.id("tournamentRounds"), slice: v.optional(v.number()) },
  returns: v.array(
    v.object({
      match: managedMatch,
      players: v.array(managedMatchPlayer),
    }),
  ),
  handler: async (ctx, args) => {
    const round = await requireRound(ctx, args.roundId);
    await requireOrganizerAccess(ctx, round.tournamentId);
    const pairings = await matchesWithPlayers(ctx, args.roundId, args.slice);
    return pairings.map(({ match, players }) => ({
      match: project(managedMatch, match),
      players: players.map((p) => project(managedMatchPlayer, p)),
    }));
  },
});

// Organizer-only names for the players of any round (organizerPlayerName).
// A player without one here keeps the name on the pairing.
export const listRoundPlayerLabels = query({
  args: { tournamentId: v.id("tournaments") },
  returns: v.array(
    v.object({
      registrationId: v.id("tournamentRegistrations"),
      label: v.string(),
    }),
  ),
  handler: async (ctx, args) => {
    await requireOrganizerAccess(ctx, args.tournamentId);
    const entries = await organizerRoundEntries(ctx, args.tournamentId);
    return [...entries.values()].flatMap((entry) => {
      const label = entry.accountRealName && organizerPlayerName(entry);
      return label ? [{ registrationId: entry._id, label }] : [];
    });
  },
});

// Takes either name for the event. The website asks by public code, which its
// URL carries, so the board loads beside the event rather than after it.
export const getPairingsBoard = query({
  args: {
    tournamentId: v.optional(v.id("tournaments")),
    publicCode: v.optional(v.string()),
  },
  returns: v.object({
    tournament: managedTournament.extend({
      ...schema.tables.tournamentClocks.validator.pick(
        "roundTimer",
        "progressionRevision",
      ).fields,
    }),
    phases: v.array(
      v.object({
        phase: managedPhase,
        rounds: v.array(managedRound),
        timeline: v.object({
          startRoundNumber: v.union(v.number(), v.null()),
          plannedRoundCount: v.union(v.number(), v.null()),
        }),
      }),
    ),
    nextStep: pairingsNextStepValidator,
    advanceTarget: v.string(),
    nextStartingTable: v.union(v.number(), v.null()),
    rewind: v.object({
      eligible: v.boolean(),
      reason: v.union(v.string(), v.null()),
      removedRoundNumber: v.union(v.number(), v.null()),
      reopenedRoundNumber: v.union(v.number(), v.null()),
    }),
    liveRound: v.union(
      v.null(),
      v.object({
        roundId: v.id("tournamentRounds"),
        roundNumber: v.number(),
        tableCount: v.number(),
        activeTableCount: v.number(),
        resultsIn: v.number(),
      }),
    ),
    field: participationCountsValidator.extend({
      confirmed: v.number(),
      active: v.number(),
    }),
    awaitingCheckIn: v.optional(v.number()),
    playersAwaitingDetails: v.array(
      v.object({
        registrationId: v.id("tournamentRegistrations"),
        label: v.union(v.string(), v.null()),
        dropToken: v.union(v.string(), v.null()),
      }),
    ),
  }),
  handler: async (ctx, args) => {
    const tournamentId =
      args.tournamentId ??
      (await tournamentByPublicCode(ctx, args.publicCode ?? ""))?._id;
    // Not a userError: that text would reach the caller, and a refusal for an
    // event they can't manage doesn't. An unknown code has to look the same.
    if (!tournamentId) throw new Error("Tournament not found");
    const { tournament } = await requireOrganizerAccess(ctx, tournamentId);
    const phaseBoards = await loadPhaseBoards(ctx, tournamentId);
    const analysis = await analyzeProgression(ctx, tournament, { phaseBoards });

    const { facts, nextStep, actions } = analysis;
    // Who is still playing. The participation module keeps the tally
    // current, so Registrations' "31 playing, 1 out" line costs one small
    // read. Every manager route subscribes to this board, and after a cut the
    // non-active roster it would otherwise scan is nearly the whole field.
    const counts = await participationCounts(ctx, tournament._id);
    const managed = await managedTournamentView(ctx, tournament);
    const confirmed = managed.confirmedRegistrationCount;
    const field = {
      confirmed,
      active:
        confirmed - (counts.dropped + counts.eliminated + counts.disqualified),
      ...counts,
    };

    // Derived from the same boards progression analyzes, so the timeline the
    // clients render can never disagree with nextStep.
    const timelines = phaseTimelines(phaseBoards);
    // The entrants holding the start (CONTEXT.md "Awaiting Player Details"),
    // from the roster progression already loaded, so the board can list
    // them beside its refusal with the resolution each one needs. Organizer-
    // only query: the label is the enrollment email for an unnamed entry.
    // Empty whenever the roster is not loaded (in play, finished).
    const playersAwaitingDetails = await Promise.all(
      (facts.playersAwaitingDetails ?? []).map(async (registration) => ({
        dropToken:
          facts.round === null
            ? await organizerDropToken(tournament, registration)
            : null,
        registrationId: registration._id,
        label: registrationOrganizerLabel(registration) ?? null,
      })),
    );
    return {
      tournament: {
        ...managed,
        roundTimer: facts.clock.roundTimer,
        progressionRevision: facts.clock.progressionRevision,
      },
      phases: phaseBoards.map(({ phase, rounds }, index) => ({
        phase: project(managedPhase, phase),
        rounds: rounds.map((round) => project(managedRound, round)),
        timeline: timelines[index],
      })),
      nextStep,
      advanceTarget: advanceTarget(analysis),
      nextStartingTable: facts.nextStartingTable,
      rewind: actions.rewind,
      liveRound: liveRoundSummary(facts),
      field,
      awaitingCheckIn:
        tournament.checkInEnabled && tournament.lifecycle === "upcoming"
          ? attendanceTotals(facts.activeRegistrations ?? []).awaiting
          : undefined,
      playersAwaitingDetails,
    };
  },
});

const managedStanding = storedDoc("roundStandings")
  .pick(
    "_id",
    "_creationTime",
    "tournamentId",
    "tournamentPhaseId",
    "tournamentRoundId",
    "playerId",
    "playerName",
    "rank",
    "matchPoints",
    "matchWins",
    "matchLosses",
    "matchDraws",
    "opponentMatchWinPct",
    "gameWinPct",
    "opponentGameWinPct",
    "eliminatedInRoundNumber",
    "sortKey",
    "updatedAt",
  )
  .extend({ playoffStatus: displayedPlayoffStatus });

export const listRoundStandings = query({
  // A chunk covers 256 ranks; omit it for the whole table.
  args: { roundId: v.id("tournamentRounds"), chunk: v.optional(v.number()) },
  returns: v.array(
    v.object({
      standing: managedStanding,
      playerName: v.optional(v.string()),
      registrationStatus: tournamentParticipationStatusValidator,
    }),
  ),
  handler: async (ctx, args) => {
    const round = await requireRound(ctx, args.roundId);
    const { tournament } = await requireOrganizerAccess(
      ctx,
      round.tournamentId,
    );
    const rows = await staffStandings(ctx, tournament, round, args.chunk);
    return rows.map(({ standing, entry }) => {
      const playerName = organizerPlayerName(
        entry ?? undefined,
        standing.playerName,
      );
      return {
        standing: { ...project(managedStanding, standing), playerName },
        playerName,
        registrationStatus: entry?.participationStatus ?? ("active" as const),
      };
    });
  },
});

// A fresh request key forces ConvexReactClient.query to cross the network
// for print approval even while a live preview is subscribed to this round.
export const getRoundPrint = query({
  args: {
    tournamentId: v.id("tournaments"),
    roundId: v.id("tournamentRounds"),
    kind: v.union(v.literal("pairings"), v.literal("standings")),
    requestKey: v.string(),
  },
  returns: roundPrint,
  handler: async (ctx, args) => {
    const { tournament } = await requireOrganizerAccess(ctx, args.tournamentId);
    if (
      tournament.format === "registration only" ||
      args.requestKey.length > 64
    )
      return null;
    return await readRoundPrint(ctx, tournament, args.roundId, args.kind);
  },
});

export const previewStandings = query({
  args: { roundId: v.id("tournamentRounds") },
  returns: v.union(
    v.null(),
    v.object({
      token: v.string(),
      final: v.boolean(),
      roundNumber: v.number(),
      rows: v.array(publicStanding),
      unranked: v.array(
        publicStanding.pick(
          "name",
          "matchWins",
          "matchLosses",
          "matchDraws",
          "matchPoints",
        ),
      ),
    }),
  ),
  handler: async (ctx, { roundId }) => {
    const round = await requireRound(ctx, roundId);
    const { tournament } = await requireOrganizerAccess(
      ctx,
      round.tournamentId,
    );
    const review = await standingsReview(ctx, tournament, roundId);
    if (!review) return null;
    return {
      token: review.token,
      final: review.final,
      roundNumber: round.roundNumber,
      unranked: review.rows.flatMap((row) => {
        if (!row.disqualified) return [];
        const { organizerName: name, values } = row;
        const { matchWins, matchLosses, matchDraws, matchPoints } = values;
        return [{ name, matchWins, matchLosses, matchDraws, matchPoints }];
      }),
      rows: review.rows.flatMap(
        ({ organizerName: name, values, disqualified }) =>
          disqualified ? [] : [{ name, ...values }],
      ),
    };
  },
});

export const releaseStandings = mutation({
  args: { roundId: v.id("tournamentRounds"), expectedToken: v.string() },
  returns: v.null(),
  handler: async (ctx, { roundId, expectedToken }) => {
    const round = await requireRound(ctx, roundId);
    const access = await requireOrganizerAccess(ctx, round.tournamentId);
    await release(ctx, access, roundId, expectedToken);
    return null;
  },
});

// Preview returns only the heading, count and token. Use a fresh request key
// on download to force a server read even when a preview is still cached.
export const getStandingsCsv = query({
  args: {
    tournamentId: v.id("tournaments"),
    roundId: v.id("tournamentRounds"),
    scope: csvScope,
    requestKey: v.string(),
    expectedToken: v.optional(v.string()),
  },
  returns: v.union(v.null(), standingsCsv),
  handler: async (ctx, args) => {
    const { tournament } = await requireOrganizerAccess(ctx, args.tournamentId);
    if (
      tournament.format === "registration only" ||
      args.requestKey.length > 64
    )
      return null;
    return readStandingsCsv(
      ctx,
      tournament,
      args.roundId,
      args.scope,
      args.expectedToken,
    );
  },
});
