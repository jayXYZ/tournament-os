import type { TournamentLifecycle } from '@/components/tournaments/tournament-display'
import { isTournamentEnded } from '@/components/tournaments/tournament-display'

// Only players who already entered can still open a suspended event.
export function SuspendedEventNotice({
  suspended,
  lifecycle,
  draftStarted = false,
}: {
  suspended: boolean
  lifecycle: TournamentLifecycle
  // A first draft closes registration before the event is in progress.
  draftStarted?: boolean
}) {
  if (!suspended || isTournamentEnded(lifecycle)) return null
  return (
    <p className="mt-2 rounded-md border bg-muted/50 px-4 py-3 text-sm">
      {lifecycle === 'in_progress' || draftStarted
        ? 'This event is suspended. Results cannot be reported.'
        : 'This event is suspended and takes no new entries. You can still withdraw while registration is open.'}
    </p>
  )
}
