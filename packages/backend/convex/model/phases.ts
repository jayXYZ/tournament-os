import {
  DEFAULT_BEST_OF,
  isBestOf,
  scoreEntryError,
  type BestOf,
} from "@paper-pairings/shared/match-structure";
import {
  DEFAULT_PLAYOFF_CUT_PLAYER_COUNT,
  MAX_TOURNAMENT_PHASES,
} from "@paper-pairings/shared/tournament-creation-utils";

import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { phaseDrafts } from "@paper-pairings/shared/draft";
import { userError } from "./errors";
import { MAX_TOURNAMENT_PLAYERS } from "./registrations";

export const SWISS_FORMAT = "swiss";
export const SINGLE_ELIMINATION_FORMAT = "single_elimination";

// The cut a phase feeding a playoff falls back to when none is configured
// (CONTEXT.md "Cut": into single elimination the default is a top-N cut).
// Shared with the creation form, which pre-fills the same default.
export { DEFAULT_PLAYOFF_CUT_PLAYER_COUNT };

export const BRACKET_REQUIRES_TWO_PLAYERS =
  "A playoff needs at least two entering players";

// Rounds are capped at 16 per phase; the phase cap is the shared
// MAX_TOURNAMENT_PHASES the creation form also enforces.
export const MAX_ROUNDS = 16;
export { MAX_TOURNAMENT_PHASES };

// A registration plays at most one match per round, so a player's
// live seats are bounded by the round cap times the phase cap. Seats
// pending rewind cleanup do not count toward this bound.
export const MAX_MATCHES_PER_PLAYER = MAX_ROUNDS * MAX_TOURNAMENT_PHASES;

export type TournamentPhaseCutoffInput =
  | { kind: "top_X_players"; playerCount: number }
  | { kind: "X_points_or_more"; matchPoints: number };

export type TournamentPhaseInput = {
  phaseOrder: number;
  phaseType?: "swiss" | "single_elimination";
  phaseRoundMode: "dynamic" | "fixed";
  phaseTotalRounds?: number;
  bestOf?: number;
  phaseCutoff?: TournamentPhaseCutoffInput | null;
  powerPairFinalRound?: boolean;
  playerMeeting?: boolean;
  keepDecks?: boolean;
};

export function defaultSwissRoundCount(playerCount: number) {
  if (playerCount <= 1) {
    return 1;
  }

  return Math.ceil(Math.log2(playerCount));
}

export async function requirePhase(
  ctx: QueryCtx,
  phaseId: Id<"tournamentPhases">,
) {
  const phase = await ctx.db.get("tournamentPhases", phaseId);
  if (!phase) {
    throw new Error("Tournament phase not found");
  }
  return phase;
}

// All phases in play order (bounded by the phase cap).
export async function phasesInOrder(
  ctx: QueryCtx,
  tournamentId: Id<"tournaments">,
) {
  return await ctx.db
    .query("tournamentPhases")
    .withIndex("by_tournamentId_and_phaseOrder", (q) =>
      q.eq("tournamentId", tournamentId),
    )
    .take(MAX_TOURNAMENT_PHASES);
}

export async function phaseByOrder(
  ctx: QueryCtx,
  tournamentId: Id<"tournaments">,
  phaseOrder: number,
) {
  const phase = await ctx.db
    .query("tournamentPhases")
    .withIndex("by_tournamentId_and_phaseOrder", (q) =>
      q.eq("tournamentId", tournamentId).eq("phaseOrder", phaseOrder),
    )
    .unique();
  return phase;
}

export async function swissPhasesInOrder(
  ctx: QueryCtx,
  tournamentId: Id<"tournaments">,
) {
  return (await phasesInOrder(ctx, tournamentId)).filter(
    (phase) => phase.phaseType === SWISS_FORMAT,
  );
}

export async function swissPhaseByOrder(
  ctx: QueryCtx,
  tournamentId: Id<"tournaments">,
  phaseOrder: number,
) {
  const phase = await phaseByOrder(ctx, tournamentId, phaseOrder);
  return phase?.phaseType === SWISS_FORMAT ? phase : null;
}

