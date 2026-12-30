import { v, type Infer } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { attendanceRefusal } from "./attendance";
import { phaseDrafts } from "@paper-pairings/shared/draft";
import { playerMeetingPending } from "./phases";
import { playersAwaitingDetailsReason } from "./registrations";
import { allSeatWinnersDeparted } from "./singleElimination";
import { NO_AUTOMATIC_TABLE } from "./startingTable";
import { isPairingsVisibleToPlayers } from "./tournaments";
import type { ProgressionActions, ProgressionFacts } from "./progression";

const step = v.object({
  ready: v.boolean(),
  reason: v.union(v.string(), v.null()),
});

export const pairingsNextStepValidator = v.union(
  step.extend({ kind: v.literal("publishTournament") }),
  step.extend({
    kind: v.literal("startPlayerMeeting"),
    phaseId: v.id("tournamentPhases"),
  }),
  step.extend({
    kind: v.literal("startDraft"),
    phaseId: v.id("tournamentPhases"),
  }),
  step.extend({
    kind: v.literal("startDeckBuilding"),
    phaseId: v.id("tournamentPhases"),
  }),
  step.extend({ kind: v.literal("startTournament") }),
  step.extend({
    kind: v.literal("publishPairings"),
    roundId: v.id("tournamentRounds"),
  }),
  step.extend({ kind: v.literal("startTimer") }),
  step.extend({
    kind: v.literal("completeRound"),
    roundId: v.id("tournamentRounds"),
  }),
  step.extend({ kind: v.literal("generateNextRound") }),
  step.extend({ kind: v.literal("completeTournament") }),
  v.object({ kind: v.literal("tournamentCompleted") }),
  v.object({ kind: v.literal("tournamentCancelled") }),
);
export type PairingsNextStep = Infer<typeof pairingsNextStepValidator>;

