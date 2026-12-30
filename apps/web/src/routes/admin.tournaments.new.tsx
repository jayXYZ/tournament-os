import { createFileRoute } from '@tanstack/react-router'
import { AdminViewsLayout } from '@/components/organizer-workspace/admin-views-layout'
import { CreateTournamentView } from '@/components/organizer-workspace/create-tournament-view'

export const Route = createFileRoute('/admin/tournaments/new')({
  component: RouteComponent,
})

function RouteComponent() {
  return (
    <AdminViewsLayout>
      <CreateTournamentView />
    </AdminViewsLayout>
  )
}
