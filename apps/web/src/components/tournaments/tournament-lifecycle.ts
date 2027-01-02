import type { Doc } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { StatusTone } from '@/components/shared/status-dot'

// The event list's URL parser runs in the entry bundle and needs these values,
// so they stay apart from the components in tournament-display.tsx.

export type TournamentLifecycle = Doc<'tournaments'>['lifecycle']
export type ConventionLifecycle = Doc<'conventions'>['lifecycle']

export const tournamentLifecycles: Record<
  TournamentLifecycle,
  { label: string; tone: StatusTone }
> = {
  setup: { label: 'Setup', tone: 'muted' },
  upcoming: { label: 'Upcoming', tone: 'accent' },
  in_progress: { label: 'In progress', tone: 'live' },
  completed: { label: 'Completed', tone: 'neutral' },
  cancelled: { label: 'Cancelled', tone: 'danger' },
}

// Every lifecycle in workflow order: the Status chip's options and the
// values the URL codec accepts, so the two can never disagree.
export const tournamentLifecycleValues = Object.keys(
  tournamentLifecycles,
) as Array<TournamentLifecycle>

// The lifecycles an organizer is still working: what the manage table shows
// until they widen the Status filter to finished events. Ended is the one
// hand-written split and active is its complement, so the two always
// partition every lifecycle. The manage list is read per lifecycle, the
// active ones always and the ended ones only while the chip reaches them.
export const endedTournamentLifecycles: Array<TournamentLifecycle> = [
  'completed',
  'cancelled',
]
export const activeTournamentLifecycles: Array<TournamentLifecycle> =
  tournamentLifecycleValues.filter((lifecycle) => !isTournamentEnded(lifecycle))

// Whether the tournament's lifecycle is over — completed or cancelled.
export function isTournamentEnded(
  lifecycle: TournamentLifecycle | ConventionLifecycle,
) {
  return lifecycle === 'completed' || lifecycle === 'cancelled'
}
