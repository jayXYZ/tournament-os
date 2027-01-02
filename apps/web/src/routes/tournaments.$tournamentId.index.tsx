import { createFileRoute, useLocation } from '@tanstack/react-router'
import { TournamentPublicPage } from '@/components/tournament-public-page'
import { useIsMobile } from '@/hooks/use-mobile'
import { prefetchEvent } from '@/lib/server-prefetch'

export const Route = createFileRoute('/tournaments/$tournamentId/')({
  // The invite search param carries a private event's join code from a
  // /join/<code> link through sign-in redirects and refreshes; the page
  // passes it along to the event query and registration mutation. Anything
  // non-string is dropped rather than rejected — the page then just behaves
  // as if no invite were presented.
  validateSearch: (
    search: Record<string, unknown>,
  ): { invite?: string; decklist?: string } => ({
    decklist: typeof search.decklist === 'string' ? search.decklist : undefined,
    invite: typeof search.invite === 'string' ? search.invite : undefined,
  }),
  loaderDeps: ({ search: { invite } }) => ({ invite }),
  loader: ({ params, deps }) => prefetchEvent(params.tournamentId, deps.invite),
  // Coming back later must not show the first load's event again.
  gcTime: 0,
  component: RouteComponent,
})

function RouteComponent() {
  const { tournamentId: publicCode } = Route.useParams()
  const { invite, decklist } = Route.useSearch()
  const joinCode = useLocation({
    select: (location) => location.state.joinCode,
  })
  const mobile = useIsMobile()
  const navigate = Route.useNavigate()
  return (
    <TournamentPublicPage
      publicCode={publicCode}
      inviteCode={invite}
      prefetched={Route.useLoaderData()}
      joinCode={
        mobile && joinCode === (invite ?? publicCode) ? joinCode : undefined
      }
      decklist={{
        code: decklist,
        select: (code) =>
          void navigate({
            search: { invite, decklist: code },
            state: true,
            replace: true,
            resetScroll: false,
          }),
      }}
    />
  )
}
