import { createFileRoute, useLocation } from '@tanstack/react-router'
import { TournamentPublicPage } from '@/components/tournament-public-page'
import { useIsMobile } from '@/hooks/use-mobile'
import { useCheckoutInvite } from '@/lib/checkout-invite'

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
  const checkoutInvite = useCheckoutInvite(publicCode)
  const joinCode = useLocation({
    select: (location) => location.state.joinCode,
  })
  const mobile = useIsMobile()
  const navigate = Route.useNavigate()
  return (
    <TournamentPublicPage
      publicCode={publicCode}
      inviteCode={invite ?? checkoutInvite}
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
