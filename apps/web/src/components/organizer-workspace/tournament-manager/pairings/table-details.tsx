import { createContext, useContext } from 'react'
import {
  extendRoundTimer,
  formatTimer,
} from '@paper-pairings/shared/timer-utils'
import type { RoundTimerState } from '@paper-pairings/shared/timer-utils'
import type { PairingRow } from './pairing-row'
import { TimeExtensionBadge } from '@/components/shared/score-slip'
import { Badge } from '@/components/ui/badge'
import { useClientClock } from '@/hooks/use-client-clock'

// Clock updates must not recreate the table's column renderers and unmount
// an open editor. Null is a live round waiting for its clock, undefined is
// a historical pairing with no deadline.
export const TableClock = createContext<RoundTimerState | null | undefined>(
  undefined,
)

export const ReminderOffset = createContext<number | undefined>(undefined)
const localTime = new Intl.DateTimeFormat(undefined, {
  hour: 'numeric',
  minute: '2-digit',
})

function RunningDeadline({ endsAt }: { endsAt: number }) {
  const now = useClientClock({ resolutionMs: 1000 })
  const time = localTime.format(endsAt)
  return now > endsAt ? `overtime · deadline ${time}` : `ends ${time}`
}

function deadline(timer: RoundTimerState | null | undefined) {
  if (!timer) return 'waiting for round timer'
  if (timer.kind === 'running') return <RunningDeadline endsAt={timer.endsAt} />
  return timer.remainingMs < 0
    ? `paused · ${formatTimer(timer.remainingMs)} overtime`
    : `paused · ${formatTimer(timer.remainingMs)} left`
}

export function TableDetails({ match }: { match: PairingRow['match'] }) {
  const timer = useContext(TableClock)
  const extension = match.timeExtension
  const offset = useContext(ReminderOffset)
  const adjusted = extendRoundTimer(timer, extension)
  const live =
    match.matchStatus === 'upcoming' &&
    timer !== undefined &&
    (!timer || timer.roundId === match.tournamentRoundId)
  const due =
    live &&
    !match.tableEmpty &&
    adjusted?.kind === 'running' &&
    offset !== undefined
      ? adjusted.endsAt + offset * 60000
      : null
  if (!extension && !match.tableEmpty && due === null) return null
  return (
    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
      {due !== null && (
        <span className="print:hidden">Reminder · {localTime.format(due)}</span>
      )}
      {match.tableEmpty && (
        <Badge className="print:hidden" variant="brand">
          Empty · result missing
        </Badge>
      )}
      {extension && (
        <span className="inline-flex flex-wrap items-center gap-1 tabular-nums">
          <TimeExtensionBadge extensionMs={extension.extensionMs} />
          {live && (
            <span>· {deadline(extendRoundTimer(timer, extension))}</span>
          )}
        </span>
      )}
    </div>
  )
}