// The phase play is currently anchored to: the in-progress phase if one
// exists, otherwise the most recently completed phase (its final round stays
// "current" until the next phase starts), otherwise the first upcoming phase.
// Takes phases already in phaseOrder (as phasesInOrder returns them).
export function selectCurrentPhase(phases: Doc<"tournamentPhases">[]) {
  return (
    phases.find((phase) => phase.phaseStatus === "in_progress") ??
    [...phases].reverse().find((phase) => phase.phaseStatus === "completed") ??
    phases.find((phase) => phase.phaseStatus === "upcoming") ??
    null
  );
}

export async function swissPhaseOrNull(
  ctx: QueryCtx,
  tournamentId: Id<"tournaments">,
) {
  return selectCurrentPhase(await swissPhasesInOrder(ctx, tournamentId));
}

export async function currentPhaseOrNull(
  ctx: QueryCtx,
  tournamentId: Id<"tournaments">,
) {
  return selectCurrentPhase(await phasesInOrder(ctx, tournamentId));
}

export async function requireCurrentPhase(
  ctx: QueryCtx,
  tournamentId: Id<"tournaments">,
) {
  const phase = await currentPhaseOrNull(ctx, tournamentId);
  if (!phase) {
    throw new Error("Tournament phase is not configured");
  }
  return phase;
}

export async function requireSwissPhase(
  ctx: QueryCtx,
  tournamentId: Id<"tournaments">,
) {
  const phase = await swissPhaseOrNull(ctx, tournamentId);
  if (!phase) {
    throw new Error("Swiss phase is not configured");
  }
  return phase;
}

// A round's 1-based position within its phase. Round numbers are global
// across the tournament (Magic-style: an 8-round day 1 makes day 2 start at
// round 9), so comparisons against a phase's configured round count must use
// the offset from the phase's first round. Accepts a plain shape so it also
// works for a round that hasn't been inserted yet.
export async function roundNumberInPhase(
  ctx: QueryCtx,
  round: Pick<Doc<"tournamentRounds">, "tournamentPhaseId" | "roundNumber">,
) {
  const firstRound = await ctx.db
    .query("tournamentRounds")
    .withIndex("by_tournamentPhaseId_and_roundNumber", (q) =>
      q.eq("tournamentPhaseId", round.tournamentPhaseId),
    )
    .first();
  return round.roundNumber - (firstRound?.roundNumber ?? round.roundNumber) + 1;
}

export type PhaseTimeline = {
  // The phase's first global round number: taken from its real rounds when
  // any exist, otherwise projected from the rounds expected before it. Null
  // when an earlier dynamic phase hasn't resolved its round count — numbering
  // would show values that silently change later.
  startRoundNumber: number | null;
  // How many rounds the phase is expected to hold: its configured total (or
  // its real rounds if they exceed it), a finished phase's actual count, and
  // null for a dynamic phase still running — more rounds may follow.
  plannedRoundCount: number | null;
};

// The tournament's expected round layout, one entry per phase in phase
// order. Round numbers are global across the tournament (a later phase
// continues the numbering), so each phase's start is folded forward through
// the planned counts before it. This is the engine's one statement of that
// math: timeline clients render these numbers instead of re-deriving them.
export function phaseTimelines(
  phaseBoards: Array<{
    phase: Pick<Doc<"tournamentPhases">, "phaseStatus" | "phaseTotalRounds">;
    rounds: Array<Pick<Doc<"tournamentRounds">, "roundNumber">>;
  }>,
): PhaseTimeline[] {
  const timelines: PhaseTimeline[] = [];
  let nextRoundNumber: number | null = 1;
  for (const { phase, rounds } of phaseBoards) {
    const startRoundNumber: number | null =
      rounds.at(0)?.roundNumber ?? nextRoundNumber;
    // A finished phase's round count is final even if its planned total was
    // never resolved.
    const finished =
      phase.phaseStatus === "completed" || phase.phaseStatus === "cancelled";
    const plannedRoundCount =
      phase.phaseTotalRounds !== null
        ? Math.max(phase.phaseTotalRounds, rounds.length)
        : finished
          ? rounds.length
          : null;
    timelines.push({ startRoundNumber, plannedRoundCount });
    nextRoundNumber =
      startRoundNumber === null || plannedRoundCount === null
        ? null
        : startRoundNumber + plannedRoundCount;
  }
  return timelines;
}

