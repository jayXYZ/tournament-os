import { createFileRoute } from '@tanstack/react-router'
import { PlayerHome } from '@/components/player-home'
import { parseTournamentTableSearch } from '@/components/tournaments'
import { prefetchSchedule } from '@/lib/server-prefetch'

export const Route = createFileRoute('/')({
  // The public schedule's search and filter chips live in the URL.
  validateSearch: parseTournamentTableSearch,
  // A filtered link waits for the live lists: its dates are the viewer's days.
  loader: ({ location }) =>
    Object.values(parseTournamentTableSearch(location.search)).some(Boolean)
      ? undefined
      : prefetchSchedule(),
  // Coming back later must not show the first load's rows again.
  gcTime: 0,
  component: RouteComponent,
})

function RouteComponent() {
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  return (
    <PlayerHome
      prefetched={Route.useLoaderData()}
      scheduleSearch={search}
      onScheduleSearchChange={(next) =>
        void navigate({ search: next, replace: true })
      }
    />
  )
}
