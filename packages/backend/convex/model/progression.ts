import { closeWaiting } from "./waitlist";
import { expireStaff } from "./eventStaff";
import { LAST_TABLE, heldTablesValid } from "./fixedTables";
import {
  NO_AUTOMATIC_TABLE,
  laterStartingTable,
  meetingRefusal,
  nextStartingTable,
} from "./startingTable";
import { startBuildClock, startTimer } from "./timer";
import {
  deleteDraftSeats,
  draftIsLive,
  draftRefusal,
  deckDraft,
  draftSeats,
  podDraft,
  writeDraftSeats,
} from "./draft";
import { publishRefusal, visibilityOnCancel } from "./organizationReview";
import { deleteInvite } from "./invites";
import {
  onDemandHours,
  onDemandRegistration,
} from "@paper-pairings/shared/event-start";
import {
  onDemandFieldComplete,
  requestOnDemandStart,
  requireHoursAhead,
  scheduleOnDemandHours,
} from "./onDemand";
import { mayActAlone } from "./access";
import {
  closedRegistration,
  logRegistration,
  registrationFieldsFor,
  scheduleOpening,
  type RegistrationChoice,
} from "./registrationState";
import { recordFact, recordPairing } from "./outbox";
import {
  deleteEmptySeries,
  requestNextSession,
  stopRepeatingDated,
} from "./series";
import { unpublishedTimes } from "./seriesSessions";
import { closeConductHistory } from "./conductRetention";
import { phaseDrafts } from "@paper-pairings/shared/draft";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { attendanceRefusal, attendanceTotals } from "./attendance";
import { logAuditEvent } from "./auditLog";
import { userError } from "./errors";
import { OPEN_ORDER_STATUSES, syncOrganizationPaymentHold } from "./payments";
import { deleteResultRevisionsForMatch } from "./matchResults";
import {
  type CutoffPartition,
  activeRegistrationsInRankOrder,
  cutoffPartitionForNextPhase,
  cutoffQualifiers,
} from "./cutoffs";
import { filterUnpaired } from "./manualPairing";
import { type PairingsNextStep, pairingsNextStep } from "./nextStep";
import {
  buildDraftBracketPairings,
  buildSingleEliminationPairings,
  createRoundWithPairings,
  createSingleEliminationRoundWithPairings,
  draftSeatsFormBracket,
  firstPhaseBracketSeedOrder,
} from "./pairing";
import {
  SINGLE_ELIMINATION_FORMAT,
  SWISS_FORMAT,
  advancePhaseCurrentRound,
  cancelPhase,
  completePhase,
  currentPhaseOrNull,
  openPlayerMeeting,
  phasesInOrder,
  playerMeetingPending,
  previousTournamentRound,
  reopenPhaseAtRound,
  requireCurrentPhase,
  requirePhase,
  requireResolvedPhaseTotalRounds,
  resolvePhaseTotalRounds,
  roundNumberInPhase,
  selectCurrentPhase,
  setDraftStatus,
  startPhase,
  swissPhaseByOrder,
  unwindPhaseStart,
} from "./phases";
import {
  eliminateNonQualifiers,
  eliminatePlayers,
  restoreEliminationsForRewind,
} from "./participation";
import {
  MAX_TOURNAMENT_PLAYERS,
  activeRegistrations,
  comparePlayersAlphabetically,
  participantRegistrations,
  playersAwaitingDetailsReason,
  registrationHasUsableName,
  unnamedRegistrations,
} from "./registrations";
import {
  allSeatWinnersDeparted,
  planSingleEliminationPairings,
  singleEliminationRoundName,
  singleEliminationSeatWinners,
  type BracketSeatWinner,
} from "./singleElimination";
import {
  type RoundMatchWithPlayers,
  standingsInRankOrder,
  replaceStandingsForRound,
} from "./standings";
import {
  type TournamentAccess,
  PAIRINGS_REWIND_RECORDED_RESULT_REASON,
  isPairingsVisibleToPlayers,
  requireRound,
  requireCompetition,
  requireSetupEditable,
  requireTournament,
  roundHasRecordedResult,
  roundMatches,
  roundMatchesWithPlayers,
} from "./tournaments";

// The tournament-progression module: the one place that knows how a
// tournament moves forward (start → play rounds → cut → next phase →
// complete) and backward (rewind). Its interface is the transitions
// themselves plus `analyzeProgression`, the single rulebook both the
// pairings-board read path and every mutation consult — so what the board
// offers and what a mutation accepts can never drift apart.

const TOURNAMENT_NOT_IN_PROGRESS = "Tournament is not in progress";
const MUST_BE_PUBLISHED_FIRST =
  "Tournament must be published before it can start";
const MUST_START_WITH_FIRST_PHASE =
  "Tournament must start with its first phase";
const PLAYER_MEETING_REQUIRED = "Player meeting must be started first";
const AT_LEAST_TWO_PLAYERS = "At least two active players are required";
const PHASE_NOT_CONFIGURED = "Tournament phase is not configured";
const NO_ROUND_YET = "Round one hasn't been paired yet";
const ROUND_NOT_COMPLETED = "Current round must be completed first";
const ROUND_NOT_IN_PROGRESS = "Current round is not in progress";
const ONLY_CURRENT_ROUND_COMPLETABLE =
  "Only the current round can be completed";
const ALL_RESULTS_REQUIRED =
  "All matches need results before completing the round";
export const ALL_PLAYERS_MUST_BE_PAIRED =
  "Every active player needs an opponent or a bye first";
const ALL_ROUNDS_GENERATED = "All configured rounds have been generated";
const NEXT_PHASE_UNPLAYED =
  "The next phase has not been played; generate its first round instead";
const REWIND_REQUIRES_IN_PROGRESS =
  "Only an in-progress tournament can be rewound";
const REWIND_REQUIRES_ACTIVE_ROUND =
  "Only the current active round can be rewound";
// Not a dead end, just not pairable as it stands: completeTournament is
// allowed from this exact state (it runs the same partition), and when
// dropped players still hold places in the field, reinstating one is the
// only move that makes the phase playable — say so instead of leaving the
// organizer to guess.
const CUTOFF_TOO_FEW_QUALIFIERS =
  "The phase cutoff leaves fewer than two qualifying players; complete the tournament instead";
const CUTOFF_TOO_FEW_QUALIFIERS_HELD_PLACES =
  "The phase cutoff leaves fewer than two qualifying players; reinstate a dropped player who still holds a place in the field, or complete the tournament";
const BRACKET_NO_LIVE_PLAYERS =
  "Every remaining bracket player has left the tournament; complete the tournament instead";

export type PhaseBoard = {
  phase: Doc<"tournamentPhases">;
  rounds: Doc<"tournamentRounds">[];
};

// Everything the progression rulebook reads, loaded once per analysis. All
// verdicts and the board's recommended next step derive from this snapshot,
// which is what makes them incapable of disagreeing: there is no second
// place the same question gets answered from fresh reads.
export type ProgressionFacts = {
  tournament: Doc<"tournaments">;
  // Why review of the organization's name keeps this draft, or a start time
  // published with it, from publishing.
  // Loaded only during setup.
  publishRefusal: string | null;
  phases: Doc<"tournamentPhases">[];
  // The phase play is anchored to (selectCurrentPhase) and its current round.
  phase: Doc<"tournamentPhases"> | null;
  round: Doc<"tournamentRounds"> | null;
  // The round's 1-based position within its phase (round numbers are global
  // across the tournament). Non-null whenever `round` is.
  roundInPhase: number | null;
  // Where the next draw starts numbering its tables. Null before play when no
  // automatic table is available.
  nextStartingTable: number | null;
  // Loaded only while the current round is in progress (rewind needs them).
  previousRound: Doc<"tournamentRounds"> | null;
  matchesWithPlayers: RoundMatchWithPlayers[] | null;
  unreportedMatchCount: number;
  currentRoundHasRecordedResult: boolean;
  // Active players holding no pairing in the current round. Computed only
  // while the round's pairings are still organizer-only — the window where
  // breaking a pairing (model/manualPairing.ts) can leave a player without
  // an opponent — and null everywhere else. Publishing pairings and
  // completing the round both require it to be zero.
  unpairedActiveCount: number | null;
  // Loaded only in the states whose rules read the roster: pre-start, and
  // between rounds when a later phase could start.
  activeRegistrations: Doc<"tournamentRegistrations">[] | null;
  // The active players still awaiting a usable name (CONTEXT.md "Awaiting
  // Player Details"), from the same roster load; null whenever it is. Play
  // cannot start — the first round cannot be paired, the first meeting
  // cannot be seated — while any remain: every entrant included in play
  // must have a name other players can see.
  playersAwaitingDetails: Doc<"tournamentRegistrations">[] | null;
  // The completed bracket round's winners in bracket seat order (departed
  // winners included — their seats advance and the walkover materializes at
  // pairing; see model/singleElimination.ts). Loaded only between bracket
  // rounds, where the next-round verdict and mutation need them; null
  // everywhere else.
  bracketSeatWinners: BracketSeatWinner[] | null;
  // The first later phase still waiting to be played, and whether its entry
  // requirement can be met from the completed round's standings. The cutoff
  // partition is kept so the mutation that applies the cut reuses the walk
  // the verdict already paid for. The shortfall is true when fewer than two
  // players would enter the next phase — one player can pair nothing,
  // whatever the phase's type (a one-player bracket is never played;
  // CONTEXT.md "Bracket").
  nextUpcomingPhase: Doc<"tournamentPhases"> | null;
  laterUpcomingPhases: Doc<"tournamentPhases">[];
  nextPhaseCutoffPartition: CutoffPartition | null;
  nextPhaseEntryShortfall: boolean;
  // Players the next round would leave out because they never drafted the
  // decks its phase is played with (model/draft.ts draftRefusal).
  undrafted: Doc<"tournamentRegistrations">[];
};

// A verdict either allows an action — carrying everything the transition
// needs so it re-derives nothing — or names the reason it is refused, with
// the exact message the mutation throws.
export type ProgressionVerdict<TPayload = Record<never, never>> =
  | ({ allowed: true; reason: null } & TPayload)
  | { allowed: false; reason: string };

export type RewindAvailability = {
  eligible: boolean;
  reason: string | null;
  removedRoundNumber: number | null;
  reopenedRoundNumber: number | null;
};

export type ProgressionActions = {
  startTournament: ProgressionVerdict<{
    phase: Doc<"tournamentPhases">;
    registrations: Doc<"tournamentRegistrations">[];
    startingTable: number;
  }>;
  completeRound: ProgressionVerdict<{
    phase: Doc<"tournamentPhases">;
    round: Doc<"tournamentRounds">;
    matchesWithPlayers: RoundMatchWithPlayers[];
    roundInPhase: number;
  }>;
  generateNextRound: ProgressionVerdict<
    {
      phase: Doc<"tournamentPhases">;
      round: Doc<"tournamentRounds">;
    } & (
      | {
          mode: "continuePhase";
          // Non-null exactly when the phase is single elimination: the seat
          // winners the next round is paired from.
          bracketSeatWinners: BracketSeatWinner[] | null;
        }
      | {
          mode: "startNextPhase";
          nextPhase: Doc<"tournamentPhases">;
          cutoffPartition: CutoffPartition | null;
        }
    )
  >;
  completeTournament: ProgressionVerdict<{
    phase: Doc<"tournamentPhases">;
    skippedPhases: Doc<"tournamentPhases">[];
  }>;
  rewind: RewindAvailability;
};

