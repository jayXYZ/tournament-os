import { Link } from '@tanstack/react-router'
import { Plus } from 'lucide-react'
import { useEventPages } from '@paper-pairings/core'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import { useOrganization } from './organization-context'
import { OrganizationEventsPlaceholder } from './organization-events-placeholder'
import type {
  TournamentLifecycle,
  TournamentTableSearchParams,
} from '@/components/tournaments'
import { WorkspacePageHeader } from '@/components/shared/workspace-page-header'
import { TournamentTable, eventFilters } from '@/components/tournaments'
import { eventPaging } from '@/components/tournaments/event-paging'
import { Button } from '@/components/ui/button'

function useLifecyclePages(
  lifecycle: TournamentLifecycle,
  filters: ReturnType<typeof eventFilters>,
) {
  const organizationId =
    useOrganization().selectedOrganization?.organization._id
  const { datesAndName, formats, lifecycles } = filters
  const selected =
    organizationId && (!lifecycles.length || lifecycles.includes(lifecycle))
  const tournaments = useEventPages(
    api.tournaments.lifecycle.listForOrganization,
    selected ? { organizationId, lifecycle, ...datesAndName, formats } : 'skip',
  )
  const conventions = useEventPages(
    api.conventions.lifecycle.listForOrganization,
    selected && lifecycle !== 'in_progress' && !formats.length
      ? {
          organizationId,
          // A published convention is the one still taking registrations.
          lifecycle: lifecycle === 'upcoming' ? 'registration' : lifecycle,
          ...datesAndName,
        }
      : 'skip',
  )
  if (!selected) return []
  return [
    {
      tournaments,
      conventions:
        lifecycle === 'in_progress' || formats.length ? null : conventions,
    },
  ]
}

export function TournamentAdminView({
  search,
  onSearchChange,
}: {
  search: TournamentTableSearchParams
  onSearchChange: (next: TournamentTableSearchParams) => void
}) {
  const { organizations, selectedOrganization } = useOrganization()
  const filters = eventFilters(search, 'manage')
  const pages = [
    ...useLifecyclePages('setup', filters),
    ...useLifecyclePages('upcoming', filters),
    ...useLifecyclePages('in_progress', filters),
    ...useLifecyclePages('completed', filters),
    ...useLifecyclePages('cancelled', filters),
  ]
  if (!selectedOrganization) {
    return (
      <OrganizationEventsPlaceholder
        title="Tournaments"
        loading={organizations === undefined}
      />
    )
  }
  const tournaments = pages.map((page) => page.tournaments)
  const conventions = pages
    .map((page) => page.conventions)
    .filter((page) => page !== null)

  return (
    <section className="flex flex-col gap-4">
      <WorkspacePageHeader
        title="Tournaments"
        actions={
          <Button asChild variant="brand">
            <Link to="/admin/tournaments/new">
              <Plus data-icon="inline-start" />
              Create new tournament
            </Link>
          </Button>
        }
      />
      <TournamentTable
        variant="manage"
        items={tournaments.flatMap((page) =>
          page.results.map((tournament) => ({
            key: tournament._id,
            registeredCount: tournament.registeredCount,
            tournament,
          })),
        )}
        conventions={conventions.flatMap((page) =>
          page.results.map((convention) => ({
            key: convention._id,
            registeredCount: convention.registeredCount,
            convention,
          })),
        )}
        search={search}
        onSearchChange={onSearchChange}
        paging={eventPaging([...tournaments, ...conventions])}
      />
    </section>
  )
}