// The organizer board's single recommended step, projected from the
// progression rulebook (model/progression.ts). This function performs no
// reads and re-derives no readiness rules: everything it branches on was
// computed once by analyzeProgression — the same facts and verdicts the
// mutations enforce — so the board can never disagree with what a mutation
// would accept. What it adds is presentation only: which allowed action to
// surface first, and reason strings phrased for the board (e.g. the
// unreported-match count) rather than for a thrown error.
export function pairingsNextStep(
  facts: ProgressionFacts,
  actions: ProgressionActions,
): PairingsNextStep {
  const { tournament, phase, round } = facts;
  if (tournament.lifecycle === "cancelled") {
    return { kind: "tournamentCancelled" };
  }
  if (tournament.lifecycle === "completed") {
    return { kind: "tournamentCompleted" };
  }

  if (tournament.lifecycle === "setup") {
    const reason =
      facts.phases.length > 0
        ? facts.publishRefusal
        : "Tournament phase is not configured";
    return { kind: "publishTournament", ready: reason === null, reason };
  }

  if (tournament.lifecycle !== "in_progress") {
    if (!phase) {
      return {
        kind: "startTournament",
        ready: false,
        reason: "Tournament phase is not configured",
      };
    }
    const registrationCount = facts.activeRegistrations?.length ?? 0;
    // The meeting is offered exactly once: after it starts (or completes) the
    // flag no longer matters and play falls through to startTournament, which
    // closes an in-progress meeting itself.
    const opening = openingStepKind(tournament, phase);
    if (opening) {
      const reason = attendanceRefusal(
        tournament,
        facts.activeRegistrations ?? [],
      );
      if (reason)
        return { kind: opening, ready: false, reason, phaseId: phase._id };
      return openingStep(
        opening,
        phase._id,
        registrationCount,
        facts.playersAwaitingDetails?.length ?? 0,
        facts.nextStartingTable,
      );
    }
    return {
      kind: "startTournament",
      ready: actions.startTournament.allowed,
      reason: actions.startTournament.reason,
    };
  }

  if (!phase || !round) {
    return {
      kind: "startTournament",
      ready: false,
      reason: "Current round not found",
    };
  }

  if (!isPairingsVisibleToPlayers(round)) {
    // Broken pairings (model/manualPairing.ts) can leave active players
    // without an opponent; publishing waits until every one is re-paired or
    // given a bye. Same fact the publishPairings mutation enforces.
    const unpairedCount = facts.unpairedActiveCount ?? 0;
    return {
      kind: "publishPairings",
      ready: unpairedCount === 0,
      reason:
        unpairedCount === 0
          ? null
          : `${unpairedCount} ${unpairedCount === 1 ? "player needs" : "players need"} an opponent or a bye`,
      roundId: round._id,
    };
  }
  if (round.roundStatus !== "completed") {
    // Once every match has a result, completing the round and posting standings
    // is the next step regardless of the timer (a round can finish without one
    // ever being started).
    if (facts.unreportedMatchCount === 0) {
      return {
        kind: "completeRound",
        ready: true,
        reason: null,
        roundId: round._id,
      };
    }
    // The round is being played but its timer was never started (or was
    // reset): starting it is the next step, so the organizer can do it from
    // anywhere and is reminded it exists.
    if (tournament.roundTimer?.roundId !== round._id) {
      return { kind: "startTimer", ready: true, reason: null };
    }
    return {
      kind: "completeRound",
      ready: false,
      reason: `${facts.unreportedMatchCount} ${facts.unreportedMatchCount === 1 ? "match still needs" : "matches still need"} a result`,
      roundId: round._id,
    };
  }

  if (
    phase.phaseTotalRounds === null ||
    (facts.roundInPhase ?? 1) < phase.phaseTotalRounds
  ) {
    // A bracket whose every remaining seat-holder has left cannot pair
    // another round — chained walkovers have no one to award, so completing
    // the tournament is the only move left (mirrors the entry-shortfall
    // case below).
    if (
      facts.bracketSeatWinners !== null &&
      allSeatWinnersDeparted(facts.bracketSeatWinners)
    ) {
      return { kind: "completeTournament", ready: true, reason: null };
    }
    return {
      kind: "generateNextRound",
      ready: actions.generateNextRound.allowed,
      reason: actions.generateNextRound.reason,
    };
  }

  // The phase's configured rounds are done: the next round (if any) belongs to
  // the next phase, which generateNextRound starts.
  const nextPhase = facts.nextUpcomingPhase;
  if (nextPhase && nextPhase.phaseOrder === phase.phaseOrder + 1) {
    // An entry shortfall (fewer than two entering players, whatever the next
    // phase's type) leaves the next phase unpairable; completing the
    // tournament is the only move left.
    if (facts.nextPhaseEntryShortfall) {
      return { kind: "completeTournament", ready: true, reason: null };
    }
    // A later phase can hold its own meeting (e.g. a day-2 seating) or draft
    // before its first round is paired. Same player-count gate as the
    // pre-start branch: seating rejects a pool of fewer than two players.
    const opening = openingStepKind(tournament, nextPhase);
    if (opening) {
      return openingStep(
        opening,
        nextPhase._id,
        facts.activeRegistrations?.length ?? 0,
        facts.playersAwaitingDetails?.length ?? 0,
        facts.nextStartingTable,
      );
    }
    return {
      kind: "generateNextRound",
      ready: actions.generateNextRound.allowed,
      reason: actions.generateNextRound.reason,
    };
  }
  return { kind: "completeTournament", ready: true, reason: null };
}

type OpeningStepKind =
  | "startPlayerMeeting"
  | "startDraft"
  | "startDeckBuilding";

// What a phase still has to hold before its first round can be paired.
function openingStepKind(
  tournament: Doc<"tournaments">,
  phase: Doc<"tournamentPhases">,
): OpeningStepKind | null {
  if (playerMeetingPending(tournament, phase)) return "startPlayerMeeting";
  if (!phaseDrafts(tournament, phase)) return null;
  if (phase.draftStatus === undefined) return "startDraft";
  return phase.draftStatus === "drafting" ? "startDeckBuilding" : null;
}

// Same gates openingField (model/progression.ts) enforces: a pool of at
// least two, none of them still awaiting player details. A meeting also needs
// tables free to seat it. Draft seats are numbered within a pod, so they don't.
function openingStep(
  kind: OpeningStepKind,
  phaseId: Id<"tournamentPhases">,
  registrationCount: number,
  awaitingDetailsCount: number,
  startingTable: number | null,
): PairingsNextStep {
  if (registrationCount < 2) {
    return {
      kind,
      ready: false,
      reason: "At least two active players are required",
      phaseId,
    };
  }
  if (awaitingDetailsCount > 0) {
    return {
      kind,
      ready: false,
      reason: playersAwaitingDetailsReason(awaitingDetailsCount),
      phaseId,
    };
  }
  if (kind === "startPlayerMeeting" && startingTable === null) {
    return { kind, ready: false, reason: NO_AUTOMATIC_TABLE, phaseId };
  }
  return { kind, ready: true, reason: null, phaseId };
}