export type ProgressionAnalysis = {
  facts: ProgressionFacts;
  actions: ProgressionActions;
  nextStep: PairingsNextStep;
  phaseBoards: PhaseBoard[];
};

export async function loadPhaseBoards(
  ctx: QueryCtx,
  tournamentId: Id<"tournaments">,
): Promise<PhaseBoard[]> {
  const phases = await phasesInOrder(ctx, tournamentId);
  return await Promise.all(
    phases.map(async (phase) => ({
      phase,
      rounds: await ctx.db
        .query("tournamentRounds")
        .withIndex("by_tournamentPhaseId_and_roundNumber", (q) =>
          q.eq("tournamentPhaseId", phase._id),
        )
        .take(64),
    })),
  );
}

export async function analyzeProgression(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
  prefetched?: { phaseBoards?: PhaseBoard[] },
): Promise<ProgressionAnalysis> {
  requireCompetition(tournament);
  const phaseBoards =
    prefetched?.phaseBoards ?? (await loadPhaseBoards(ctx, tournament._id));
  const phases = phaseBoards.map(({ phase }) => phase);
  const phase = selectCurrentPhase(phases);
  const board =
    phaseBoards.find(({ phase: candidate }) => candidate._id === phase?._id) ??
    null;

  let round: Doc<"tournamentRounds"> | null = null;
  let roundInPhase: number | null = null;
  if (phase?.phaseCurrentRound) {
    const fromBoard = board?.rounds.find(
      (candidate) => candidate._id === phase.phaseCurrentRound,
    );
    round = fromBoard ?? (await requireRound(ctx, phase.phaseCurrentRound));
    roundInPhase =
      fromBoard && board
        ? round.roundNumber - board.rounds[0].roundNumber + 1
        : await roundNumberInPhase(ctx, round);
  }

  const opening = awaitsRoundOne(tournament, round);

  const matchesWithPlayers =
    round?.roundStatus === "in_progress"
      ? await roundMatchesWithPlayers(ctx, round._id)
      : null;
  const unreportedMatchCount = (matchesWithPlayers ?? []).reduce(
    (count, { match }) =>
      match.matchStatus === "completed" ? count : count + 1,
    0,
  );
  const currentRoundHasRecordedResult =
    matchesWithPlayers !== null && roundHasRecordedResult(matchesWithPlayers);
  const previousRound =
    round?.roundStatus === "in_progress"
      ? await previousTournamentRound(ctx, round)
      : null;

  const laterUpcomingPhases = phase
    ? phases.filter(
        (candidate) =>
          candidate.phaseOrder > phase.phaseOrder &&
          candidate.phaseStatus === "upcoming",
      )
    : [];
  const nextUpcomingPhase = laterUpcomingPhases.at(0) ?? null;

  // Only Swiss pairings can be broken. A bracket seat walked over at
  // pairing stays vacant even if its previous winner is reinstated.
  const heldSwiss =
    phase?.phaseType === SWISS_FORMAT &&
    round?.roundStatus === "in_progress" &&
    !isPairingsVisibleToPlayers(round);
  const registrations =
    opening ||
    heldSwiss ||
    (round?.roundStatus === "completed" && nextUpcomingPhase !== null)
      ? await activeRegistrations(ctx, tournament._id)
      : null;
  const unpairedActiveCount =
    heldSwiss && round && registrations !== null
      ? filterUnpaired(registrations, matchesWithPlayers ?? [], round._id)
          .length
      : null;
  const playersAwaitingDetails =
    registrations !== null ? unnamedRegistrations(registrations) : null;

  // Between bracket rounds the rulebook needs the completed round's seat
  // winners: the next round is paired from them, and a bracket whose every
  // remaining seat-holder has left cannot be paired at all.
  const bracketSeatWinners =
    round?.roundStatus === "completed" &&
    phase?.phaseType === SINGLE_ELIMINATION_FORMAT &&
    phase.phaseTotalRounds !== null &&
    (roundInPhase ?? 1) < phase.phaseTotalRounds
      ? await singleEliminationSeatWinners(ctx, round._id)
      : null;

  // Whether the next phase's entry requirement can be met from the completed
  // round's standings. The finished phase's configured cutoff decides who
  // enters — whatever the next phase's type — and any phase type can play
  // any entering field of at least two: a bracket sizes itself to the field
  // with byes for the top seeds when it falls short. One computation feeds
  // the board's completeTournament offer, generateNextRound's refusal, and
  // completeTournament's skip-unplayable-phase permission.
  let nextPhaseCutoffPartition: CutoffPartition | null = null;
  let nextPhaseEntryShortfall = false;
  if (round?.roundStatus === "completed" && phase && nextUpcomingPhase) {
    if (phase.phaseCutoff !== null) {
      nextPhaseCutoffPartition = await cutoffPartitionForNextPhase(
        ctx,
        round._id,
        phase.phaseCutoff,
        nextUpcomingPhase,
      );
    }
    const enteringPlayerCount =
      nextPhaseCutoffPartition?.qualifiers.length ?? registrations?.length ?? 0;
    nextPhaseEntryShortfall = enteringPlayerCount < 2;
  }

  // The phase the next round belongs to: the opening one before play, the
  // current one while it has rounds left, then the following one. A bracket
  // under way pairs its seat winners, so nobody new can turn up in it.
  const continuesPhase =
    round?.roundStatus === "completed" &&
    phase !== null &&
    (phase.phaseTotalRounds === null ||
      (roundInPhase ?? 1) < phase.phaseTotalRounds);
  const pairedPhase = opening || continuesPhase ? phase : nextUpcomingPhase;
  const pairedDraft =
    pairedPhase &&
    !(continuesPhase && pairedPhase.phaseType === SINGLE_ELIMINATION_FORMAT) &&
    (pairedPhase.draftStatus !== undefined ||
      !phaseDrafts(tournament, pairedPhase))
      ? deckDraft(phases, pairedPhase)
      : null;
  let undrafted: Doc<"tournamentRegistrations">[] = [];
  if (
    pairedDraft &&
    (opening ||
      (tournament.lifecycle === "in_progress" &&
        round?.roundStatus === "completed"))
  ) {
    const entering =
      (continuesPhase ? null : nextPhaseCutoffPartition?.qualifiers) ??
      registrations ??
      (await activeRegistrations(ctx, tournament._id));
    const seated = new Set(
      (await draftSeats(ctx, pairedDraft._id)).map(
        (seat) => seat.registrationId,
      ),
    );
    undrafted = entering.filter(({ _id }) => !seated.has(_id));
  }

  const facts: ProgressionFacts = {
    tournament,
    publishRefusal:
      tournament.lifecycle === "setup"
        ? timetableRefusal(
            tournament,
            await unpublishedTimes(ctx, tournament),
            await ctx.db.get("organizations", tournament.organizationId),
          )
        : null,
    phases,
    phase,
    round,
    roundInPhase,
    nextStartingTable: await nextStartingTable(ctx, tournament, round),
    previousRound,
    matchesWithPlayers,
    unreportedMatchCount,
    currentRoundHasRecordedResult,
    unpairedActiveCount,
    activeRegistrations: registrations,
    playersAwaitingDetails,
    bracketSeatWinners,
    nextUpcomingPhase,
    laterUpcomingPhases,
    nextPhaseCutoffPartition,
    nextPhaseEntryShortfall,
    undrafted,
  };
  const actions = deriveProgressionActions(facts);
  return {
    facts,
    actions,
    nextStep: pairingsNextStep(facts, actions),
    phaseBoards,
  };
}

// The in-progress round's result progress, for the organizer overview's live
// band. Derived from the facts progression already loaded — no extra reads —
// so the counts can never disagree with nextStep's completeRound gate:
// tableCount - resultsIn is exactly unreportedMatchCount.
export type LiveRoundSummary = {
  roundId: Id<"tournamentRounds">;
  roundNumber: number;
  // Matches with two seated players. Byes are counted apart: they have no
  // table and carry an awarded result from pairing time (CONTEXT.md "Bye").
  tableCount: number;
  // Published, unresolved tables still in play. Ghosts still owe results.
  activeTableCount: number;
  byeCount: number;
  resultsIn: number;
  // Subset of resultsIn still attributed to a player (CONTEXT.md "Reported Result").
  playerReportedCount: number;
};

export function liveRoundSummary(
  facts: ProgressionFacts,
): LiveRoundSummary | null {
  const { round, matchesWithPlayers } = facts;
  if (
    !round ||
    round.roundStatus !== "in_progress" ||
    matchesWithPlayers === null
  ) {
    return null;
  }
  const published =
    facts.tournament.lifecycle === "in_progress" &&
    isPairingsVisibleToPlayers(round);
  let tableCount = 0;
  let activeTableCount = 0;
  let byeCount = 0;
  let resultsIn = 0;
  let playerReportedCount = 0;
  for (const { match, players } of matchesWithPlayers) {
    if (players.some((player) => player.isBye)) {
      byeCount += 1;
      continue;
    }
    tableCount += 1;
    if (match.matchStatus === "completed") {
      resultsIn += 1;
      if (match.reportedByRegistrationId !== undefined) {
        playerReportedCount += 1;
      }
    } else if (
      published &&
      players.length === 2 &&
      match.tableNumber !== undefined &&
      match.matchStatus === "upcoming" &&
      !match.tableEmpty
    ) {
      activeTableCount += 1;
    }
  }
  return {
    roundId: round._id,
    roundNumber: round.roundNumber,
    tableCount,
    activeTableCount,
    byeCount,
    resultsIn,
    playerReportedCount,
  };
}

function disallowed(reason: string): { allowed: false; reason: string } {
  return { allowed: false, reason };
}

function deriveProgressionActions(facts: ProgressionFacts): ProgressionActions {
  return {
    startTournament: startTournamentVerdict(facts),
    completeRound: completeRoundVerdict(facts),
    generateNextRound: generateNextRoundVerdict(facts),
    completeTournament: completeTournamentVerdict(facts),
    rewind: rewindAvailability(facts),
  };
}

// Round one comes next: the event hasn't started, or it has drafted and has no
// round yet (still drafting, building decks, or round one was rewound).
export function awaitsRoundOne(
  { lifecycle }: Pick<Doc<"tournaments">, "lifecycle">,
  round: Doc<"tournamentRounds"> | null,
) {
  return (
    lifecycle === "upcoming" || (lifecycle === "in_progress" && round === null)
  );
}

