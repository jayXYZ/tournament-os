import { Navigate, createFileRoute } from '@tanstack/react-router'
import { landingPage } from '@/components/organizer-workspace/tournament-manager/landing-page'
import { useManagedTournament } from '@/components/organizer-workspace/tournament-manager/tournament-manager-context'

export const Route = createFileRoute('/admin/tournaments/$tournamentId/')({
  component: RouteComponent,
})

function RouteComponent() {
  const { tournament, publicCode } = useManagedTournament()
  return (
    <Navigate
      to={landingPage(tournament)}
      params={{ tournamentId: publicCode }}
      replace
    />
  )
}
