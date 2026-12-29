import { Navigate, createFileRoute, useLocation } from '@tanstack/react-router'
import { TournamentPublicPage } from '@/components/tournament-public-page'
import { useIsMobile } from '@/hooks/use-mobile'
import { useCheckoutInvite } from '@/lib/checkout-invite'
import { useAppAuth } from '@/lib/use-app-auth'

export const Route = createFileRoute('/tournaments/$tournamentId/')({
  // The invite search param carries a private event's join code from a
  // /join/<code> link through sign-in redirects and refreshes; the page
  // passes it along to the event query and registration mutation. Anything
  // non-string is dropped rather than rejected — the page then just behaves
  // as if no invite were presented. `join` is the code a signed-out viewer
  // scanned when signing in may open another event for them.
  validateSearch: (
    search: Record<string, unknown>,
  ): { invite?: string; decklist?: string; join?: string } => ({
    decklist: typeof search.decklist === 'string' ? search.decklist : undefined,
    invite: typeof search.invite === 'string' ? search.invite : undefined,
    join: typeof search.join === 'string' ? search.join : undefined,
  }),
  component: RouteComponent,
})

function RouteComponent() {
  const { tournamentId: publicCode } = Route.useParams()
  const { invite, decklist, join } = Route.useSearch()
  const { user, userId } = useAppAuth()
  const checkoutInvite = useCheckoutInvite(publicCode, userId)
  const joinCode = useLocation({
    select: (location) => location.state.joinCode,
  })
  const mobile = useIsMobile()
  const navigate = Route.useNavigate()
  if (join && user)
    return <Navigate to="/join/$code" params={{ code: join }} replace />
  return (
    <TournamentPublicPage
      publicCode={publicCode}
      inviteCode={invite ?? checkoutInvite}
      joinCode={
        mobile && joinCode === (invite ?? join ?? publicCode)
          ? joinCode
          : undefined
      }
      decklist={{
        code: decklist,
        select: (code) =>
          void navigate({
            search: { invite, decklist: code, join },
            state: true,
            replace: true,
            resetScroll: false,
          }),
      }}
    />
  )
}
