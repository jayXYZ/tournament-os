import { phaseDrafts } from '@paper-pairings/shared/draft'
import { phaseLabel } from './phase-label'
import { describeCurrentRound, describeNextStep } from './next-step'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { PairingsBoard } from './pairings-board'

// The tournament timeline: which round slots each phase shows, which one comes
// next, and what the one advance action says. Plain functions over the pairings
// board, so the round picker and the advance button read the same answers.

export type PhaseBoard = PairingsBoard['phases'][number]
export type Round = PhaseBoard['rounds'][number]
export type AdvanceStep = Exclude<
  PairingsBoard['nextStep'],
  { kind: 'tournamentCompleted' } | { kind: 'tournamentCancelled' }
>

// What a phase holds before its first round is paired: a player meeting, or
// the draft that replaces it.
export type PhaseOpening = {
  label: 'Meeting' | 'Draft'
  name: 'Player meeting' | 'Draft'
  state: 'pending' | 'live' | 'done'
  // The live or finished state in words.
  status: string
}

export function phaseOpening(
  board: PairingsBoard,
  phase: PhaseBoard['phase'],
): PhaseOpening | null {
  if (phase.draftStatus || phaseDrafts(board.tournament, phase)) {
    const names = { label: 'Draft', name: 'Draft' } as const
    // Ending the event mid-draft leaves the phase's draft status as it was.
    const { lifecycle } = board.tournament
    if (
      (lifecycle === 'completed' || lifecycle === 'cancelled') &&
      phase.draftStatus &&
      phase.draftStatus !== 'completed'
    )
      return { ...names, state: 'done', status: 'Ended' }
    switch (phase.draftStatus) {
      case undefined:
        return { ...names, state: 'pending', status: 'Not started' }
      case 'drafting':
        return { ...names, state: 'live', status: 'In progress' }
      case 'building':
        return { ...names, state: 'live', status: 'Deck building' }
      default:
        return { ...names, state: 'done', status: 'Completed' }
    }
  }
  if (!phase.playerMeeting) return null
  const names = { label: 'Meeting', name: 'Player meeting' } as const
  // "superseded" (the phase's first round was rewound after the meeting)
  // reads as completed: the meeting itself did finish.
  return phase.playerMeetingStatus === undefined
    ? { ...names, state: 'pending', status: 'Not started' }
    : phase.playerMeetingStatus === 'in_progress'
      ? { ...names, state: 'live', status: 'In progress' }
      : { ...names, state: 'done', status: 'Completed' }
}

export type BetweenRoundTarget = {
  phaseId: Id<'tournamentPhases'>
  slotIndex: number
}

// Beyond the rounds that exist, fixed-length phases show their remaining
// planned rounds and dynamic phases show a single unresolved slot, so the list
// reflects the tournament's expected shape. A
// planned round's number is null when it can't be known yet (an earlier
// dynamic phase hasn't resolved its round count).
export type RoundSlot =
  | { kind: 'round'; round: Round }
  | { kind: 'planned'; roundNumber: number | null }
  | { kind: 'unknown' }

// Slots come from the server's timeline projection (model/phases.ts
// phaseTimelines): the engine owns the round-numbering math, this only
// shapes it into slots. A null plannedRoundCount is an unresolved dynamic
// phase — by definition still upcoming or in progress — so it shows the
// single unresolved slot.
export function phaseSlots(phaseBoard: PhaseBoard): Array<RoundSlot> {
  const { rounds, timeline } = phaseBoard
  const slots: Array<RoundSlot> = rounds.map((round) => ({
    kind: 'round',
    round,
  }))

  if (timeline.plannedRoundCount !== null) {
    for (
      let index = rounds.length;
      index < timeline.plannedRoundCount;
      index++
    ) {
      slots.push({
        kind: 'planned',
        roundNumber:
          timeline.startRoundNumber === null
            ? null
            : timeline.startRoundNumber + index,
      })
    }
  } else {
    slots.push({ kind: 'unknown' })
  }

  return slots
}