// Round numbers are global across a tournament. Within a phase, the previous
// round is the preceding number; across a phase boundary it is the prior
// phase's final round.
export async function previousTournamentRound(
  ctx: QueryCtx,
  round: Doc<"tournamentRounds">,
): Promise<Doc<"tournamentRounds"> | null> {
  const phase = await requirePhase(ctx, round.tournamentPhaseId);
  const samePhaseRound = await ctx.db
    .query("tournamentRounds")
    .withIndex("by_tournamentPhaseId_and_roundNumber", (q) =>
      q
        .eq("tournamentPhaseId", round.tournamentPhaseId)
        .eq("roundNumber", round.roundNumber - 1),
    )
    .unique();
  if (samePhaseRound || phase.phaseOrder <= 1) {
    return samePhaseRound;
  }

  const previousPhase = await phaseByOrder(
    ctx,
    round.tournamentId,
    phase.phaseOrder - 1,
  );
  // A phase's phaseCurrentRound is its final round once the phase completes.
  return previousPhase?.phaseCurrentRound
    ? await ctx.db.get("tournamentRounds", previousPhase.phaseCurrentRound)
    : null;
}

// The tournament's latest completed round, or null before any round finishes.
// Later phases only have rounds once earlier ones finish, so walking the
// phases newest-first finds it — including the previous phase's final round
// while a new phase's first round is still being played. For reviewed
// publications the same walk can skip rounds without a release.
export async function latestCompletedRound(
  ctx: QueryCtx,
  tournamentId: Id<"tournaments">,
) {
  return (await latestCompletedRoundContext(ctx, tournamentId))?.round ?? null;
}

export async function latestCompletedRoundContext(
  ctx: QueryCtx,
  tournamentId: Id<"tournaments">,
  approvedOnly = false,
) {
  let latestCompleted: Doc<"tournamentRounds"> | undefined;
  const phases = await phasesInOrder(ctx, tournamentId);
  for (const phase of [...phases].reverse()) {
    const rounds = await ctx.db
      .query("tournamentRounds")
      .withIndex("by_tournamentPhaseId_and_roundNumber", (q) =>
        q.eq("tournamentPhaseId", phase._id),
      )
      .order("desc")
      .take(MAX_ROUNDS);
    for (const round of rounds) {
      if (round.roundStatus !== "completed") continue;
      // Even when publication lags, this round carries current name stamps.
      latestCompleted ??= round;
      if (!approvedOnly || round.standingsRelease)
        return { round, latestCompleted };
    }
  }
  return null;
}

// A phase's player-meeting seats in table order (the index sorts by
// tableNumber). Empty when the phase never held a meeting.
export async function meetingSeats(
  ctx: QueryCtx,
  phaseId: Id<"tournamentPhases">,
) {
  return await ctx.db
    .query("playerMeetingSeats")
    .withIndex("by_tournamentPhaseId_and_tableNumber", (q) =>
      q.eq("tournamentPhaseId", phaseId),
    )
    .take(MAX_TOURNAMENT_PLAYERS);
}

export type TournamentPhaseWriteInput = TournamentPhaseInput & {
  // An existing phase to reconcile into this slot; omitted for a new phase.
  phaseId?: Id<"tournamentPhases">;
};

// Deletes a phase's player-meeting seating snapshot. Only reshaping a phase
// through writePhases erases a meeting; the status transitions below merely
// re-stamp one.
async function clearPlayerMeetingSnapshot(
  ctx: MutationCtx,
  phase: Doc<"tournamentPhases">,
) {
  for (const seat of await meetingSeats(ctx, phase._id)) {
    await ctx.db.delete("playerMeetingSeats", seat._id);
  }
  // Phases are only reshaped before play, so this was the opening meeting.
  await ctx.db.patch("tournaments", phase.tournamentId, {
    meetingTable: undefined,
  });
}

