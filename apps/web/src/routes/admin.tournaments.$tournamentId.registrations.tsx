import { createFileRoute } from '@tanstack/react-router'
import type { RegistrationFilter } from '@paper-pairings/backend/convex/validators'
import { useManagedTournament } from '@/components/organizer-workspace/tournament-manager/tournament-manager-context'
import {
  RegistrationsView,
  isRegistrationFilter,
} from '@/components/organizer-workspace/tournament-manager/registrations-view'

export const Route = createFileRoute(
  '/admin/tournaments/$tournamentId/registrations',
)({
  validateSearch: (
    search: Record<string, unknown>,
  ): { status?: RegistrationFilter } =>
    typeof search.status === 'string' && isRegistrationFilter(search.status)
      ? { status: search.status }
      : {},
  component: RouteComponent,
})

function RouteComponent() {
  const { tournamentId } = useManagedTournament()
  const { status } = Route.useSearch()
  const navigate = Route.useNavigate()
  return (
    <RegistrationsView
      tournamentId={tournamentId}
      filter={status}
      setFilter={(value) =>
        void navigate({ search: { status: value }, replace: true })
      }
    />
  )
}