function startTournamentVerdict(
  facts: ProgressionFacts,
): ProgressionActions["startTournament"] {
  const { tournament, phase } = facts;
  if (!awaitsRoundOne(tournament, facts.round)) {
    return disallowed(MUST_BE_PUBLISHED_FIRST);
  }
  if (!phase) {
    return disallowed(PHASE_NOT_CONFIGURED);
  }
  // Defensive: pre-start the current phase is the first upcoming one, so a
  // later phase here means the phase records are inconsistent. Any phase
  // type may open the tournament — a first-phase bracket seeds from the
  // tournament's random seed (CONTEXT.md "Bracket").
  if (phase.phaseOrder !== 1) {
    return disallowed(MUST_START_WITH_FIRST_PHASE);
  }
  const registrations = facts.activeRegistrations ?? [];
  const refusal = attendanceRefusal(tournament, registrations);
  if (refusal) return disallowed(refusal);
  if (playerMeetingPending(tournament, phase)) {
    return disallowed(PLAYER_MEETING_REQUIRED);
  }
  const unseated = draftRefusal(tournament, phase, facts.undrafted);
  if (unseated) return disallowed(unseated);
  if (registrations.length < 2) {
    return disallowed(AT_LEAST_TWO_PLAYERS);
  }
  // Every entrant paired into round 1 needs a name other players can see:
  // an entry enrolled by email that nobody has named yet, or a nameless
  // account, holds the start until the organizer names it, the player signs
  // in with a name, or the entry is removed (CONTEXT.md "Awaiting Player
  // Details").
  const awaitingDetails = facts.playersAwaitingDetails ?? [];
  if (awaitingDetails.length > 0) {
    return disallowed(playersAwaitingDetailsReason(awaitingDetails.length));
  }
  const startingTable = facts.nextStartingTable;
  if (startingTable === null) return disallowed(NO_AUTOMATIC_TABLE);
  return { allowed: true, reason: null, phase, registrations, startingTable };
}

function completeRoundVerdict(
  facts: ProgressionFacts,
): ProgressionActions["completeRound"] {
  const { tournament, phase, round } = facts;
  if (tournament.lifecycle !== "in_progress") {
    return disallowed(TOURNAMENT_NOT_IN_PROGRESS);
  }
  if (!phase || !round) {
    return disallowed(ONLY_CURRENT_ROUND_COMPLETABLE);
  }
  if (round.roundStatus !== "in_progress") {
    return disallowed(ROUND_NOT_IN_PROGRESS);
  }
  if (facts.unreportedMatchCount > 0) {
    return disallowed(ALL_RESULTS_REQUIRED);
  }
  // Completing an unpublished round publishes its pairings as part of the
  // public record (executeCompleteRound), so it honors the same gate
  // publishPairings does: no active player may be left without a pairing
  // by a broken pairing (model/manualPairing.ts).
  if ((facts.unpairedActiveCount ?? 0) > 0) {
    return disallowed(ALL_PLAYERS_MUST_BE_PAIRED);
  }
  return {
    allowed: true,
    reason: null,
    phase,
    round,
    matchesWithPlayers: facts.matchesWithPlayers ?? [],
    roundInPhase: facts.roundInPhase ?? 1,
  };
}

function generateNextRoundVerdict(
  facts: ProgressionFacts,
): ProgressionActions["generateNextRound"] {
  const { tournament, phase, round } = facts;
  if (tournament.lifecycle !== "in_progress") {
    return disallowed(TOURNAMENT_NOT_IN_PROGRESS);
  }
  if (!phase || !round) {
    return disallowed(NO_ROUND_YET);
  }
  if (round.roundStatus !== "completed") {
    return disallowed(ROUND_NOT_COMPLETED);
  }
  if (
    phase.phaseTotalRounds === null ||
    (facts.roundInPhase ?? 1) < phase.phaseTotalRounds
  ) {
    // A bracket round is paired from the completed round's seat winners.
    // When every one of them has left the tournament, chained walkovers have
    // no one left to award — the bracket is over, whatever its configured
    // round count says.
    if (
      facts.bracketSeatWinners !== null &&
      allSeatWinnersDeparted(facts.bracketSeatWinners)
    ) {
      return disallowed(BRACKET_NO_LIVE_PLAYERS);
    }
    const unseated = draftRefusal(tournament, phase, facts.undrafted);
    if (unseated) return disallowed(unseated);
    return {
      allowed: true,
      reason: null,
      phase,
      round,
      mode: "continuePhase",
      bracketSeatWinners: facts.bracketSeatWinners,
    };
  }

  const nextPhase = facts.nextUpcomingPhase;
  if (!nextPhase) {
    return disallowed(ALL_ROUNDS_GENERATED);
  }
  if (playerMeetingPending(tournament, nextPhase)) {
    return disallowed(PLAYER_MEETING_REQUIRED);
  }
  const unseated = draftRefusal(tournament, nextPhase, facts.undrafted);
  if (unseated) return disallowed(unseated);
  if (facts.nextPhaseEntryShortfall) {
    // With no cut configured the shortfall is a plain thin field; with one,
    // the cut is what left the phase short, and held places name the one
    // recovery move besides completion.
    if (facts.nextPhaseCutoffPartition === null) {
      return disallowed(AT_LEAST_TWO_PLAYERS);
    }
    return disallowed(
      facts.nextPhaseCutoffPartition.heldPlaces.length > 0
        ? CUTOFF_TOO_FEW_QUALIFIERS_HELD_PLACES
        : CUTOFF_TOO_FEW_QUALIFIERS,
    );
  }
  return {
    allowed: true,
    reason: null,
    phase,
    round,
    mode: "startNextPhase",
    nextPhase,
    cutoffPartition: facts.nextPhaseCutoffPartition,
  };
}

function completeTournamentVerdict(
  facts: ProgressionFacts,
): ProgressionActions["completeTournament"] {
  const { tournament, phase, round } = facts;
  if (tournament.lifecycle !== "in_progress") {
    return disallowed(TOURNAMENT_NOT_IN_PROGRESS);
  }
  if (!phase || !round) {
    return disallowed(NO_ROUND_YET);
  }
  if (round.roundStatus !== "completed") {
    return disallowed(ROUND_NOT_COMPLETED);
  }
  // Between phases the current phase is already "completed" and its final
  // round has been played, so the checks above pass. Without this guard the
  // tournament could be marked completed while a playable later phase is
  // still upcoming, permanently stranding it. An unplayable next phase may
  // be skipped: one left with fewer than two entering players, whatever its
  // type. Phases after it are unplayable too — nobody advances through a
  // skipped phase — so they are all cancelled when the skip happens.
  if (facts.nextUpcomingPhase && !facts.nextPhaseEntryShortfall) {
    return disallowed(NEXT_PHASE_UNPLAYED);
  }
  return {
    allowed: true,
    reason: null,
    phase,
    skippedPhases: facts.laterUpcomingPhases,
  };
}

function rewindAvailability(facts: ProgressionFacts): RewindAvailability {
  const { tournament, round } = facts;
  if (tournament.lifecycle !== "in_progress") {
    return {
      eligible: false,
      reason: REWIND_REQUIRES_IN_PROGRESS,
      removedRoundNumber: null,
      reopenedRoundNumber: null,
    };
  }
  if (!round || round.roundStatus !== "in_progress") {
    return {
      eligible: false,
      reason: round ? REWIND_REQUIRES_ACTIVE_ROUND : NO_ROUND_YET,
      removedRoundNumber: round?.roundNumber ?? null,
      reopenedRoundNumber: null,
    };
  }
  const hasResult = facts.currentRoundHasRecordedResult;
  return {
    eligible: !hasResult,
    reason: hasResult ? PAIRINGS_REWIND_RECORDED_RESULT_REASON : null,
    removedRoundNumber: round.roundNumber,
    reopenedRoundNumber: facts.previousRound?.roundNumber ?? null,
  };
}

// A tournament with no phase is broken state rather than a move the organizer
// cannot make yet. The board still shows the reason, but as a thrown error it
// stays plain so production keeps it generic; every other reason is written
// for the organizer and travels as a user refusal.
function progressionRefusal(reason: string) {
  return reason === PHASE_NOT_CONFIGURED
    ? new Error(reason)
    : userError(reason);
}

function requireAllowed<TPayload>(
  verdict: ProgressionVerdict<TPayload>,
): asserts verdict is { allowed: true; reason: null } & TPayload {
  if (!verdict.allowed) {
    throw progressionRefusal(verdict.reason);
  }
}

type ProgressionActor = {
  tournament: Doc<"tournaments">;
  user: Doc<"users">;
};

// Compare the board the organizer reviewed with the live target in the
// write transaction. Include the source round even for event-wide commands
// (e.g. two consecutive generate steps) and the destination across a cut.
// A changing count or unrelated edit need not interrupt a hold.
export function advanceTarget({
  facts,
  nextStep,
  actions,
}: ProgressionAnalysis) {
  const generate = actions.generateNextRound;
  return JSON.stringify([
    facts.tournament._id,
    facts.tournament.progressionRevision ?? 0,
    nextStep.kind,
    nextStep.kind === "publishPairings"
      ? (facts.round?.pairingRevision ?? 0)
      : null,
    "ready" in nextStep && nextStep.ready,
    facts.phase?._id,
    facts.round?._id,
    "phaseId" in nextStep ? nextStep.phaseId : null,
    nextStep.kind === "generateNextRound" &&
    generate.allowed &&
    generate.mode === "startNextPhase"
      ? generate.nextPhase._id
      : null,
    // Future numbering belongs to the draw or seating review only. The shared
    // progression revision also protects live score and judge forms.
    nextStep.kind === "startTournament" || nextStep.kind === "generateNextRound"
      ? [facts.tournament.autoPublishPairings, facts.nextStartingTable]
      : nextStep.kind === "startPlayerMeeting"
        ? facts.nextStartingTable
        : null,
    nextStep.kind === "startTimer" ? facts.tournament.roundDurationMs : null,
    nextStep.kind === "startDeckBuilding"
      ? facts.tournament.buildDurationMs
      : null,
  ]);
}

export async function advanceReviewedStep(
  ctx: MutationCtx,
  access: TournamentAccess,
  expectedTarget: string,
) {
  const { tournament, user } = access;
  const analysis = await analyzeProgression(ctx, tournament);
  const { actions, nextStep } = analysis;
  if (
    !("ready" in nextStep) ||
    !nextStep.ready ||
    advanceTarget(analysis) !== expectedTarget
  ) {
    throw userError(
      "The tournament changed. Review the next step and hold again.",
    );
  }
  switch (nextStep.kind) {
    case "publishTournament":
      return await publishTournament(ctx, access);
    case "startPlayerMeeting":
      return await startPlayerMeeting(
        ctx,
        access,
        await requirePhase(ctx, nextStep.phaseId),
      );
    case "startDraft":
      return await startDraft(
        ctx,
        access,
        await requirePhase(ctx, nextStep.phaseId),
      );
    case "startDeckBuilding":
      return await startDeckBuilding(
        ctx,
        access,
        await requirePhase(ctx, nextStep.phaseId),
      );
    case "startTournament":
      return await executeStartTournament(ctx, access, actions.startTournament);
    case "publishPairings":
      return await publishPairings(ctx, access, nextStep.roundId);
    case "startTimer":
      return await startTimer(ctx, access, {});
    case "completeRound":
      requireAllowed(actions.completeRound);
      return await executeCompleteRound(
        ctx,
        tournament,
        user,
        actions.completeRound,
      );
    case "generateNextRound":
      requireAllowed(actions.generateNextRound);
      return await executeGenerateNextRound(
        ctx,
        tournament,
        user,
        actions.generateNextRound,
      );
    case "completeTournament":
      requireAllowed(actions.completeTournament);
      return await executeCompleteTournament(
        ctx,
        tournament,
        user,
        actions.completeTournament,
      );
  }
}