// A draft replaces the player meeting, so changing the format to draft ends a
// meeting already seated: its seats and tables would otherwise hide the draft.
export async function retirePlayerMeetings(
  ctx: MutationCtx,
  tournamentId: Id<"tournaments">,
) {
  for (const phase of await phasesInOrder(ctx, tournamentId)) {
    if (phase.playerMeetingStatus === undefined) continue;
    await clearPlayerMeetingSnapshot(ctx, phase);
    await ctx.db.patch("tournamentPhases", phase._id, {
      playerMeetingStatus: undefined,
    });
  }
}

// The one writer of the tournamentPhases document shape. Reconciles the
// requested phase list against what exists for the tournament: validates the
// inputs (validPhaseInputs), deletes existing phases the request no longer
// names, patches the ones it keeps, and inserts the new ones — every path
// writing the same full shape, stated once below. Creation is simply the
// empty reconciliation (no existing phases, no phaseIds), so the tournament
// creators, the pre-start phase editor, and test seeding can never drift
// apart on what a phase document looks like. Returns the phase ids in play
// order.
export async function writePhases(
  ctx: MutationCtx,
  tournamentId: Id<"tournaments">,
  inputs: TournamentPhaseWriteInput[],
  now: number,
): Promise<Id<"tournamentPhases">[]> {
  const validated = validPhaseInputs(
    inputs.map(({ phaseId: _phaseId, ...phase }) => phase),
  );
  const existingPhases = await phasesInOrder(ctx, tournamentId);
  const existingById = new Map(
    existingPhases.map((phase) => [phase._id, phase]),
  );
  const requestedExistingIds = new Set<Id<"tournamentPhases">>();
  for (const input of inputs) {
    if (input.phaseId === undefined) {
      continue;
    }
    if (requestedExistingIds.has(input.phaseId)) {
      throw new Error("Tournament phase IDs must be unique");
    }
    if (!existingById.has(input.phaseId)) {
      throw new Error("Tournament phase does not belong to this tournament");
    }
    requestedExistingIds.add(input.phaseId);
  }

  for (const existing of existingPhases) {
    if (requestedExistingIds.has(existing._id)) {
      continue;
    }
    if (existing.playerMeetingStatus !== undefined) {
      await clearPlayerMeetingSnapshot(ctx, existing);
    }
    await ctx.db.delete("tournamentPhases", existing._id);
  }

  const orderedPhaseIds: Id<"tournamentPhases">[] = [];
  for (const [index, phase] of validated.entries()) {
    const existing =
      inputs[index].phaseId === undefined
        ? undefined
        : existingById.get(inputs[index].phaseId);
    // The meeting-snapshot reset rule, stated once: reshaping a phase erases
    // its meeting unless the new shape still holds the same one — only a
    // phase-1 Swiss phase with the meeting enabled can keep a snapshot.
    const resetMeeting =
      existing?.playerMeetingStatus !== undefined &&
      (phase.phaseOrder !== 1 ||
        phase.phaseType === SINGLE_ELIMINATION_FORMAT ||
        phase.playerMeeting !== true);
    if (existing && resetMeeting) {
      await clearPlayerMeetingSnapshot(ctx, existing);
    }

    const phaseFields = {
      phaseName: `Phase ${phase.phaseOrder}`,
      phaseType: phase.phaseType,
      phaseOrder: phase.phaseOrder,
      phaseStatus: "upcoming" as const,
      phaseRoundMode: phase.phaseRoundMode,
      phaseTotalRounds: phase.phaseTotalRounds,
      bestOf: phase.bestOf,
      phaseCurrentRound: undefined,
      phaseCutoff: phase.phaseCutoff,
      powerPairFinalRound: phase.powerPairFinalRound,
      playerMeeting: phase.playerMeeting,
      keepDecks: phase.keepDecks,
      ...(resetMeeting ? { playerMeetingStatus: undefined } : {}),
      updatedAt: now,
    };
    if (existing) {
      await ctx.db.patch("tournamentPhases", existing._id, phaseFields);
      orderedPhaseIds.push(existing._id);
    } else {
      orderedPhaseIds.push(
        await ctx.db.insert("tournamentPhases", {
          tournamentId,
          ...phaseFields,
        }),
      );
    }
  }
  return orderedPhaseIds;
}

