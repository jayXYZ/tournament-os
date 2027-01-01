import {
  DEFAULT_BUILD_DURATION_MS,
  podSizes,
} from '@paper-pairings/shared/draft'
import {
  formatOpening,
  onDemandHours,
  onDemandRegistration,
} from '@paper-pairings/shared/event-start'
import {
  DEFAULT_ROUND_DURATION_MS,
  formatTimer,
} from '@paper-pairings/shared/timer-utils'

import { inProgressRound, liveDraft } from './pairings-board'
import { phaseLabel } from './phase-label'
import type { PairingsBoard } from './pairings-board'

// What the overview's body lists for the tournament's current state.
export type OverviewBody =
  | 'setup'
  | 'registration'
  // Players are drafting or building decks; the next round is not paired.
  | 'draft'
  | 'unpublished-pairings'
  | 'live'
  | 'between-rounds'
  // The last round is complete and only completing the event remains, so
  // the body must not send the organizer to generate another round.
  | 'final-round-complete'
  | 'finished'
  | 'cancelled'

export type NextStepDescription = {
  // The state the live band leads with: "Round 3 of 5", "Not published".
  headline: string
  // The confirmation can spell out both effects of a short button label.
  actionLabel: string
  reviewLabel?: string
  successLabel: string
  // What the action will do, or what is holding it back. Shown beneath the
  // button in the expanded band; the compact strip folds it into a title.
  hint: string | null
  body: OverviewBody
}

