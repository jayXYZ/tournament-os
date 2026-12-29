import type { FunctionReturnType } from 'convex/server'
import type { api } from '@paper-pairings/backend/convex/_generated/api'

export type PairingsBoard = FunctionReturnType<
  typeof api.tournaments.rounds.getPairingsBoard
>

// The phase whose players are drafting or building their decks right now.
// Cancelling or completing an event ends its draft.
export function liveDraft(board: PairingsBoard) {
  const { lifecycle } = board.tournament
  if (lifecycle !== 'registration' && lifecycle !== 'in_progress')
    return undefined
  return board.phases.find(
    ({ phase }) =>
      phase.draftStatus === 'drafting' || phase.draftStatus === 'building',
  )?.phase
}

// The round currently being played, across all phases. At most one round is
// ever in progress at a time.
export function inProgressRound(board: PairingsBoard) {
  return board.phases
    .flatMap((phaseBoard) => phaseBoard.rounds)
    .find((round) => round.roundStatus === 'in_progress')
}