// ── Phase status transitions ─────────────────────────────────────────────
//
// The phase state machine, in one place (the validators document the same
// shape from the schema side; cutoffs.ts consumes it):
//
//   phaseStatus       upcoming ─startPhase→ in_progress ─completePhase→
//                     completed; upcoming ─cancelPhase→ cancelled (skipped
//                     by early tournament completion). Rewinds run it
//                     backward: unwindPhaseStart returns a started phase to
//                     upcoming, reopenPhaseAtRound returns the phase owning
//                     a reopened round to in_progress.
//
//   playerMeetingStatus  undefined ─openPlayerMeeting→ "in_progress";
//                     any defined status ─startPhase→ "completed" (pairing
//                     the phase's first round is what completes a meeting);
//                     "completed" ─unwindPhaseStart→ "superseded" (the
//                     standings the seats were drawn from are gone, so the
//                     cut boundary must be re-drawn); any ─writePhases
//                     reshape→ undefined, seats deleted.
//
//   draftStatus       undefined ─openDraft→ "drafting" ─startBuilding→
//                     "building";
//                     from there the same "completed" and "superseded"
//                     stamps as a meeting. closeDraft undoes the draft: it
//                     returns to undefined and the seats are deleted. Phases cannot be
//                     reshaped while a first draft stands.
//
// Every phase status stamp in the app is one of these transitions;
// progression orchestrates around them but never patches a phase document
// directly.

// Puts a phase into play, anchored to its freshly paired first round.
// Pairing round 1 also ends any live player meeting, and re-completes a
// snapshot a rewind had stamped "superseded" (a cut may just have consumed
// it) — keyed on the status, not the setting, so a meeting started before
// the flag was frozen still closes cleanly, and a later rewind can
// supersede the snapshot again.
export async function startPhase(
  ctx: MutationCtx,
  phase: Doc<"tournamentPhases">,
  roundId: Id<"tournamentRounds">,
) {
  await ctx.db.patch("tournamentPhases", phase._id, {
    phaseStatus: "in_progress",
    phaseCurrentRound: roundId,
    ...(phase.playerMeetingStatus !== undefined
      ? { playerMeetingStatus: "completed" as const }
      : {}),
    ...(phase.draftStatus !== undefined
      ? { draftStatus: "completed" as const }
      : {}),
    updatedAt: Date.now(),
  });
}

// Advances the phase's current-round pointer to a newly paired round.
export async function advancePhaseCurrentRound(
  ctx: MutationCtx,
  phaseId: Id<"tournamentPhases">,
  roundId: Id<"tournamentRounds">,
) {
  await ctx.db.patch("tournamentPhases", phaseId, {
    phaseCurrentRound: roundId,
    updatedAt: Date.now(),
  });
}

// Marks a phase's play finished. phaseCurrentRound keeps pointing at its
// final round — that is how previousTournamentRound crosses phase
// boundaries.
export async function completePhase(
  ctx: MutationCtx,
  phaseId: Id<"tournamentPhases">,
) {
  await ctx.db.patch("tournamentPhases", phaseId, {
    phaseStatus: "completed",
    updatedAt: Date.now(),
  });
}

// Cancels a phase that will never be played: early tournament completion
// skips every remaining upcoming phase, since nobody advances through a
// skipped one.
export async function cancelPhase(
  ctx: MutationCtx,
  phaseId: Id<"tournamentPhases">,
) {
  await ctx.db.patch("tournamentPhases", phaseId, {
    phaseStatus: "cancelled",
    updatedAt: Date.now(),
  });
}

