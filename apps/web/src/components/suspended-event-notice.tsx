import type { TournamentLifecycle } from '@/components/tournaments/tournament-lifecycle'
import { isTournamentEnded } from '@/components/tournaments/tournament-lifecycle'

// Only players who already entered can still open a suspended event.
export function SuspendedEventNotice({
  suspended,
  lifecycle,
}: {
  suspended: boolean
  lifecycle: TournamentLifecycle | 'registration'
}) {
  if (!suspended || isTournamentEnded(lifecycle)) return null
  return (
    <p className="mt-2 rounded-md border bg-muted/50 px-4 py-3 text-sm">
      {lifecycle === 'in_progress'
        ? 'This event is suspended. Results cannot be reported.'
        : `This event is suspended and takes no new entries. You can still withdraw ${lifecycle === 'registration' ? 'while registration is open' : 'until it starts'}.`}
    </p>
  )
}
