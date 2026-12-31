import { Outlet, createFileRoute } from '@tanstack/react-router'
import { useQuery } from 'convex/react'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { AdminViewsLayout } from '@/components/organizer-workspace/admin-views-layout'
import { ManagedBroadcastProvider } from '@/components/organizer-workspace/broadcast/managed-broadcast'
import { WorkspaceSubnav } from '@/components/shared/workspace-subnav'
import { Skeleton } from '@/components/ui/skeleton'

export const Route = createFileRoute('/admin/broadcasts/$broadcastId')({
  component: BroadcastLayout,
})

function BroadcastLayout() {
  const { broadcastId } = Route.useParams()
  const broadcast = useQuery(api.broadcasts.setup.get, { broadcastId })
  const base = `/admin/broadcasts/${broadcastId}`

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {broadcast && (
        <WorkspaceSubnav
          aria-label="Broadcast sections"
          items={[
            { label: 'Live', href: base },
            { label: 'Setup', href: `${base}/setup` },
          ]}
        />
      )}
      <AdminViewsLayout>
        {broadcast === undefined ? (
          <Skeleton className="h-72" />
        ) : broadcast === null ? (
          <p className="text-sm text-muted-foreground">Broadcast not found.</p>
        ) : (
          <ManagedBroadcastProvider
            key={broadcast.broadcastId}
            value={broadcast}
          >
            <Outlet />
          </ManagedBroadcastProvider>
        )}
      </AdminViewsLayout>
    </div>
  )
}