// A rewind reopened one of the phase's rounds: play anchors back to it, and
// a phase that had been stamped completed is in progress again.
export async function reopenPhaseAtRound(
  ctx: MutationCtx,
  phaseId: Id<"tournamentPhases">,
  roundId: Id<"tournamentRounds">,
) {
  await ctx.db.patch("tournamentPhases", phaseId, {
    phaseStatus: "in_progress",
    phaseCurrentRound: roundId,
    updatedAt: Date.now(),
  });
}

// Unwinds a phase's start: a rewind deleted the phase's only round, so it is
// upcoming again with no current round. A "completed" meeting snapshot goes
// to "superseded" — the meeting really happened and its seats stay on disk,
// but the standings they were drawn from are deleted in the same
// transaction, so the snapshot no longer proves who belongs in the field.
// The stamp is the explicit marker cutoffPartitionForNextPhase reads to
// re-draw the cut boundary from the corrected standings instead of taking
// the seats verbatim; re-pairing the phase's first round (startPhase) stamps
// it back to "completed". Uniform for a first phase too: no cut ever reads
// an order-1 phase, but "completed" must always mean the phase's first
// round is paired.
export async function unwindPhaseStart(
  ctx: MutationCtx,
  phase: Doc<"tournamentPhases">,
) {
  await ctx.db.patch("tournamentPhases", phase._id, {
    phaseStatus: "upcoming",
    phaseCurrentRound: undefined,
    ...(phase.playerMeetingStatus === "completed"
      ? { playerMeetingStatus: "superseded" as const }
      : {}),
    ...(phase.draftStatus === "completed"
      ? { draftStatus: "superseded" as const }
      : {}),
    updatedAt: Date.now(),
  });
}

// Opens the phase's player meeting once its seats are on disk (see
// startPlayerMeeting in model/progression.ts): the live meeting takes over
// the play surface until the phase's first round is paired.
export async function openPlayerMeeting(
  ctx: MutationCtx,
  phaseId: Id<"tournamentPhases">,
) {
  await ctx.db.patch("tournamentPhases", phaseId, {
    playerMeetingStatus: "in_progress",
    updatedAt: Date.now(),
  });
}

// The phase's draft is the seats written under this seating
// (model/draft.ts writeDraftSeats).
export async function openDraft(
  ctx: MutationCtx,
  phaseId: Id<"tournamentPhases">,
  draftSeating: number,
) {
  await ctx.db.patch("tournamentPhases", phaseId, {
    draftStatus: "drafting",
    draftSeating,
    updatedAt: Date.now(),
  });
}

export async function startBuilding(
  ctx: MutationCtx,
  phaseId: Id<"tournamentPhases">,
) {
  await ctx.db.patch("tournamentPhases", phaseId, {
    draftStatus: "building",
    updatedAt: Date.now(),
  });
}

// The phase has not drafted. Its seats stop counting here and are deleted
// in the background.
export async function closeDraft(
  ctx: MutationCtx,
  phase: Doc<"tournamentPhases">,
) {
  await ctx.db.patch("tournamentPhases", phase._id, {
    draftStatus: undefined,
    draftSeating: undefined,
    updatedAt: Date.now(),
  });
  if (phase.draftSeating !== undefined)
    await ctx.scheduler.runAfter(
      0,
      internal.tournaments.draft.drainDraftSeats,
      { phaseId: phase._id, seating: phase.draftSeating },
    );
}