// Closing a standalone roster is terminal but never runs competitive completion or a payout sweep.
export async function closeRegistration(
  ctx: MutationCtx,
  { tournament, user }: ProgressionActor,
  expectedCount: number,
) {
  if (
    tournament.format !== "registration only" ||
    tournament.lifecycle !== "upcoming"
  ) {
    throw userError("Only an upcoming registration-only event can be closed.");
  }
  if (expectedCount !== tournament.confirmedRegistrationCount)
    throw userError(
      "The confirmed count changed. Review the roster before closing registration.",
    );
  for (const status of ["pending", "waitlisted"] as const) {
    const unresolved = await ctx.db
      .query("tournamentRegistrations")
      .withIndex(
        "by_tournamentId_and_entryStatus_and_participationStatus",
        (q) => q.eq("tournamentId", tournament._id).eq("entryStatus", status),
      )
      .first();
    if (unresolved)
      throw userError(
        "Resolve all pending and waitlisted entries before closing registration.",
      );
  }
  await closeWaiting(ctx, tournament);
  await ctx.db.patch("tournaments", tournament._id, {
    lifecycle: "completed",
    ...closedRegistration,
    updatedAt: Date.now(),
  });
  await recordFact(ctx, tournament._id, { kind: "registration_closed" });
  await ctx.scheduler.runAfter(
    0,
    internal.tournaments.lifecycle.archiveEntries,
    { tournamentId: tournament._id },
  );
  await logAuditEvent(ctx, {
    tournamentId: tournament._id,
    actor: user,
    actorRole: "organizer",
    event: { type: "registration_closed" },
  });
}

// Why review keeps this draft, or a start time published with it, from being
// shown. Each session has its own visibility, so this says which one.
function timetableRefusal(
  tournament: Doc<"tournaments">,
  others: Doc<"tournaments">[],
  organization: Doc<"organizations"> | null,
) {
  if (!organization) throw new Error("Organization not found");
  const refusal = publishRefusal(organization, tournament.visibility);
  if (refusal) return refusal;
  for (const { name, visibility } of others) {
    const other = publishRefusal(organization, visibility);
    if (other) return `${name}: ${other}`;
  }
  return null;
}

// Publishing one session of a scheduled series publishes them all, with the
// same choice of when players can register.
export async function publishTournament(
  ctx: MutationCtx,
  { tournament, user }: ProgressionActor,
  registration: RegistrationChoice = "open",
): Promise<Id<"tournaments">> {
  requireSetupEditable(tournament);
  const others = await unpublishedTimes(ctx, tournament);
  const refusal = timetableRefusal(
    tournament,
    others,
    await ctx.db.get("organizations", tournament.organizationId),
  );
  if (refusal) throw userError(refusal);
  for (const session of [tournament, ...others])
    await publishOne(ctx, { tournament: session, user }, registration);
  return tournament._id;
}

async function publishOne(
  ctx: MutationCtx,
  { tournament, user }: ProgressionActor,
  choice: RegistrationChoice,
) {
  const registration = registrationFieldsFor(tournament, choice);
  if (tournament.format !== "registration only")
    await requireCurrentPhase(ctx, tournament._id);
  if (tournament.onDemand) {
    requireHoursAhead(tournament.onDemand);
    await scheduleOnDemandHours(ctx, tournament._id, tournament.onDemand);
  }
  await ctx.db.patch("tournaments", tournament._id, {
    lifecycle: "upcoming",
    ...registration,
    updatedAt: Date.now(),
  });
  await scheduleOpening(ctx, tournament._id, registration);
  await logAuditEvent(ctx, {
    tournamentId: tournament._id,
    actor: user,
    actorRole: "organizer",
    event: { type: "tournament_published" },
  });
  if (registration.registration === "closed")
    await logRegistration(ctx, tournament._id, registration, user);
  // Test players seeded into the draft can already fill the field.
  await requestOnDemandStart(ctx, { ...tournament, lifecycle: "upcoming" });
}

export async function startTournament(
  ctx: MutationCtx,
  { tournament, user }: ProgressionActor,
): Promise<Id<"tournamentRounds">> {
  const { actions } = await analyzeProgression(ctx, tournament);
  return await executeStartTournament(
    ctx,
    { tournament, user },
    actions.startTournament,
  );
}

// Starts an on-demand event whose field is complete (CONTEXT.md "On-demand
// Event"), under the same rulebook as the organizer's own start. A refusal is
// not an error: check-in or a missing name holds the start, the board shows
// the reason, and clearing it requests the start again. A configured Player
// Meeting always leaves the start to the organizer, even once seated. A draft
// event starts by seating its first draft, which is what fixes its field.
export async function startOnDemand(
  ctx: MutationCtx,
  tournamentId: Id<"tournaments">,
): Promise<void> {
  const tournament = await ctx.db.get("tournaments", tournamentId);
  if (
    !tournament ||
    !onDemandFieldComplete(tournament) ||
    // Test players can fill an event before it opens, and one full past its last
    // start is the organizer's to start.
    onDemandRegistration(tournament, Date.now()) !== "open" ||
    !(await mayActAlone(ctx, tournament))
  )
    return;
  const { actions, facts, nextStep } = await analyzeProgression(
    ctx,
    tournament,
  );
  if (nextStep.kind === "startDraft") {
    if (
      nextStep.ready &&
      !attendanceRefusal(tournament, facts.activeRegistrations ?? [])
    )
      await startDraft(
        ctx,
        { tournament, user: null },
        await requirePhase(ctx, nextStep.phaseId),
      );
    return;
  }
  const step = actions.startTournament;
  if (!step.allowed || step.phase.playerMeeting) return;
  await executeStartTournament(ctx, { tournament, user: null }, step);
}

// Filling the field already writes heavily, so its new date reaches the
// registrations afterward, as a large reschedule does.
async function copyStartToEntries(
  ctx: MutationCtx,
  tournament: Doc<"tournaments">,
) {
  await ctx.scheduler.runAfter(
    0,
    internal.tournaments.lifecycle.continueRegistrationStartDateSync,
    { tournamentId: tournament._id },
  );
}

// Ends an on-demand event that didn't fill by its last start, which releases its
// players' card holds. A full one (check-in held it, or it filled at the
// last moment) stays for the organizer to start or cancel, and so does one
// whose Player Meeting is under way. This never starts an event: an organizer
// can clear what held it just after the last start, before this runs.
export async function closeOnDemand(
  ctx: MutationCtx,
  tournamentId: Id<"tournaments">,
): Promise<void> {
  const tournament = await ctx.db.get("tournaments", tournamentId);
  const hours = tournament && onDemandHours(tournament);
  if (
    !hours ||
    tournament.lifecycle !== "upcoming" ||
    tournament.pendingCleanup !== undefined ||
    // The hours may have changed since this was scheduled.
    hours.closesAt >= Date.now() ||
    onDemandFieldComplete(tournament)
  )
    return;
  // Its series can have later hours, and counted on the room left here.
  await requestNextSession(ctx, tournament);
  const phase = await swissPhaseByOrder(ctx, tournamentId, 1);
  if (phase?.playerMeetingStatus === "in_progress") return;
  await cancelTournament(ctx, { tournament, user: null });
}

// Every path into play checks this. The board can't: it is a query, so it has
// no clock. A full event can still start after its last start, and so can one
// whose Player Meeting began in time. Any other is about to end
// (closeOnDemand).
function requireHoursAllowStart(
  tournament: Doc<"tournaments">,
  // Unknown when the start is refused for another reason too.
  phase: Doc<"tournamentPhases"> | undefined,
) {
  const registration = onDemandRegistration(tournament, Date.now());
  if (registration === "early")
    throw userError(
      "This event can't start before it opens. Change its opening time to start sooner.",
    );
  if (
    registration === "over" &&
    !onDemandFieldComplete(tournament) &&
    phase?.playerMeetingStatus !== "in_progress"
  )
    throw userError("This event's last start passed before it filled.");
}

// `user` is null when an on-demand event starts itself.
async function executeStartTournament(
  ctx: MutationCtx,
  {
    tournament,
    user,
  }: { tournament: Doc<"tournaments">; user: Doc<"users"> | null },
  step: ProgressionActions["startTournament"],
) {
  requireHoursAllowStart(tournament, step.allowed ? step.phase : undefined);
  requireAllowed(step);
  const { phase, registrations, startingTable } = step;
  // Seating the first draft already started a draft event.
  const starting = tournament.lifecycle !== "in_progress";

  const roundId = await pairFirstRoundOfTournament(ctx, {
    tournament,
    phase,
    registrations,
    startingTable,
  });
  await logAuditEvent(ctx, {
    tournamentId: tournament._id,
    ...(user
      ? { actor: user, actorRole: "organizer" as const }
      : { actorRole: "system" as const }),
    event: starting
      ? { type: "tournament_started", playerCount: registrations.length }
      : {
          type: "round_started",
          roundId,
          roundNumber: 1,
          playerCount: registrations.length,
        },
  });
  if (starting) {
    await lapseOpenCheckouts(ctx, tournament);
    // An organizer can start short of a full field.
    await requestNextSession(ctx, tournament);
  }
  return roundId;
}

// What starting does to the event itself, whether that is pairing round one or
// seating the first draft. Registration closes for good: its waitlist retires
// here and its unpaid checkouts lapse (lapseOpenCheckouts).
async function beginPlay(
  ctx: MutationCtx,
  tournament: Doc<"tournaments">,
  field: Doc<"tournamentRegistrations">[],
) {
  await closeWaiting(ctx, tournament);
  const now = Date.now();
  // An on-demand event gets its start date by starting, whether it filled or
  // an organizer started it early.
  const waited = onDemandHours(tournament) !== null;
  await ctx.db.patch("tournaments", tournament._id, {
    lifecycle: "in_progress",
    ...closedRegistration,
    ...(waited && { startDate: now }),
    checkInLocked: true,
    meetingTable: undefined,
    attendanceAtStart: tournament.checkInEnabled
      ? attendanceTotals(field)
      : undefined,
    updatedAt: now,
  });
  if (waited) await copyStartToEntries(ctx, tournament);
}