// The board's nextStep is the one value that may speak for the tournament's
// state: the advance button already reads it, and the overview's headline,
// hint, and body read this same projection, so the page can never contradict
// itself (a running timer beside "the event has not begun"). Presentation
// only — nothing here re-derives readiness.
export function describeNextStep(board: PairingsBoard): NextStepDescription {
  const { nextStep: step, tournament, field, liveRound } = board
  const roundHeadline = describeCurrentRound(board)
  const generation = tournament.autoPublishPairings
    ? {
        actionLabel: 'Generate & publish pairings',
        reviewLabel: 'Generate and publish pairings',
        successLabel: 'Pairings published',
      }
    : {
        actionLabel: 'Generate pairings',
        successLabel: 'Pairings generated',
      }

  // Once a phase has drafted, its seats decide its first pairings.
  const drafted = liveDraft(board)
  if (
    drafted &&
    (step.kind === 'startTournament' || step.kind === 'generateNextRound')
  ) {
    return {
      headline:
        drafted.draftStatus === 'building' ? 'Deck building' : 'Drafting',
      ...generation,
      hint: step.ready
        ? drafted.phaseType === 'swiss'
          ? 'Ends deck building and pairs each player with the one across their draft table.'
          : 'Ends deck building and pairs the bracket.'
        : step.reason,
      body: 'draft',
    }
  }

  switch (step.kind) {
    case 'publishTournament':
      return {
        headline: 'Not published',
        actionLabel: 'Publish',
        successLabel: 'Published',
        hint: step.ready
          ? tournament.seriesId && !tournament.onDemand
            ? 'Publishes every start time of this event.'
            : 'Nobody can register until the event is published.'
          : step.reason,
        body: 'setup',
      }
    case 'startPlayerMeeting':
      // A meeting is pending before the event (the first phase's) or between
      // phases (a cut's), and the headline follows the lifecycle like the body.
      return {
        headline:
          tournament.lifecycle === 'in_progress'
            ? `${roundHeadline} complete`
            : describeRegistration(board),
        actionLabel: 'Start player meeting',
        successLabel: 'Meeting started',
        hint: step.ready
          ? 'Seats the field alphabetically. Players see their seat while the meeting is live.'
          : step.reason,
        body:
          tournament.lifecycle === 'in_progress'
            ? 'between-rounds'
            : 'registration',
      }
    case 'startDraft':
      return {
        headline:
          tournament.lifecycle === 'in_progress'
            ? `${roundHeadline} complete`
            : describeRegistration(board),
        actionLabel: 'Seat the draft',
        successLabel: 'Draft seated',
        hint: step.ready
          ? tournament.lifecycle === 'in_progress'
            ? 'Seats everyone who advances in new pods, grouped by their standing.'
            : `Seats ${field.active} players at random in ${describePods(field.active)}${tournament.registration === 'open' ? ' and closes registration' : ''}.${describeEnded(tournament)}`
          : step.reason,
        body:
          tournament.lifecycle === 'in_progress'
            ? 'between-rounds'
            : 'registration',
      }
    case 'startDeckBuilding':
      return {
        headline: 'Drafting',
        actionLabel: 'Start deck building',
        successLabel: 'Deck building started',
        hint: step.ready
          ? `Starts a ${formatTimer(tournament.buildDurationMs ?? DEFAULT_BUILD_DURATION_MS)} clock. Do this when every pod has finished drafting.`
          : step.reason,
        body: 'draft',
      }
    case 'startTournament':
      return {
        headline:
          tournament.lifecycle === 'upcoming'
            ? describeRegistration(board)
            : 'Ready to pair round 1',
        ...generation,
        hint: step.ready
          ? `Pairs round 1 for ${field.active} ${field.active === 1 ? 'player' : 'players'}${tournament.lifecycle === 'upcoming' ? ' and starts the event' : ''}.`
          : step.reason,
        // Under way with no round: its draft stands and round one was rewound.
        body: tournament.lifecycle === 'upcoming' ? 'registration' : 'draft',
      }
    case 'publishPairings':
      return {
        headline: `${roundHeadline} paired`,
        actionLabel: 'Publish pairings',
        successLabel: 'Pairings published',
        // Blocked when a broken pairing left players unpaired; the reason
        // names how many, which is what the organizer has to fix.
        hint: step.ready
          ? 'Players cannot see their tables until pairings are published.'
          : step.reason,
        body: 'unpublished-pairings',
      }
    case 'startTimer':
      return {
        headline: roundHeadline,
        actionLabel: 'Start round timer',
        successLabel: 'Timer started',
        hint: `${formatTimer(tournament.roundDurationMs ?? DEFAULT_ROUND_DURATION_MS)} round. Results can be entered before the timer starts.`,
        body: 'live',
      }
    case 'completeRound':
      return {
        headline: roundHeadline,
        actionLabel: tournament.reviewStandings
          ? 'End round'
          : 'End round & post standings',
        reviewLabel: tournament.reviewStandings
          ? 'Complete round'
          : 'Complete round and post standings',
        successLabel: 'Round completed',
        hint: step.ready
          ? tournament.reviewStandings
            ? 'Completes the round and holds standings for review.'
            : 'All results are in. Posts standings and readies the next round.'
          : liveRound
            ? `Available once all ${liveRound.tableCount} results are in.`
            : step.reason,
        body: 'live',
      }
    case 'generateNextRound':
      return {
        headline: `${roundHeadline} complete`,
        ...generation,
        hint: step.ready
          ? tournament.reviewStandings
            ? 'Pairs the next round without releasing standings.'
            : 'Pairs the next round from the posted standings.'
          : step.reason,
        body: 'between-rounds',
      }
    case 'completeTournament':
      return {
        headline: 'Final round complete',
        actionLabel: 'Complete tournament',
        successLabel: 'Tournament completed',
        hint: step.ready
          ? tournament.reviewStandings
            ? 'Closes the event. Release final standings separately.'
            : 'Posts final standings and closes the event.'
          : step.reason,
        body: 'final-round-complete',
      }
    case 'tournamentCompleted':
      return {
        headline: 'Finished',
        actionLabel: 'Tournament complete',
        successLabel: 'Tournament complete',
        hint: null,
        body: 'finished',
      }
    case 'tournamentCancelled':
      return {
        headline: 'Cancelled',
        actionLabel: 'Tournament cancelled',
        successLabel: 'Tournament cancelled',
        hint: null,
        body: 'cancelled',
      }
  }
}