export async function resolvePhaseTotalRounds(
  ctx: MutationCtx,
  phase: Doc<"tournamentPhases">,
  activePlayerCount: number,
) {
  if (phase.phaseType === SINGLE_ELIMINATION_FORMAT) {
    // The bracket's round count is a property of the field that enters it —
    // one round per halving of the smallest power-of-two bracket that fits —
    // so it resolves at start like a dynamic Swiss phase's. The progression
    // verdict has already refused a one-player field by the time this runs.
    if (activePlayerCount < 2) {
      throw userError(BRACKET_REQUIRES_TWO_PLAYERS);
    }
    const phaseTotalRounds = Math.ceil(Math.log2(activePlayerCount));
    if (phase.phaseTotalRounds !== phaseTotalRounds) {
      await ctx.db.patch("tournamentPhases", phase._id, {
        phaseTotalRounds,
        updatedAt: Date.now(),
      });
    }
    return phaseTotalRounds;
  }
  if (phase.phaseRoundMode === "fixed") {
    if (phase.phaseTotalRounds === null) {
      throw new Error("Fixed Swiss phase is missing a round count");
    }
    return phase.phaseTotalRounds;
  }

  const phaseTotalRounds = validRoundCount(
    defaultSwissRoundCount(activePlayerCount),
  );
  if (phase.phaseTotalRounds !== phaseTotalRounds) {
    await ctx.db.patch("tournamentPhases", phase._id, {
      phaseTotalRounds,
      updatedAt: Date.now(),
    });
  }
  return phaseTotalRounds;
}

export function requireResolvedPhaseTotalRounds(
  phase: Doc<"tournamentPhases">,
) {
  if (phase.phaseTotalRounds === null) {
    throw new Error("Phase round count is not resolved");
  }
  return phase.phaseTotalRounds;
}

// The one gate for a reported scoreline: the structure bounds derived from
// the phase's Match Structure, plus the phase-type draw rule — drawn matches
// are allowed only in Swiss and must include at least one game.
export function requireValidMatchResult(
  phase: Doc<"tournamentPhases">,
  playerOneGameWins: number,
  playerTwoGameWins: number,
  gameDraws = 0,
) {
  const error = scoreEntryError(
    phase.bestOf,
    phaseAllowsMatchDraws(phase),
    playerOneGameWins,
    playerTwoGameWins,
    gameDraws,
  );
  if (error !== null) {
    throw userError(error);
  }
}

// Whether a match in this phase may end with equal game wins. Sent to
// clients with the current match so their entry controls can refuse a draw
// up front instead of discovering the rule when the report is rejected.
export function phaseAllowsMatchDraws(
  phase: Pick<Doc<"tournamentPhases">, "phaseType">,
): boolean {
  return phase.phaseType !== SINGLE_ELIMINATION_FORMAT;
}

// A configured player meeting is a backend lifecycle prerequisite, not only a
// UI step. Once the meeting is in progress, pairing the phase's first round is
// what completes it. A drafting phase never holds one: the draft seats
// everyone already.
export function playerMeetingPending(
  tournament: Doc<"tournaments">,
  phase: Doc<"tournamentPhases">,
) {
  return (
    phase.playerMeeting === true &&
    phase.playerMeetingStatus === undefined &&
    !phaseDrafts(tournament, phase)
  );
}

export function validBestOf(value: number | undefined): BestOf {
  if (value === undefined) {
    return DEFAULT_BEST_OF;
  }
  if (!isBestOf(value)) {
    throw userError("Matches must be best of 1, 3, or 5");
  }
  return value;
}

export function validRoundCount(value: number) {
  const rounds = Math.trunc(value);
  if (!Number.isInteger(rounds) || rounds < 1 || rounds > 16) {
    throw userError("Swiss rounds must be between 1 and 16");
  }
  return rounds;
}

export function validPhaseCutoff(cutoff: TournamentPhaseCutoffInput) {
  if (cutoff.kind === "top_X_players") {
    const playerCount = Math.trunc(cutoff.playerCount);
    if (
      !Number.isInteger(playerCount) ||
      playerCount < 2 ||
      playerCount > MAX_TOURNAMENT_PLAYERS
    ) {
      throw userError(
        `A player-count cutoff must keep between 2 and ${MAX_TOURNAMENT_PLAYERS} players`,
      );
    }
    return { kind: cutoff.kind, playerCount };
  }
  const matchPoints = Math.trunc(cutoff.matchPoints);
  if (!Number.isInteger(matchPoints) || matchPoints < 1) {
    throw userError("A match-point cutoff must require at least 1 point");
  }
  return { kind: cutoff.kind, matchPoints };
}