// Undoing the start: no draft is seated and no round is paired. Registration
// stays closed until an organizer opens it.
async function returnToUpcoming(
  ctx: MutationCtx,
  tournament: Doc<"tournaments">,
) {
  await stopRepeatingDated(ctx, tournament);
  await ctx.db.patch("tournaments", tournament._id, {
    lifecycle: "upcoming",
    attendanceAtStart: undefined,
    // Never start again behind the organizer who just undid it.
    onDemand: undefined,
  });
}

// Starting closed every checkout, so any still open is one the sweep has yet to
// reach. An upcoming event can seat a payer, so undoing the start waits for it.
async function requireCheckoutsClosed(
  ctx: MutationCtx,
  tournament: Doc<"tournaments">,
) {
  for (const status of OPEN_ORDER_STATUSES) {
    const open = await ctx.db
      .query("paymentOrders")
      .withIndex("by_tournamentId_and_status", (q) =>
        q.eq("tournamentId", tournament._id).eq("status", status),
      )
      .first();
    if (open)
      throw userError(
        "Unpaid checkouts are still closing. Try again in a moment.",
      );
  }
}

// Starting a paid event, or its first draft, lapses its open checkouts: an
// approved-but-unpaid application (or a direct checkout still in progress)
// can no longer seat, so its order closes, its session expires, and its
// pending entry withdraws (payments/refunds.ts).
async function lapseOpenCheckouts(
  ctx: MutationCtx,
  tournament: Doc<"tournaments">,
) {
  if ((tournament.entryFeeCents ?? 0) > 0) {
    await ctx.scheduler.runAfter(
      0,
      internal.payments.refunds.closeOpenOrdersSweep,
      { tournamentId: tournament._id },
    );
    // The event is on, so the cards it holds are charged.
    await ctx.scheduler.runAfter(0, internal.payments.holds.captureSweep, {
      tournamentId: tournament._id,
    });
  }
}

// How many players a new phase's rounds are counted from. Pods play side by
// side, so a Swiss phase played in pods needs only enough rounds for its
// largest one.
// A bracket played by seat keeps its size even when a seat has emptied.
async function openingFieldSize(
  ctx: QueryCtx,
  phase: Doc<"tournamentPhases">,
  registrations: Doc<"tournamentRegistrations">[],
) {
  if (phase.phaseType === SINGLE_ELIMINATION_FORMAT) {
    const seats = await draftSeats(ctx, phase._id);
    return draftSeatsFormBracket(seats) ? seats.length : registrations.length;
  }
  const draft = podDraft(await phasesInOrder(ctx, phase.tournamentId), phase);
  if (!draft) return registrations.length;
  const seats = await draftSeats(ctx, draft._id);
  const playing = new Set(registrations.map((player) => player._id));
  const podCounts = new Map<number, number>();
  for (const { registrationId, podNumber } of seats) {
    if (playing.has(registrationId))
      podCounts.set(podNumber, (podCounts.get(podNumber) ?? 0) + 1);
  }
  return Math.max(2, ...podCounts.values());
}

// A new bracket's first round, from draft seats when they fill it exactly and
// from the seeding order otherwise.
async function openingBracketPairings(
  ctx: QueryCtx,
  phase: Doc<"tournamentPhases">,
  registrationsBySeed: Doc<"tournamentRegistrations">[],
) {
  if (phase.draftStatus !== undefined) {
    const seats = await draftSeats(ctx, phase._id);
    if (draftSeatsFormBracket(seats)) {
      return buildDraftBracketPairings(seats, registrationsBySeed);
    }
  }
  return buildSingleEliminationPairings(registrationsBySeed);
}

// The shared start sequence: resolve the phase's round count, pair round 1,
// and move tournament and phase into play. Also used by test seeding
// (createTestTournament's autoStart), which deliberately skips the
// startTournament gate and audit trail — the sequence is what must not fork.
export async function pairFirstRoundOfTournament(
  ctx: MutationCtx,
  args: {
    tournament: Doc<"tournaments">;
    phase: Doc<"tournamentPhases">;
    registrations: Doc<"tournamentRegistrations">[];
    startingTable: number;
  },
): Promise<Id<"tournamentRounds">> {
  const { tournament, phase, registrations, startingTable } = args;
  const phaseTotalRounds = await resolvePhaseTotalRounds(
    ctx,
    phase,
    await openingFieldSize(ctx, phase, registrations),
  );
  const playablePhase = { ...phase, phaseTotalRounds };

  const roundId =
    phase.phaseType === SINGLE_ELIMINATION_FORMAT
      ? await createSingleEliminationRoundWithPairings(ctx, {
          tournament,
          phase: playablePhase,
          roundNumber: 1,
          startingTable,
          // No standings precede a first-phase bracket, so the tournament's
          // random seed orders the field (CONTEXT.md "Bracket"). The phase's
          // first round has every resolved round still to play, which names
          // its stage.
          roundName: singleEliminationRoundName(phaseTotalRounds),
          pairings: await openingBracketPairings(
            ctx,
            phase,
            firstPhaseBracketSeedOrder(registrations),
          ),
        })
      : await createRoundWithPairings(ctx, {
          tournament,
          phase: playablePhase,
          roundNumber: 1,
          startingTable,
          registrations,
        });
  const starting = tournament.lifecycle !== "in_progress";
  if (starting) await beginPlay(ctx, tournament, registrations);
  await ctx.db.patch("tournaments", tournament._id, {
    // Pairing round one ends deck building, whatever its clock says.
    roundTimer: undefined,
    updatedAt: Date.now(),
  });
  await startPhase(ctx, phase, roundId);
  await recordPairing(ctx, tournament, roundId, starting);
  return roundId;
}

// Explicit publication of a round's held pairings, logged once with the
// publishing organizer. Publishing pairings that are already public is an
// idempotent no-op and appends nothing; the auto-publication paths (pairing
// with autoPublishPairings on, the safety net in executeCompleteRound) are
// part of their own round events instead.
export async function publishPairings(
  ctx: MutationCtx,
  { tournament, user }: ProgressionActor,
  roundId: Id<"tournamentRounds">,
): Promise<Id<"tournamentRounds">> {
  const round = await requireRound(ctx, roundId);
  if (round.tournamentId !== tournament._id) {
    throw new Error("Round not found");
  }
  const phase = await requirePhase(ctx, round.tournamentPhaseId);
  if (phase.phaseCurrentRound !== round._id) {
    throw userError("Only the current round's pairings can be published");
  }
  if (round.pairingsPublishedAt !== undefined) {
    return round._id;
  }
  // Cancelling leaves the current round in progress, and a cancelled event
  // keeps showing the record it reached (CONTEXT.md "Public Results"), so
  // nothing may be released into that record afterwards. Checked after the
  // no-op above so a retried publish of released pairings still succeeds.
  if (tournament.lifecycle !== "in_progress") {
    throw userError(TOURNAMENT_NOT_IN_PROGRESS);
  }
  const matches = await roundMatchesWithPlayers(ctx, roundId);
  const field = await participantRegistrations(ctx, tournament._id);
  if (!heldTablesValid(matches, field)) throw userError(TABLE_CONFLICT);
  if (
    phase.phaseType === SWISS_FORMAT &&
    filterUnpaired(
      field.filter((row) => row.participationStatus === "active"),
      matches,
      roundId,
    ).length
  )
    throw userError(ALL_PLAYERS_MUST_BE_PAIRED);
  const now = Date.now();
  await ctx.db.patch("tournamentRounds", round._id, {
    pairingsPublishedAt: now,
    updatedAt: now,
  });
  await recordFact(ctx, tournament._id, {
    kind: "pairings_published",
    roundId,
    release: "manual",
  });
  await logAuditEvent(ctx, {
    tournamentId: tournament._id,
    actor: user,
    actorRole: "organizer",
    event: {
      type: "pairings_published",
      roundId: round._id,
      roundNumber: round.roundNumber,
    },
  });
  return round._id;
}

export async function completeRound(
  ctx: MutationCtx,
  { tournament, user }: ProgressionActor,
  roundId: Id<"tournamentRounds">,
): Promise<Id<"tournamentRounds">> {
  const round = await requireRound(ctx, roundId);
  const { facts, actions } = await analyzeProgression(ctx, tournament);
  if (facts.round?._id !== round._id) {
    throw userError(
      tournament.lifecycle !== "in_progress"
        ? TOURNAMENT_NOT_IN_PROGRESS
        : ONLY_CURRENT_ROUND_COMPLETABLE,
    );
  }
  requireAllowed(actions.completeRound);
  return await executeCompleteRound(
    ctx,
    tournament,
    user,
    actions.completeRound,
  );
}

// Lifecycle transitions also clear the clock, without a separate staff
// timer action in the journal.
async function recordTimerClear(
  ctx: MutationCtx,
  tournament: Doc<"tournaments">,
) {
  const roundId = tournament.roundTimer?.roundId;
  if (roundId)
    await recordFact(ctx, tournament._id, {
      kind: "timer_changed",
      roundId,
      operation: "cleared",
      timer: null,
    });
}

const TABLE_CONFLICT =
  "Check fixed tables in Registrations before releasing pairings.";

async function executeCompleteRound(
  ctx: MutationCtx,
  tournament: Doc<"tournaments">,
  user: Doc<"users">,
  step: {
    phase: Doc<"tournamentPhases">;
    round: Doc<"tournamentRounds">;
    matchesWithPlayers: RoundMatchWithPlayers[];
    roundInPhase: number;
  },
): Promise<Id<"tournamentRounds">> {
  const { phase, round, matchesWithPlayers, roundInPhase } = step;
  if (
    !isPairingsVisibleToPlayers(round) &&
    !heldTablesValid(
      matchesWithPlayers,
      await participantRegistrations(ctx, tournament._id),
    )
  ) {
    throw userError(TABLE_CONFLICT);
  }
  const departures = await replaceStandingsForRound(
    ctx,
    tournament,
    phase,
    round,
    matchesWithPlayers,
  );
  if (phase.phaseType === SINGLE_ELIMINATION_FORMAT) {
    await eliminatePlayers(ctx, { ...departures, byRoundId: round._id });
  }
  const now = Date.now();
  await ctx.db.patch("tournamentRounds", round._id, {
    roundStatus: "completed",
    alertsRetired: true,
    // A completed round is part of the public tournament record. Publishing
    // here prevents organizer-entered results from becoming permanently
    // hidden once phaseCurrentRound advances past an unpublished round.
    pairingsPublishedAt: round.pairingsPublishedAt ?? now,
    completedAfterRewinds: tournament.standingsRewindRevision,
    updatedAt: now,
  });
  if (round.pairingsPublishedAt === undefined)
    await recordFact(ctx, tournament._id, {
      kind: "pairings_published",
      roundId: round._id,
      release: "completion",
    });
  await recordFact(ctx, tournament._id, {
    kind: "round_completed",
    roundId: round._id,
  });
  // The round is over, so its timer is too (patching undefined removes it).
  if (tournament.roundTimer?.roundId === round._id) {
    await recordTimerClear(ctx, tournament);
    await ctx.db.patch("tournaments", tournament._id, {
      roundTimer: undefined,
      updatedAt: now,
    });
  }
  if (roundInPhase >= requireResolvedPhaseTotalRounds(phase)) {
    await completePhase(ctx, phase._id);
  }
  await logAuditEvent(ctx, {
    tournamentId: tournament._id,
    actor: user,
    actorRole: "organizer",
    event: {
      type: "round_completed",
      roundId: round._id,
      roundNumber: round.roundNumber,
    },
  });
  return round._id;
}

