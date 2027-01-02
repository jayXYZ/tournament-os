import { missedCheckInText } from '@paper-pairings/core'
import type { MissedCheckIn as Missed } from '@paper-pairings/core'

// Why the viewer's seat is gone. Stays until they join again.
export function MissedCheckIn({
  missed,
  canRejoin,
}: {
  missed: Missed
  canRejoin: boolean
}) {
  return (
    <p
      role="alert"
      className="rounded-md border bg-muted/50 px-4 py-3 text-sm wrap-anywhere"
    >
      {missedCheckInText(missed, canRejoin)}
    </p>
  )
}
