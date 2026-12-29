import { Link } from '@tanstack/react-router'
import { useRoundTimer } from '@paper-pairings/core'
import { Timer } from 'lucide-react'

import { DEFAULT_BUILD_DURATION_MS } from '@paper-pairings/shared/draft'
import {
  DEFAULT_ROUND_DURATION_MS,
  formatTimer,
} from '@paper-pairings/shared/timer-utils'

import { inProgressRound, liveDraft } from './pairings-board'
import type { PairingsBoard } from './pairings-board'
import { RoundTimerPill } from '@/components/shared/round-timer-indicator'
import { isTournamentEnded } from '@/components/tournaments'

// The tournament's timer, but only while it belongs to the round actually in
// progress, or to deck building, which has no round yet. completeRound clears the timer server-side, so a mismatch is a
// transient/stale state that displays should treat as "no timer".
export function activeRoundTimer(board: PairingsBoard) {
  const timer = board.tournament.roundTimer
  if (!timer) {
    return null
  }
  if (!timer.roundId) {
    return liveDraft(board)?.draftStatus === 'building' ? timer : null
  }
  const currentRound = inProgressRound(board)
  return currentRound && timer.roundId === currentRound._id ? timer : null
}

// Compact countdown in the tournament subnav, linking to the Timer tab.
// Stays visible for the whole live tournament — before the timer starts it
// shows the configured round length in a muted "not started" state — so the
// strip's layout is stable and the timer controls are always one click away.
export function RoundTimerChip({
  board,
  publicCode,
}: {
  board: PairingsBoard
  publicCode: string
}) {
  const { lifecycle, roundDurationMs, buildDurationMs } = board.tournament
  const draft = liveDraft(board)
  const timer = useRoundTimer(activeRoundTimer(board))
  if (isTournamentEnded(lifecycle)) {
    return null
  }
  const duration = formatTimer(
    draft
      ? (buildDurationMs ?? DEFAULT_BUILD_DURATION_MS)
      : (roundDurationMs ?? DEFAULT_ROUND_DURATION_MS),
  )
  const label =
    timer.phase === 'idle'
      ? `Not started ${duration}`
      : timer.phase === 'paused'
        ? `Paused ${timer.formatted}`
        : timer.formatted

  return (
    <Link
      to="/admin/tournaments/$tournamentId/timer"
      params={{ tournamentId: publicCode }}
      aria-label={`${draft ? 'Deck building' : 'Round'} timer: open timer controls, ${label}`}
      className="inline-flex shrink-0 whitespace-nowrap rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-iris-11"
    >
      {/* Sized on the button metrics (h-7, px-2.5) so the chip sits flush
          with the advance button beside it in the subnav. */}
      {timer.phase !== 'idle' ? (
        <RoundTimerPill
          snapshot={timer}
          className="h-7 bg-background px-2.5 transition-colors hover:bg-input/50 max-[24rem]:px-1.5 max-[24rem]:[&>svg]:hidden"
        />
      ) : (
        <span className="inline-flex h-7 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-xs font-medium tabular-nums text-muted-foreground transition-colors hover:bg-input/50 max-[24rem]:px-1.5 max-[24rem]:[&>svg]:hidden">
          <Timer className="size-3.5 shrink-0" aria-hidden="true" />
          <span className="font-normal">Not started</span> {duration}
        </span>
      )}
    </Link>
  )
}
