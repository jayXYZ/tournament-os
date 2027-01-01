import {
  DEFAULT_BUILD_DURATION_MS,
  podSizes,
} from '@paper-pairings/shared/draft'
import {
  formatOnDemandOpening,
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

export type NextStepDescription = {
  // The confirmation can spell out both effects of a short button label.
  actionLabel: string
  reviewLabel?: string
  successLabel: string
  // What the action will do, or what is holding it back.
  hint: string | null
}

// What the board's nextStep does, in words. Presentation only: nothing here
// re-derives readiness.
export function describeNextStep(board: PairingsBoard): NextStepDescription {
  const { nextStep: step, tournament, field, liveRound } = board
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
      ...generation,
      hint: step.ready
        ? drafted.phaseType === 'swiss'
          ? 'Ends deck building and pairs each player with the one across their draft table.'
          : 'Ends deck building and pairs the bracket.'
        : step.reason,
    }
  }

  switch (step.kind) {
    case 'publishTournament':
      return {
        actionLabel: 'Publish & open registration',
        reviewLabel: 'Publish and open registration',
        successLabel: 'Registration opened',
        hint: step.ready
          ? tournament.seriesId && !tournament.onDemand
            ? 'Opens registration for every start time of this event.'
            : 'Nobody can register until the event is published.'
          : step.reason,
      }
    case 'startPlayerMeeting':
      return {
        actionLabel: 'Start player meeting',
        successLabel: 'Meeting started',
        hint: step.ready
          ? 'Seats the field alphabetically. Players see their seat while the meeting is live.'
          : step.reason,
      }
    case 'startDraft':
      return {
        actionLabel: 'Seat the draft',
        successLabel: 'Draft seated',
        hint: step.ready
          ? tournament.lifecycle === 'in_progress'
            ? 'Seats everyone who advances in new pods, grouped by their standing.'
            : `Seats ${field.active} players at random in ${describePods(field.active)} and closes registration.${describeEnded(tournament)}`
          : step.reason,
      }
    case 'startDeckBuilding':
      return {
        actionLabel: 'Start deck building',
        successLabel: 'Deck building started',
        hint: step.ready
          ? `Starts a ${formatTimer(tournament.buildDurationMs ?? DEFAULT_BUILD_DURATION_MS)} clock. Do this when every pod has finished drafting.`
          : step.reason,
      }
    case 'startTournament':
      return {
        ...generation,
        hint: step.ready
          ? `Pairs round 1 for ${field.active} ${field.active === 1 ? 'player' : 'players'} and starts the event.`
          : step.reason,
      }
    case 'publishPairings':
      return {
        actionLabel: 'Publish pairings',
        successLabel: 'Pairings published',
        // Blocked when a broken pairing left players unpaired; the reason
        // names how many, which is what the organizer has to fix.
        hint: step.ready
          ? 'Players cannot see their tables until pairings are published.'
          : step.reason,
      }
    case 'startTimer':
      return {
        actionLabel: 'Start round timer',
        successLabel: 'Timer started',
        hint: `${formatTimer(tournament.roundDurationMs ?? DEFAULT_ROUND_DURATION_MS)} round. Results can be entered before the timer starts.`,
      }
    case 'completeRound':
      return {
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
            ? `${liveRound.resultsIn} of ${liveRound.tableCount} results in, ${liveRound.activeTableCount} ${liveRound.activeTableCount === 1 ? 'table' : 'tables'} still playing.`
            : step.reason,
      }
    case 'generateNextRound':
      return {
        ...generation,
        hint: step.ready
          ? tournament.reviewStandings
            ? 'Pairs the next round without releasing standings.'
            : 'Pairs the next round from the posted standings.'
          : step.reason,
      }
    case 'completeTournament':
      return {
        actionLabel: 'Complete tournament',
        successLabel: 'Tournament completed',
        hint: step.ready
          ? tournament.reviewStandings
            ? 'Closes the event. Release final standings separately.'
            : 'Posts final standings and closes the event.'
          : step.reason,
      }
    case 'tournamentCompleted':
      return {
        actionLabel: 'Tournament complete',
        successLabel: 'Tournament complete',
        hint: null,
      }
    case 'tournamentCancelled':
      return {
        actionLabel: 'Tournament cancelled',
        successLabel: 'Tournament cancelled',
        hint: null,
      }
  }
}

function describePods(playerCount: number) {
  const sizes = podSizes(playerCount)
  return sizes.length === 1
    ? 'one pod'
    : `${sizes.length} pods (${sizes.join(', ')})`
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
  const phaseIndex = board.phases.findIndex(
    (phaseBoard) => phaseBoard.phase._id === round.tournamentPhaseId,
  )
  const { phase, timeline } = board.phases[phaseIndex]
  // Round numbers are global across the tournament, so count from the phase's
  // timeline start (model/phases.ts). `planned` is null while the phase's
  // length is still unresolved.
  const roundInPhase =
    round.roundNumber - (timeline.startRoundNumber ?? round.roundNumber) + 1
  const planned = timeline.plannedRoundCount
  const position =
    planned === null
      ? `round ${roundInPhase}`
      : `round ${roundInPhase} of ${planned}`
  if (board.phases.length === 1) {
    return position.replace('round', 'Round')
  }
  return `${phaseLabel(phase, board.phases[phaseIndex - 1]?.phase)}, ${position}`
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
          ? `Can’t start before it opens on ${formatOnDemandOpening(hours, tournament.timeZone)}`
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
