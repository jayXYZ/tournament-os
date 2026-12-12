import { createFileRoute } from '@tanstack/react-router'
import { PlayerHome } from '@/components/player-home'
import { parsePublicScheduleSearch } from '@/components/tournaments'

export const Route = createFileRoute('/')({
  // The public schedule's search and filter chips live in the URL.
  validateSearch: parsePublicScheduleSearch,
  component: RouteComponent,
})

function RouteComponent() {
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  return (
    <PlayerHome
      scheduleSearch={search}
      view={search.view ?? 'upcoming'}
      onViewChange={(view) =>
        void navigate({
          search: (previous) => ({
            ...previous,
            view: view === 'open' ? 'open' : undefined,
          }),
          replace: true,
        })
      }
      onScheduleSearchChange={(next) =>
        void navigate({
          search: (previous) => ({ ...next, view: previous.view }),
          replace: true,
        })
      }
    />
  )
}