function describeRegistration({ field, tournament }: PairingsBoard) {
  const count = `${field.confirmed} of ${tournament.playerCapacity}`
  // Its hours decide, and the registration bar above follows their clock.
  if (tournament.onDemand && tournament.registration === 'open')
    return `${count} registered`
  const state =
    tournament.registration === 'open'
      ? 'open'
      : tournament.registrationOpensAt === undefined
        ? 'closed'
        : 'not open yet'
  return `Registration ${state}, ${count}`
}

function describePods(playerCount: number) {
  const sizes = podSizes(playerCount)
  return sizes.length === 1
    ? 'one pod'
    : `${sizes.length} pods (${sizes.join(', ')})`
}

export type RoundPosition = {
  // The phase's name as the timeline shows it.
  phaseName: string
  // 1-based within the phase. Round numbers are global across the
  // tournament, so this counts from the phase's timeline start
  // (model/phases.ts).
  roundInPhase: number
  // null while the phase's length is still unresolved.
  planned: number | null
}

// Where a round sits in its phase. The one derivation the headline and the
// live band's Round cell both read, so "Round 3 of 5" can never disagree with
// the "3 of 5" figure beside it.
export function roundPosition(
  board: PairingsBoard,
  round: PairingsBoard['phases'][number]['rounds'][number],
): RoundPosition {
  const phaseIndex = board.phases.findIndex(
    (phaseBoard) => phaseBoard.phase._id === round.tournamentPhaseId,
  )
  const phaseBoard = board.phases[phaseIndex]
  const start = phaseBoard.timeline.startRoundNumber ?? round.roundNumber
  return {
    phaseName: phaseLabel(
      phaseBoard.phase,
      phaseIndex > 0 ? board.phases[phaseIndex - 1].phase : undefined,
    ),
    roundInPhase: round.roundNumber - start + 1,
    planned: phaseBoard.timeline.plannedRoundCount,
  }
}

// "Round 3 of 5" for a single-phase event; "Swiss, round 3 of 5" once phases
// need naming. Falls back to the latest round when nothing is in progress
// (between rounds).
export function describeCurrentRound(board: PairingsBoard) {
  const round =
    inProgressRound(board) ??
    board.phases.flatMap((phaseBoard) => phaseBoard.rounds).at(-1)
  if (!round) {
    return 'Round 1'
  }
  const { phaseName, roundInPhase, planned } = roundPosition(board, round)
  const position =
    planned === null
      ? `round ${roundInPhase}`
      : `round ${roundInPhase} of ${planned}`
  if (board.phases.length === 1) {
    return position.replace('round', 'Round')
  }
  return `${phaseName}, ${position}`
}

// The board has no clock, so it can call the start ready outside an on-demand
// event's hours. The server refuses it, and this says so first. A full event can
// still start after its last start, and so can one whose player meeting began.
export function withinOnDemandHours(
  board: PairingsBoard,
  now: number,
): PairingsBoard {
  const { nextStep, tournament } = board
  const hours = onDemandHours(tournament)
  const window = onDemandRegistration(tournament, now)
  if (
    !hours ||
    window === 'open' ||
    (window === 'over' &&
      (tournament.confirmedRegistrationCount >= tournament.playerCapacity ||
        board.phases[0]?.phase.playerMeetingStatus === 'in_progress')) ||
    (nextStep.kind !== 'startTournament' &&
      nextStep.kind !== 'startPlayerMeeting' &&
      nextStep.kind !== 'startDraft')
  )
    return board
  return {
    ...board,
    nextStep: {
      ...nextStep,
      ready: false,
      reason:
        window === 'early'
          ? `Can’t start before it opens on ${formatOpening(hours.opensAt, tournament.timeZone)}`
          : 'The last start passed before this event filled',
    },
  }
}

// What seating the first draft ends, which undoing it does not bring back.
// Entries waitlisted by hand stay on file.
function describeEnded({
  automaticWaitlist,
  entryFeeCents,
}: PairingsBoard['tournament']) {
  if (automaticWaitlist && entryFeeCents)
    return ' Waitlist places and unpaid checkouts end for good.'
  if (automaticWaitlist) return ' Waitlist places end for good.'
  return entryFeeCents ? ' Unpaid checkouts end for good.' : ''
}
