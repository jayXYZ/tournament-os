import type { Doc } from '@paper-pairings/backend/convex/_generated/dataModel'

// Where opening a tournament lands: the page its current stage is run from.
export function landingPage({
  format,
  lifecycle,
  draftStarted,
}: Pick<Doc<'tournaments'>, 'format' | 'lifecycle' | 'draftStarted'>) {
  if (lifecycle === 'setup') return '/admin/tournaments/$tournamentId/settings'
  if (format !== 'registration only') {
    // Seating the first draft closes the field before round one is paired.
    if (
      lifecycle === 'in_progress' ||
      (lifecycle === 'registration' && draftStarted)
    )
      return '/admin/tournaments/$tournamentId/pairings'
    if (lifecycle === 'completed')
      return '/admin/tournaments/$tournamentId/standings'
  }
  return '/admin/tournaments/$tournamentId/registrations'
}
