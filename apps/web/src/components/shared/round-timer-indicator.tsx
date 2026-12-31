import { Timer } from 'lucide-react'
import { useRoundTimer } from '@paper-pairings/core'
import { formatTimeExtension } from '@paper-pairings/shared/timer-utils'

import type { RoundTimer } from '@paper-pairings/core'
import { cn } from '@/lib/utils'

// Compact read-only live countdown for the tournament's round timer, shared by
// the public event page, player controller, and admin chrome. Renders nothing
// when no timer is set; overtime (and a timer paused in overtime) goes
// destructive with a "+m:ss" count-up.
export function RoundTimerIndicator({
  timer,
  className,
}: {
  timer: RoundTimer | null | undefined
  className?: string
}) {
  const snapshot = useRoundTimer(timer)
  return (
    <RoundTimerPill
      snapshot={snapshot}
      label={timer?.roundId ? undefined : 'Deck building'}
      className={className}
    />
  )
}

// Presentational half of RoundTimerIndicator, for surfaces that show one
// timer in several slots at once (the player controller's phone app bar and
// desktop status strip): call useRoundTimer once and hand its snapshot to a
// pill per slot, instead of mounting a ticking interval per copy. Returns
// null — no wrapper element — while idle, so `:empty`-collapsed containers
// still see nothing. A snapshot taken with a match time extension counts
// down to that match's deadline and carries a "+5 min" marker so the player
// can tell why their clock differs from the room's. `label` names a clock
// that isn't a round's, where nothing beside the pill does.
export function RoundTimerPill({
  snapshot,
  label,
  className,
}: {
  snapshot: ReturnType<typeof useRoundTimer>
  label?: string
  className?: string
}) {
  const { phase, remainingMs, formatted, extensionMs } = snapshot
  if (phase === 'idle') {
    return null
  }

  const overtime = remainingMs < 0
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-medium tabular-nums',
        overtime
          ? 'border-destructive/40 text-red-11'
          : 'border-border text-foreground',
        className,
      )}
    >
      <Timer className="size-3.5 shrink-0" aria-hidden="true" />
      {label ? (
        <span className="font-normal text-muted-foreground">{label} </span>
      ) : null}
      {phase === 'paused' ? (
        <span className="font-normal text-muted-foreground">Paused </span>
      ) : null}
      {formatted}
      {extensionMs !== null ? (
        <span className="font-normal text-muted-foreground">
          <span className="sr-only">includes a time extension of </span>
          {formatTimeExtension(extensionMs)}
        </span>
      ) : null}
    </span>
  )
}
