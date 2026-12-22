import { createFileRoute } from '@tanstack/react-router'
import { useManagedTournament } from '@/components/organizer-workspace/tournament-manager/tournament-manager-context'
import { Producer } from '@/components/broadcast/desk/producer'

export const Route = createFileRoute(
  '/admin/tournaments/$tournamentId/broadcast',
)({ component: BroadcastRoute })
function BroadcastRoute() {
  const { tournamentId, tournament } = useManagedTournament()
  return <Producer tournamentId={tournamentId} name={tournament.name} />
}
