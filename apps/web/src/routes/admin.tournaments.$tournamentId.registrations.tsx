import { createFileRoute } from '@tanstack/react-router'
import type { RegistrationFilter } from '@paper-pairings/backend/convex/validators'
import { useManagedTournament } from '@/components/organizer-workspace/tournament-manager/tournament-manager-context'
import { isRegistrationFilter } from '@/components/organizer-workspace/tournament-manager/registration-filter'
import { RegistrationsView } from '@/components/organizer-workspace/tournament-manager/registrations-view'

export const Route = createFileRoute(
  '/admin/tournaments/$tournamentId/registrations',
)({
  validateSearch: (
    search: Record<string, unknown>,
  ): { status?: RegistrationFilter } =>
    // The explicit undefined matters. The router merges this result over the
    // raw search, so leaving the key out would pass an unknown filter through.
    ({
      status:
        typeof search.status === 'string' && isRegistrationFilter(search.status)
          ? search.status
          : undefined,
    }),
  component: RouteComponent,
})

function RouteComponent() {
  const { tournament } = useManagedTournament()
  const { status } = Route.useSearch()
  const navigate = Route.useNavigate()
  return (
    <RegistrationsView
      key={tournament._id}
      tournament={tournament}
      filter={status}
      setFilter={(value) =>
        void navigate({ search: { status: value }, replace: true })
      }
    />
  )
}