export async function generateNextRound(
  ctx: MutationCtx,
  { tournament, user }: ProgressionActor,
): Promise<Id<"tournamentRounds">> {
  const { actions } = await analyzeProgression(ctx, tournament);
  requireAllowed(actions.generateNextRound);
  return await executeGenerateNextRound(
    ctx,
    tournament,
    user,
    actions.generateNextRound,
  );
}

async function executeGenerateNextRound(
  ctx: MutationCtx,
  tournament: Doc<"tournaments">,
  user: Doc<"users">,
  step: Extract<ProgressionActions["generateNextRound"], { allowed: true }>,
): Promise<Id<"tournamentRounds">> {
  // Defensive: completeRound clears the finished round's timer, so this only
  // fires if a stale timer somehow survived; the new round starts without one.
  if (tournament.roundTimer) {
    await recordTimerClear(ctx, tournament);
    await ctx.db.patch("tournaments", tournament._id, {
      roundTimer: undefined,
      updatedAt: Date.now(),
    });
  }
  const { roundId, playerCount } =
    step.mode === "continuePhase"
      ? await continuePhaseWithNextRound(ctx, tournament, step)
      : await startNextPhaseFirstRound(ctx, tournament, step);
  await recordPairing(ctx, tournament, roundId, false);
  await logAuditEvent(ctx, {
    tournamentId: tournament._id,
    actor: user,
    actorRole: "organizer",
    event: {
      type: "round_started",
      roundId,
      // Read off the round just created rather than re-derived from the
      // step, so the event can never disagree with the stored number.
      roundNumber: (await requireRound(ctx, roundId)).roundNumber,
      playerCount,
    },
  });
  return roundId;
}

async function continuePhaseWithNextRound(
  ctx: MutationCtx,
  tournament: Doc<"tournaments">,
  step: Extract<
    ProgressionActions["generateNextRound"],
    { allowed: true; mode: "continuePhase" }
  >,
) {
  const { phase, round: currentRound } = step;
  const startingTable = laterStartingTable(tournament, currentRound);
  let roundId: Id<"tournamentRounds">;
  let playerCount: number;
  if (phase.phaseType === SINGLE_ELIMINATION_FORMAT) {
    // The verdict that allowed this step loaded the seat winners and proved
    // at least one is still live, so the plan below has a match to create.
    const seatWinners =
      step.bracketSeatWinners ??
      (await singleEliminationSeatWinners(ctx, currentRound._id));
    const pairings = planSingleEliminationPairings(seatWinners);
    // The name comes from the new round's structural position, so a bracket
    // thinned by chained walkovers keeps its stage names.
    const newRoundInPhase = await roundNumberInPhase(ctx, {
      tournamentPhaseId: phase._id,
      roundNumber: currentRound.roundNumber + 1,
    });
    const roundsRemaining =
      requireResolvedPhaseTotalRounds(phase) - newRoundInPhase + 1;
    roundId = await createSingleEliminationRoundWithPairings(ctx, {
      tournament,
      phase,
      roundNumber: currentRound.roundNumber + 1,
      startingTable,
      roundName: singleEliminationRoundName(roundsRemaining),
      pairings,
    });
    playerCount = pairings.reduce(
      (count, pairing) => count + (pairing.isBye ? 1 : 2),
      0,
    );
  } else {
    const registrations = await activeRegistrations(ctx, tournament._id);
    roundId = await createRoundWithPairings(ctx, {
      tournament,
      phase,
      roundNumber: currentRound.roundNumber + 1,
      startingTable,
      registrations,
      previousRoundId: currentRound._id,
    });
    playerCount = registrations.length;
  }
  await advancePhaseCurrentRound(ctx, phase._id, roundId);
  return { roundId, playerCount };
}

// The phase's configured rounds are done: start the next phase. Round
// numbering continues across the boundary (day 2 of an 8-round day 1
// starts at round 9), and passing the finished phase's final round as
// previousRoundId carries match points, tiebreakers, and pairing history.
async function startNextPhaseFirstRound(
  ctx: MutationCtx,
  tournament: Doc<"tournaments">,
  step: {
    phase: Doc<"tournamentPhases">;
    round: Doc<"tournamentRounds">;
    nextPhase: Doc<"tournamentPhases">;
    cutoffPartition: CutoffPartition | null;
  },
) {
  const { phase, round: currentRound, nextPhase } = step;
  const startingTable = laterStartingTable(tournament, currentRound);
  // Who enters the next phase: the finished phase's configured cutoff —
  // whatever the next phase's type (CONTEXT.md "Cut") — otherwise every
  // active player. One partition supplies both the qualifiers and the
  // dropped players who keep an elimination record (see
  // eliminateNonQualifiers), so the two sides of the cut can never disagree
  // about where the boundary sits. The verdict that allowed this step
  // already proved the entering field can play the phase.
  let registrations: Doc<"tournamentRegistrations">[];
  let appliedCut: CutoffPartition | null = null;
  if (phase.phaseCutoff !== null) {
    appliedCut =
      step.cutoffPartition ??
      (await cutoffPartitionForNextPhase(
        ctx,
        currentRound._id,
        phase.phaseCutoff,
        nextPhase,
      ));
    registrations = appliedCut.qualifiers;
    if (
      nextPhase.phaseType === SINGLE_ELIMINATION_FORMAT &&
      nextPhase.draftStatus !== undefined
    ) {
      // A drafted field comes back in seat order. A bracket its seats don't
      // fill is seeded, and seeds are standings ranks.
      const qualified = new Set(registrations.map(({ _id }) => _id));
      registrations = (
        await activeRegistrationsInRankOrder(
          ctx,
          tournament._id,
          currentRound._id,
        )
      ).filter(({ _id }) => qualified.has(_id));
    }
  } else if (nextPhase.phaseType === SINGLE_ELIMINATION_FORMAT) {
    // No cut, but a bracket seeds from the finished phase's final standings,
    // so the whole advancing field must arrive in rank order — a Swiss next
    // phase re-pairs from scratch and takes the roster as-is below.
    registrations = await activeRegistrationsInRankOrder(
      ctx,
      tournament._id,
      currentRound._id,
    );
  } else {
    registrations = await activeRegistrations(ctx, tournament._id);
  }
  const nextPhaseTotalRounds = await resolvePhaseTotalRounds(
    ctx,
    nextPhase,
    await openingFieldSize(ctx, nextPhase, registrations),
  );
  const playablePhase = {
    ...nextPhase,
    phaseTotalRounds: nextPhaseTotalRounds,
  };

  const roundId =
    nextPhase.phaseType === SINGLE_ELIMINATION_FORMAT
      ? await createSingleEliminationRoundWithPairings(ctx, {
          tournament,
          phase: playablePhase,
          roundNumber: currentRound.roundNumber + 1,
          startingTable,
          // The qualifiers arrive in standings rank order, which is the
          // bracket seeding order. The phase's first round has every
          // resolved round still to play, which names its stage.
          roundName: singleEliminationRoundName(nextPhaseTotalRounds),
          pairings: await openingBracketPairings(ctx, nextPhase, registrations),
        })
      : await createRoundWithPairings(ctx, {
          tournament,
          phase: playablePhase,
          roundNumber: currentRound.roundNumber + 1,
          startingTable,
          registrations,
          previousRoundId: currentRound._id,
        });
  if (appliedCut !== null) {
    // The cut belongs to the completed round whose standings produced it.
    // Rewinding the next phase's first round reopens that round and should
    // restore the cut; rewinding a later bracket round must restore only
    // bracket losers.
    await eliminateNonQualifiers(ctx, tournament, appliedCut, currentRound._id);
  }
  await startPhase(ctx, nextPhase, roundId);
  return { roundId, playerCount: registrations.length };
}

export async function completeTournament(
  ctx: MutationCtx,
  { tournament, user }: ProgressionActor,
): Promise<void> {
  const { actions } = await analyzeProgression(ctx, tournament);
  requireAllowed(actions.completeTournament);
  await executeCompleteTournament(
    ctx,
    tournament,
    user,
    actions.completeTournament,
  );
}

async function executeCompleteTournament(
  ctx: MutationCtx,
  tournament: Doc<"tournaments">,
  user: Doc<"users">,
  step: {
    phase: Doc<"tournamentPhases">;
    skippedPhases: Doc<"tournamentPhases">[];
  },
): Promise<void> {
  for (const upcomingPhase of step.skippedPhases) {
    await cancelPhase(ctx, upcomingPhase._id);
  }
  await completePhase(ctx, step.phase._id);
  await ctx.db.patch("tournaments", tournament._id, {
    lifecycle: "completed",
    // A field that fell apart during a later phase's deck building.
    roundTimer: undefined,
    updatedAt: Date.now(),
  });
  await recordFact(ctx, tournament._id, { kind: "tournament_completed" });
  await expireStaff(ctx, tournament._id);
  await closeConductHistory(ctx, tournament._id);
  await ctx.scheduler.runAfter(
    0,
    internal.tournaments.lifecycle.archiveEntries,
    { tournamentId: tournament._id },
  );
  await logAuditEvent(ctx, {
    tournamentId: tournament._id,
    actor: user,
    actorRole: "organizer",
    event: { type: "tournament_completed" },
  });
  // Completion is the payout trigger for paid events: the refund window is
  // long closed and every charge has settled, so the entry fees sweep to the
  // organization (payments/payouts.ts).
  if ((tournament.entryFeeCents ?? 0) > 0) {
    await syncOrganizationPaymentHold(ctx, {
      kind: "tournament",
      tournamentId: tournament._id,
    });
    await ctx.scheduler.runAfter(
      0,
      internal.payments.payouts.startPayoutSweep,
      { tournamentId: tournament._id },
    );
  }
}