export function validPhaseInputs(phases: TournamentPhaseInput[]) {
  if (phases.length < 1) {
    throw userError("At least one phase is required");
  }
  if (phases.length > MAX_TOURNAMENT_PHASES) {
    throw userError(
      `A tournament can have at most ${MAX_TOURNAMENT_PHASES} phases`,
    );
  }

  return phases.map((phase, index) => {
    const expectedOrder = index + 1;
    if (Math.trunc(phase.phaseOrder) !== expectedOrder) {
      throw userError("Tournament phases must be ordered starting at 1");
    }
    const phaseType = phase.phaseType ?? SWISS_FORMAT;
    if (
      phaseType === SINGLE_ELIMINATION_FORMAT &&
      index !== phases.length - 1
    ) {
      throw userError("Single elimination must be the final phase");
    }
    // Absent-default convention: store true or leave the field off entirely.
    const playerMeeting = phase.playerMeeting === true ? true : undefined;
    // On by default (CONTEXT.md "Power Pairing"). A bracket pairs by seed.
    const powerPairFinalRound =
      phaseType === SWISS_FORMAT
        ? (phase.powerPairFinalRound ?? true)
        : undefined;
    // The first phase of a draft event always drafts, so it has no choice.
    const keepDecks =
      phase.keepDecks === true && expectedOrder > 1
        ? (true as const)
        : undefined;
    // A cutoff cuts the field when its phase completes, so it needs a
    // following phase to cut into — of any type (CONTEXT.md "Cut"). Null
    // means no cut: every active player advances. Omitting the field takes
    // the default — no cut between Swiss phases, a top-N cut into the
    // playoff — so only an explicit null sends the whole surviving field
    // into the bracket. Whatever the cut hands the playoff, any entering
    // field of at least two plays: the bracket is the smallest power of two
    // that fits, with first-round byes for the top seeds when the field
    // falls short (CONTEXT.md "Bracket").
    const nextPhaseType =
      index === phases.length - 1
        ? null
        : (phases[index + 1].phaseType ?? SWISS_FORMAT);
    const rawCutoff = phase.phaseCutoff ?? null;
    if (rawCutoff !== null && nextPhaseType === null) {
      throw userError("A phase cutoff requires a following phase");
    }
    let phaseCutoff = rawCutoff === null ? null : validPhaseCutoff(rawCutoff);
    if (
      nextPhaseType === SINGLE_ELIMINATION_FORMAT &&
      phase.phaseCutoff === undefined
    ) {
      phaseCutoff = {
        kind: "top_X_players",
        playerCount: DEFAULT_PLAYOFF_CUT_PLAYER_COUNT,
      };
    }
    const bestOf = validBestOf(phase.bestOf);
    if (phaseType === SINGLE_ELIMINATION_FORMAT) {
      if (playerMeeting) {
        throw userError(
          "Player meetings are not supported for single elimination",
        );
      }
      return {
        phaseOrder: expectedOrder,
        phaseType,
        // The bracket's round count is a property of the field that enters
        // it — the previous phase's cut, or the starting roster when the
        // bracket is the first phase — so like a dynamic Swiss phase's it
        // resolves when the phase starts (resolvePhaseTotalRounds).
        phaseRoundMode: "dynamic" as const,
        phaseTotalRounds: null,
        bestOf,
        phaseCutoff: null,
        powerPairFinalRound,
        playerMeeting: undefined,
        keepDecks,
      };
    }
    if (phase.phaseRoundMode === "dynamic") {
      return {
        phaseOrder: expectedOrder,
        phaseType,
        phaseRoundMode: "dynamic" as const,
        phaseTotalRounds: null,
        bestOf,
        phaseCutoff,
        powerPairFinalRound,
        playerMeeting,
        keepDecks,
      };
    }

    return {
      phaseOrder: expectedOrder,
      phaseType,
      phaseRoundMode: "fixed" as const,
      phaseTotalRounds: validRoundCount(phase.phaseTotalRounds ?? 0),
      bestOf,
      phaseCutoff,
      powerPairFinalRound,
      playerMeeting,
      keepDecks,
    };
  });
}
