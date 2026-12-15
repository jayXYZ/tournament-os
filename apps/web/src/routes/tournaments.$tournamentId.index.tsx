import { createFileRoute } from '@tanstack/react-router'
import { TournamentPublicPage } from '@/components/tournament-public-page'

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
  component: RouteComponent,
})

function RouteComponent() {
  const { tournamentId: publicCode } = Route.useParams()
  const { invite, decklist } = Route.useSearch()
  const navigate = Route.useNavigate()
  return (
    <TournamentPublicPage
      publicCode={publicCode}
      inviteCode={invite}
      decklist={{
        code: decklist,
        select: (code) =>
          void navigate({
            search: { invite, decklist: code },
            replace: true,
            resetScroll: false,
          }),
      }}
    />
  )
}
