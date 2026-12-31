import { scheduleWarningText } from '@paper-pairings/core'
import type { PlayerTournamentEvent } from '@paper-pairings/core'

export function ScheduleWarning({
  convention,
}: {
  convention: PlayerTournamentEvent['convention']
}) {
  const warning = scheduleWarningText(convention)
  return warning ? (
    <p
      role="status"
      className="rounded-md border bg-muted/50 px-4 py-3 text-sm font-medium"
    >
      {warning}
    </p>
  ) : null
}
