import { createFileRoute, useLocation } from '@tanstack/react-router'
import { SeriesPublicPage } from '@/components/series-public-page'
import { useIsMobile } from '@/hooks/use-mobile'

export const Route = createFileRoute('/series/$code')({
  // As on the event page: the invite opens private sessions, and anything
  // that isn't a string reads as no invite.
  validateSearch: (search: Record<string, unknown>): { invite?: string } => ({
    invite: typeof search.invite === 'string' ? search.invite : undefined,
  }),
  component: RouteComponent,
})

function RouteComponent() {
  const { code } = Route.useParams()
  const { invite } = Route.useSearch()
  const joinCode = useLocation({
    select: (location) => location.state.joinCode,
  })
  const mobile = useIsMobile()
  return (
    <SeriesPublicPage
      publicCode={code}
      inviteCode={invite}
      offerApp={mobile && joinCode === (invite ?? code)}
    />
  )
}