// Cancelling ends the event from any live state. The running timer dies
// with it (part of this event, not a timer row), and a paid event makes
// every player whole: open checkouts close (withdrawing the pending entries
// behind them) and every payment refunds (payments/refunds.ts sweeps).
// `user` is null when an on-demand event didn't fill in time.
export async function cancelTournament(
  ctx: MutationCtx,
  {
    tournament,
    user,
  }: { tournament: Doc<"tournaments">; user: Doc<"users"> | null },
): Promise<Id<"tournaments">> {
  // A cancelled event is discoverable. A draft must stay unpublished.
  if (
    tournament.format === "registration only" &&
    tournament.lifecycle === "setup"
  )
    throw userError("Delete the unpublished draft instead of cancelling it.");
  if (tournament.lifecycle === "completed") {
    throw userError("Completed tournaments cannot be cancelled");
  }
  if (tournament.lifecycle === "cancelled") {
    throw userError("Tournament is already cancelled");
  }
  // Unlike rewind, cancellation keeps the matches. Retire live flags
  // together with the clock, leaving the staff journal intact.
  if (tournament.lifecycle === "in_progress") {
    const phase = await currentPhaseOrNull(ctx, tournament._id);
    if (phase?.phaseCurrentRound) {
      for (const match of await roundMatches(ctx, phase.phaseCurrentRound)) {
        if (match.tableEmpty) {
          await ctx.db.patch("tournamentMatches", match._id, {
            tableEmpty: undefined,
            updatedAt: Date.now(),
          });
        }
      }
    }
  }
  await recordTimerClear(ctx, tournament);
  // As for a convention, a link prepared for an unpublished draft goes too. A
  // series' link goes with the series below, unless it has other sessions.
  if (tournament.lifecycle === "setup" && !tournament.seriesId)
    await deleteInvite(ctx, tournament);
  await recordFact(ctx, tournament._id, { kind: "tournament_cancelled" });
  await closeWaiting(ctx, tournament);
  await ctx.db.patch("tournaments", tournament._id, {
    lifecycle: "cancelled",
    ...closedRegistration,
    visibility: await visibilityOnCancel(ctx, tournament),
    // Nothing the series opens later may lead back to an unpublished draft.
    ...(tournament.lifecycle === "setup" && { seriesId: undefined }),
    roundTimer: undefined,
    updatedAt: Date.now(),
  });
  if (tournament.lifecycle === "setup")
    await deleteEmptySeries(ctx, tournament.seriesId);
  await expireStaff(ctx, tournament._id);
  await closeConductHistory(ctx, tournament._id);
  await ctx.scheduler.runAfter(
    0,
    internal.tournaments.lifecycle.archiveEntries,
    { tournamentId: tournament._id },
  );
  await logAuditEvent(ctx, {
    tournamentId: tournament._id,
    ...(user
      ? { actor: user, actorRole: "organizer" as const }
      : { actorRole: "system" as const }),
    event: { type: "tournament_cancelled" },
  });
  if ((tournament.entryFeeCents ?? 0) > 0) {
    await syncOrganizationPaymentHold(ctx, {
      kind: "tournament",
      tournamentId: tournament._id,
    });
    await ctx.scheduler.runAfter(
      0,
      internal.payments.refunds.closeOpenOrdersSweep,
      { tournamentId: tournament._id },
    );
    await ctx.scheduler.runAfter(0, internal.payments.holds.releaseSweep, {
      tournamentId: tournament._id,
    });
    await ctx.scheduler.runAfter(
      0,
      internal.payments.refunds.cancelEventPaymentsSweep,
      { tournamentId: tournament._id },
    );
  }
  return tournament._id;
}

export type AdvanceOutcome =
  | {
      kind: "nextRoundPaired";
      completedRoundId: Id<"tournamentRounds">;
      nextRoundId: Id<"tournamentRounds">;
    }
  | { kind: "tournamentCompleted"; completedRoundId: Id<"tournamentRounds"> };

// Drive the tournament forward one full round: complete the current round,
// then pair the next one or complete the tournament — whichever the rulebook
// allows. `completeTournamentAfterRound` ends the event early once the round
// with that (tournament-global) number has been completed, which is how the
// test shortcut honors its configured round budget.
export async function advance(
  ctx: MutationCtx,
  { tournament, user }: ProgressionActor,
  options?: { completeTournamentAfterRound?: number },
): Promise<AdvanceOutcome> {
  const first = await analyzeProgression(ctx, tournament);
  requireAllowed(first.actions.completeRound);
  const completedRound = first.actions.completeRound.round;
  await executeCompleteRound(
    ctx,
    tournament,
    user,
    first.actions.completeRound,
  );

  // Completing the round moved the state machine; every doc the next step
  // reads is re-fetched so the second verdict sees what the first one wrote.
  const freshTournament = await requireTournament(ctx, tournament._id);
  const next = await analyzeProgression(ctx, freshTournament);

  const stopAfter = options?.completeTournamentAfterRound;
  if (stopAfter !== undefined && completedRound.roundNumber >= stopAfter) {
    requireAllowed(next.actions.completeTournament);
    await executeCompleteTournament(
      ctx,
      freshTournament,
      user,
      next.actions.completeTournament,
    );
    return {
      kind: "tournamentCompleted",
      completedRoundId: completedRound._id,
    };
  }
  if (!next.actions.generateNextRound.allowed) {
    if (next.actions.completeTournament.allowed) {
      await executeCompleteTournament(
        ctx,
        freshTournament,
        user,
        next.actions.completeTournament,
      );
      return {
        kind: "tournamentCompleted",
        completedRoundId: completedRound._id,
      };
    }
    throw userError(next.actions.generateNextRound.reason);
  }
  const nextRoundId = await executeGenerateNextRound(
    ctx,
    freshTournament,
    user,
    next.actions.generateNextRound,
  );
  return {
    kind: "nextRoundPaired",
    completedRoundId: completedRound._id,
    nextRoundId,
  };
}

export async function cleanupRewoundRows(
  ctx: MutationCtx,
  args: {
    seats: Id<"tournamentMatchPlayers">[];
    automatic: Id<"tournamentMatches">[];
    byes: Id<"tournamentMatches">[];
    standings: Id<"roundStandings">[];
  },
) {
  for (const id of args.standings) await ctx.db.delete("roundStandings", id);
  for (const id of args.seats)
    await ctx.db.delete("tournamentMatchPlayers", id);
  for (const id of args.automatic) await deleteResultRevisionsForMatch(ctx, id);
  for (const id of args.byes) await ctx.db.delete("tournamentMatches", id);
}

export async function rewindLatestRound(
  ctx: MutationCtx,
  { tournament, user }: ProgressionActor,
): Promise<Id<"tournamentRounds"> | null> {
  const { facts, actions } = await analyzeProgression(ctx, tournament);
  if (!actions.rewind.eligible) {
    throw progressionRefusal(
      actions.rewind.reason ?? REWIND_REQUIRES_ACTIVE_ROUND,
    );
  }
  const phase = facts.phase;
  const round = facts.round;
  if (!phase || !round) {
    throw progressionRefusal(NO_ROUND_YET);
  }
  const { previousRound } = facts;
  // Players have drafted and keep their seats, so the event stays under way.
  const endsPlay = !previousRound && phase.draftStatus === undefined;
  if (endsPlay) await requireCheckoutsClosed(ctx, tournament);
  const matchesWithPlayers = facts.matchesWithPlayers ?? [];
  const now = Date.now();
  // Reuse the confirmed field for late misses, elimination repair and names.
  const field = await participantRegistrations(ctx, tournament._id);
  // A miss belongs to one generated round. The reopened round keeps its
  // loss, but the replacement pairs the entrant with the rest of the field.
  if (phase.phaseOrder === 1 && phase.phaseType === SWISS_FORMAT) {
    for (const registration of field) {
      const late = registration.lateEntry;
      if (late?.roundIds.at(-1) !== round._id) continue;
      await ctx.db.patch("tournamentRegistrations", registration._id, {
        lateEntry: previousRound
          ? { ...late, roundIds: late.roundIds.slice(0, -1) }
          : undefined,
        updatedAt: now,
      });
    }
  }
  // One operation owns the whole participation unwind — restoring the
  // eliminations these rounds recorded, invalidating the reopened round's
  // standings, and repairing the round that promotes to latest completed —
  // so no ordering constraint between those steps leaks out here.
  await restoreEliminationsForRewind(ctx, tournament, field, {
    removedRound: round,
    reopenedRound: previousRound,
  });

  // In either format a full draw costs 3,072 deletes before automatic
  // revisions, retained standings or repairs to the promoted snapshot.
  // Even 1,024 players can exhaust the budget with concessions.
  const deferred =
    tournament.confirmedRegistrationCount > MAX_TOURNAMENT_PLAYERS / 4;
  // Only manual Swiss byes can push a draw past 1,024 matches. Keep
  // synchronous match deletes within that bound even when a late entry
  // forces a full standings rebuild. Removing the round retires these
  // byes immediately (see liveMatch). All two-player matches go now.
  const deferByes = matchesWithPlayers.length > MAX_TOURNAMENT_PLAYERS / 2;
  const byes: Id<"tournamentMatches">[] = [];
  for (const { match } of matchesWithPlayers) {
    if (deferByes && match.currentResultKind === "bye") byes.push(match._id);
    else await ctx.db.delete("tournamentMatches", match._id);
  }
  const seats = matchesWithPlayers.flatMap(({ players }) =>
    players.map((p) => p._id),
  );
  const automatic = matchesWithPlayers
    .filter(({ match }) => match.currentResultRevisionId)
    .map(({ match }) => match._id);
  const standings = round.retainedStandings
    ? (await standingsInRankOrder(ctx, round._id)).map((row) => row._id)
    : [];
  if (deferred) {
    // At most 512 each of seats, standings, byes and automatic revisions.
    // Each revision also takes one unique read. Only immutable IDs
    // cross the scheduling boundary, never reusable round numbers.
    const batch = 512;
    for (
      let i = 0;
      i <
      Math.max(seats.length, automatic.length, byes.length, standings.length);
      i += batch
    ) {
      await ctx.scheduler.runAfter(
        0,
        internal.tournaments.rounds.cleanupRewoundRows,
        {
          seats: seats.slice(i, i + batch),
          automatic: automatic.slice(i, i + batch),
          byes: byes.slice(i, i + batch),
          standings: standings.slice(i, i + batch),
        },
      );
    }
  } else await cleanupRewoundRows(ctx, { seats, automatic, byes, standings });
  await recordTimerClear(ctx, tournament);
  await recordFact(ctx, tournament._id, {
    kind: "round_rewound",
    roundId: round._id,
    reopenedRoundId: previousRound?._id,
  });
  await ctx.db.delete("tournamentRounds", round._id);

  if (previousRound) {
    const previousPhase = await requirePhase(
      ctx,
      previousRound.tournamentPhaseId,
    );
    await ctx.db.patch("tournamentRounds", previousRound._id, {
      roundStatus: "in_progress",
      standingsRelease: undefined,
      updatedAt: now,
    });
    await reopenPhaseAtRound(ctx, previousPhase._id, previousRound._id);
    if (previousPhase._id !== phase._id) {
      // The reopened round belongs to the previous phase, so the rewind
      // crossed a phase boundary and the current phase's start unwinds too.
      await unwindPhaseStart(ctx, phase);
    }
  } else {
    // Round one rewound: no round remains, so the phase's start unwinds, and
    // the event's own with it unless a draft still stands.
    await unwindPhaseStart(ctx, phase);
    if (endsPlay) await returnToUpcoming(ctx, tournament);
  }
  await ctx.db.patch("tournaments", tournament._id, {
    roundTimer: undefined,
    progressionRevision: (tournament.progressionRevision ?? 0) + 1,
    // Revoke CSV previews in both release modes, including identical replays.
    standingsRewindRevision: (tournament.standingsRewindRevision ?? 0) + 1,
    updatedAt: now,
  });

  await logAuditEvent(ctx, {
    tournamentId: tournament._id,
    actor: user,
    actorRole: "organizer",
    event: {
      type: "round_rewound",
      removedRoundId: round._id,
      removedRoundNumber: round.roundNumber,
      reopenedRoundId: previousRound?._id ?? null,
      reopenedRoundNumber: previousRound?.roundNumber ?? null,
    },
  });
  return previousRound?._id ?? null;
}

