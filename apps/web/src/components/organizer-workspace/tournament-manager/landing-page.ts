import type { Doc } from '@paper-pairings/backend/convex/_generated/dataModel'

// Where opening a tournament lands: the page its current stage is run from.
export function landingPage({
  format,
  lifecycle,
}: Pick<Doc<'tournaments'>, 'format' | 'lifecycle'>) {
  if (lifecycle === 'setup') return '/admin/tournaments/$tournamentId/settings'
  if (format !== 'registration only') {
    if (lifecycle === 'in_progress')
      return '/admin/tournaments/$tournamentId/pairings'
    if (lifecycle === 'completed')
      return '/admin/tournaments/$tournamentId/standings'
  }
  return '/admin/tournaments/$tournamentId/registrations'
}
