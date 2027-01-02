import { useMemo } from 'react'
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
  const listsConventions =
    selected && lifecycle !== 'in_progress' && !formats.length
  const conventions = useEventPages(
    api.conventions.lifecycle.listForOrganization,
    listsConventions
      ? {
          organizationId,
          // A published convention is the one still taking registrations.
          lifecycle: lifecycle === 'upcoming' ? 'registration' : lifecycle,
          ...datesAndName,
        }
      : 'skip',
  )
  const items = useMemo(
    () =>
      tournaments.results.map((tournament) => ({
        key: tournament._id,
        registeredCount: tournament.registeredCount,
        tournament,
      })),
    [tournaments.results],
  )
  const conventionItems = useMemo(
    () =>
      conventions.results.map((convention) => ({
        key: convention._id,
        registeredCount: convention.registeredCount,
        convention,
      })),
    [conventions.results],
  )
  return {
    items,
    conventions: conventionItems,
    // A skipped list never stops loading, so it stays out of the pager.
    paging: [
      ...(selected ? [tournaments] : []),
      ...(listsConventions ? [conventions] : []),
    ],
  }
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
  const setup = useLifecyclePages('setup', filters)
  const upcoming = useLifecyclePages('upcoming', filters)
  const inProgress = useLifecyclePages('in_progress', filters)
  const completed = useLifecyclePages('completed', filters)
  const cancelled = useLifecyclePages('cancelled', filters)
  const items = useMemo(
    () => [
      ...setup.items,
      ...upcoming.items,
      ...inProgress.items,
      ...completed.items,
      ...cancelled.items,
    ],
    [
      setup.items,
      upcoming.items,
      inProgress.items,
      completed.items,
      cancelled.items,
    ],
  )
  // No convention is ever in progress.
  const conventions = useMemo(
    () => [
      ...setup.conventions,
      ...upcoming.conventions,
      ...completed.conventions,
      ...cancelled.conventions,
    ],
    [
      setup.conventions,
      upcoming.conventions,
      completed.conventions,
      cancelled.conventions,
    ],
  )
  if (!selectedOrganization) {
    return (
      <OrganizationEventsPlaceholder
        title="Tournaments"
        loading={organizations === undefined}
      />
    )
  }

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
        items={items}
        conventions={conventions}
        search={search}
        onSearchChange={onSearchChange}
        paging={eventPaging(
          [setup, upcoming, inProgress, completed, cancelled].flatMap(
            (pages) => pages.paging,
          ),
        )}
      />
    </section>
  )
}