// Who a phase seats before its first round, for a player meeting or a draft.
// The pool is every active player, unless the previous phase configured a
// cutoff: then only its qualifiers are seated, matching the cut
// startNextPhaseFirstRound applies when round 1 is paired. A later phase's
// pool comes back in standings order.
async function openingField(
  ctx: MutationCtx,
  tournament: Doc<"tournaments">,
  phase: Doc<"tournamentPhases">,
) {
  if (
    tournament.lifecycle === "completed" ||
    tournament.lifecycle === "cancelled"
  ) {
    throw userError("Tournament is no longer running");
  }
  if (phase.phaseStatus !== "upcoming") {
    throw userError("Phase has already started");
  }
  let registrations: Doc<"tournamentRegistrations">[];
  let currentRound: Doc<"tournamentRounds"> | null = null;
  if (phase.phaseOrder === 1) {
    if (tournament.lifecycle !== "upcoming") {
      throw userError("Tournament must be published before play starts");
    }
    requireHoursAllowStart(tournament, phase);
    registrations = await activeRegistrations(ctx, tournament._id);
  } else {
    if (tournament.lifecycle !== "in_progress") {
      throw userError(TOURNAMENT_NOT_IN_PROGRESS);
    }
    const previousPhase = await swissPhaseByOrder(
      ctx,
      tournament._id,
      phase.phaseOrder - 1,
    );
    if (previousPhase?.phaseStatus !== "completed") {
      throw userError("Previous phase must be completed first");
    }
    if (!previousPhase.phaseCurrentRound) {
      throw new Error("Previous phase's final round not found");
    }
    currentRound = await requireRound(ctx, previousPhase.phaseCurrentRound);
    // The cut is enforced on registrations only when round 1 is paired, but
    // seating freezes the entry field from the previous phase's final
    // standings, so only the players who made it get a seat.
    if (previousPhase.phaseCutoff !== null) {
      registrations = await cutoffQualifiers(
        ctx,
        tournament._id,
        currentRound._id,
        previousPhase.phaseCutoff,
      );
      if (registrations.length < 2) {
        throw userError(
          "The phase cutoff leaves fewer than two qualifying players",
        );
      }
    } else {
      registrations = await activeRegistrationsInRankOrder(
        ctx,
        tournament._id,
        previousPhase.phaseCurrentRound,
      );
    }
  }
  const refusal = attendanceRefusal(tournament, registrations);
  if (refusal) throw userError(refusal);
  if (registrations.length < 2) {
    throw userError(AT_LEAST_TWO_PLAYERS);
  }
  // Seating is the first thing other players read about each other, so it
  // keeps the start's gate: no entrant awaiting player details is seated
  // (CONTEXT.md "Awaiting Player Details"). Every seat then carries the
  // player-safe name the entrant had when seated.
  const named = registrations.filter(registrationHasUsableName);
  if (named.length < registrations.length) {
    throw userError(
      playersAwaitingDetailsReason(registrations.length - named.length),
    );
  }
  return { named, currentRound };
}

// Seats a phase's draft pods (CONTEXT.md "Draft"). From here the seats are
// the phase's entry field: drops leave their seat empty and nobody new joins.
// The first draft therefore starts the event, the way pairing round one does
// for every other format.
// `user` is null when an on-demand event starts itself.
export async function startDraft(
  ctx: MutationCtx,
  {
    tournament,
    user,
  }: { tournament: Doc<"tournaments">; user: Doc<"users"> | null },
  phase: Doc<"tournamentPhases">,
): Promise<Id<"tournamentPhases">> {
  if (!phaseDrafts(tournament, phase)) {
    throw userError("This phase does not start with a draft");
  }
  if (phase.draftStatus !== undefined) {
    throw userError("The draft has already started");
  }
  const { named: field } = await openingField(ctx, tournament, phase);
  const { podCount } = await writeDraftSeats(
    ctx,
    tournament,
    phase,
    phase.phaseOrder === 1 ? firstPhaseBracketSeedOrder(field) : field,
  );
  await setDraftStatus(ctx, phase._id, "drafting");
  if (phase.phaseOrder === 1) {
    await beginPlay(ctx, tournament, field);
    await lapseOpenCheckouts(ctx, tournament);
    await requestNextSession(ctx, tournament);
  }
  await ctx.db.patch("tournaments", tournament._id, {
    draftsSeated: (tournament.draftsSeated ?? 0) + 1,
    progressionRevision: (tournament.progressionRevision ?? 0) + 1,
    updatedAt: Date.now(),
  });
  await logAuditEvent(ctx, {
    tournamentId: tournament._id,
    ...(user
      ? { actor: user, actorRole: "organizer" as const }
      : { actorRole: "system" as const }),
    event: {
      type: "draft_started",
      phaseOrder: phase.phaseOrder,
      playerCount: field.length,
      podCount,
    },
  });
  return phase._id;
}

// The draft is over: players build, against a clock everyone can see. Its end
// changes nothing by itself. The organizer pairs the first round, early if
// everyone has registered their deck.
export async function startDeckBuilding(
  ctx: MutationCtx,
  access: ProgressionActor,
  phase: Doc<"tournamentPhases">,
): Promise<Id<"tournamentPhases">> {
  const { tournament, user } = access;
  if (
    phase.draftStatus !== "drafting" ||
    tournament.lifecycle !== "in_progress"
  ) {
    throw userError("Seat the draft before starting deck building");
  }
  await setDraftStatus(ctx, phase._id, "building");
  const durationMs = await startBuildClock(ctx, tournament);
  await logAuditEvent(ctx, {
    tournamentId: tournament._id,
    actor: user,
    actorRole: "organizer",
    event: {
      type: "deck_building_started",
      phaseOrder: phase.phaseOrder,
      durationMs,
    },
  });
  return phase._id;
}

// Throws a draft's seating away so it can be seated again: a no-show before
// the first pick, a walk-in, or the wrong button. Undoing the first draft
// undoes the event's start with it. Refused once the phase has a round: rewind that first.
// A later phase can hold a draft too, kept when its first round was rewound.
// It was seated from this one's results, so it goes as well.
export async function undoDraft(
  ctx: MutationCtx,
  { tournament, user }: ProgressionActor,
  phase: Doc<"tournamentPhases">,
  expectedRevision: number,
): Promise<Id<"tournamentPhases">> {
  if ((tournament.progressionRevision ?? 0) !== expectedRevision) {
    throw userError("The tournament changed. Review the draft and try again.");
  }
  if (
    phase.draftStatus === undefined ||
    phase.phaseStatus !== "upcoming" ||
    tournament.lifecycle !== "in_progress"
  ) {
    throw userError("There is no draft to undo");
  }
  if (phase.phaseOrder === 1) await requireCheckoutsClosed(ctx, tournament);
  for (const undone of await phasesInOrder(ctx, tournament._id)) {
    if (undone.phaseOrder < phase.phaseOrder || !undone.draftStatus) continue;
    await deleteDraftSeats(ctx, undone._id);
    await setDraftStatus(ctx, undone._id, undefined);
    await logAuditEvent(ctx, {
      tournamentId: tournament._id,
      actor: user,
      actorRole: "organizer",
      event: { type: "draft_undone", phaseOrder: undone.phaseOrder },
    });
  }
  if (phase.phaseOrder === 1) await returnToUpcoming(ctx, tournament);
  await ctx.db.patch("tournaments", tournament._id, {
    ...(draftIsLive(phase) && { roundTimer: undefined }),
    progressionRevision: (tournament.progressionRevision ?? 0) + 1,
    updatedAt: Date.now(),
  });
  return phase._id;
}

// Seats the phase's player pool for its player meeting: alphabetical order,
// two per table from the event's starting table (an odd player alone at the
// last table), so nobody is sent to another event's seat. openingField decides
// the pool. A cutoff
// meeting snapshot remains authoritative through pairing, while live status
// still removes dropped qualifiers. Attendance drops happen through the normal
// dropRegistration flow and readers live-join registration status, so seat
// rows are never rewritten.
export async function startPlayerMeeting(
  ctx: MutationCtx,
  { tournament, user }: ProgressionActor,
  phase: Doc<"tournamentPhases">,
): Promise<Id<"tournamentPhases">> {
  if (phase.phaseType !== SWISS_FORMAT) {
    throw userError("Phase is not a Swiss phase");
  }
  if (phase.playerMeeting !== true) {
    throw userError("Player meeting is not enabled for this phase");
  }
  if (phase.playerMeetingStatus !== undefined) {
    throw userError("Player meeting has already started");
  }
  if (phaseDrafts(tournament, phase)) {
    throw userError("This phase starts with a draft instead of a meeting");
  }
  const { named, currentRound } = await openingField(ctx, tournament, phase);
  const startingTable = await nextStartingTable(ctx, tournament, currentRound);
  if (startingTable === null) throw userError(NO_AUTOMATIC_TABLE);
  const lastTable = startingTable + Math.ceil(named.length / 2) - 1;
  if (lastTable > LAST_TABLE) {
    throw userError(
      "Not enough tables through 9999 to seat everyone. Lower the starting table in Settings.",
    );
  }
  // A running event keeps its number, but late entries may have grown it or
  // its neighbor since. An opening meeting's number was just chosen to fit.
  const blocked =
    currentRound &&
    (await meetingRefusal(ctx, tournament, {
      from: startingTable,
      to: lastTable,
    }));
  if (blocked) throw userError(blocked);
  const players = named.map((registration) => ({
    registrationId: registration._id,
    playerName: registration.playerName,
    createdAt: registration.createdAt,
  }));
  players.sort(comparePlayersAlphabetically);

  const now = Date.now();
  for (const [index, player] of players.entries()) {
    await ctx.db.insert("playerMeetingSeats", {
      tournamentId: tournament._id,
      tournamentPhaseId: phase._id,
      registrationId: player.registrationId,
      playerName: player.playerName,
      tableNumber: startingTable + Math.floor(index / 2),
      updatedAt: now,
    });
  }
  if (phase.phaseOrder === 1) {
    await ctx.db.patch("tournaments", tournament._id, {
      checkInLocked: true,
      meetingTable: startingTable,
      updatedAt: Date.now(),
    });
  }
  await openPlayerMeeting(ctx, phase._id);
  await logAuditEvent(ctx, {
    tournamentId: tournament._id,
    actor: user,
    actorRole: "organizer",
    event: {
      type: "player_meeting_started",
      phaseOrder: phase.phaseOrder,
      playerCount: players.length,
    },
  });
  return phase._id;
}