// Once a completed round is waiting for the next one to be generated, the
// next planned slot becomes the current step. This works within a phase
// and across phase boundaries, including dynamic phases whose slot is
// unresolved.
export function betweenRoundTarget(
  board: PairingsBoard,
): BetweenRoundTarget | null {
  const betweenRounds =
    board.tournament.lifecycle === 'in_progress' &&
    board.nextStep.kind === 'generateNextRound'
  if (!betweenRounds) {
    return null
  }

  let lastRoundPhaseIndex = -1
  for (const [index, phaseBoard] of board.phases.entries()) {
    if (phaseBoard.rounds.length > 0) {
      lastRoundPhaseIndex = index
    }
  }

  for (
    let phaseIndex = Math.max(lastRoundPhaseIndex, 0);
    phaseIndex < board.phases.length;
    phaseIndex++
  ) {
    const phaseBoard = board.phases[phaseIndex]
    const slots = phaseSlots(phaseBoard)
    const slotIndex = slots.findIndex((slot) => slot.kind !== 'round')
    if (slotIndex !== -1) {
      return { phaseId: phaseBoard.phase._id, slotIndex }
    }
  }

  return null
}

// Use the same phase and slot as the timeline. Round numbers restart in
// each phase on the board, even though stored round numbers are global.
export function describeAdvanceTarget(board: PairingsBoard, step: AdvanceStep) {
  if (step.kind === 'publishTournament' || step.kind === 'completeTournament')
    return null
  const opens =
    step.kind === 'startPlayerMeeting' ||
    step.kind === 'startDraft' ||
    step.kind === 'startDeckBuilding'
  if (step.kind !== 'generateNextRound' && !opens)
    return describeCurrentRound(board)

  const target = opens ? step : betweenRoundTarget(board)
  if (!target) return null
  const index = board.phases.findIndex(
    ({ phase }) => phase._id === target.phaseId,
  )
  if (index < 0) return null
  const name = phaseLabel(
    board.phases[index].phase,
    board.phases[index - 1]?.phase,
  )
  if (!('slotIndex' in target)) return name
  const number = target.slotIndex + 1
  return board.phases.length === 1
    ? `Round ${number}`
    : `${name}, round ${number}`
}

// The advance button and the Pairings filter both say this, so the button names
// the tables the filter lists.
export function waitingOnTables(count: number) {
  return `Waiting on ${count} ${count === 1 ? 'table' : 'tables'}`
}

// What the advance control shows for the board's next step. A finished or
// cancelled tournament has no action left, only its terminal state.
export type AdvanceAction =
  | { kind: 'tournamentCancelled' }
  | { kind: 'tournamentCompleted' }
  | {
      kind: 'advance'
      step: AdvanceStep
      label: string
      successLabel: string
      // The full hint, as the button's tooltip while it is blocked.
      title: string | undefined
      // Whether a successful advance clears the organizer's round selection
      // so the views fall back to the newly current round.
      resetsRoundSelection: boolean
    }

// The label, success flash, and hint come from describeNextStep. The icon and
// the mutation are the button's own choice.
export function advanceAction(board: PairingsBoard): AdvanceAction {
  const step = board.nextStep
  if (
    step.kind === 'tournamentCancelled' ||
    step.kind === 'tournamentCompleted'
  ) {
    return { kind: step.kind }
  }

  const description = describeNextStep(board)

  // There is no room for a second line, so a blocked button carries what it
  // is waiting for on its face ("Waiting on 6 tables") and the full hint as
  // its title.
  const outstanding =
    step.kind === 'completeRound' && board.liveRound
      ? board.liveRound.tableCount - board.liveRound.resultsIn
      : 0
  const blockedLabel =
    outstanding > 0
      ? waitingOnTables(outstanding)
      : (step.reason ?? description.actionLabel)

  return {
    kind: 'advance',
    step,
    label: step.ready ? description.actionLabel : blockedLabel,
    successLabel: description.successLabel,
    title: step.ready ? undefined : (description.hint ?? undefined),
    // Starting the timer doesn't change which round is current, so keep
    // whatever round the organizer is viewing instead of resetting it.
    resetsRoundSelection: step.kind !== 'startTimer',
  }
}
