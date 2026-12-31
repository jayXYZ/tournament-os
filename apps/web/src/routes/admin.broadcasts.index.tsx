import { createFileRoute } from '@tanstack/react-router'
import { AdminViewsLayout } from '@/components/organizer-workspace/admin-views-layout'
import { BroadcastsView } from '@/components/organizer-workspace/broadcast/broadcasts-view'

export const Route = createFileRoute('/admin/broadcasts/')({
  component: RouteComponent,
})

function RouteComponent() {
  return (
    <AdminViewsLayout>
      <BroadcastsView />
    </AdminViewsLayout>
  )
}
