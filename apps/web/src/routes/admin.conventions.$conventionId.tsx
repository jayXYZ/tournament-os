import { useMemo } from 'react'
import { Outlet, createFileRoute } from '@tanstack/react-router'
import { useQuery } from 'convex/react'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { AdminViewsLayout } from '@/components/organizer-workspace/admin-views-layout'
import { ManagedConventionProvider } from '@/components/organizer-workspace/convention-manager/convention-manager-context'
import { ConventionManagerSubnav } from '@/components/organizer-workspace/convention-manager/convention-manager-subnav'
import { Skeleton } from '@/components/ui/skeleton'

export const Route = createFileRoute('/admin/conventions/$conventionId')({
  component: ConventionManagerLayout,
})

function ConventionManagerLayout() {
  // The URL param is the public convention code, not the Convex id.
  const { conventionId: publicCode } = Route.useParams()
  const managed = useQuery(api.conventions.lifecycle.getManagedConvention, {
    publicCode,
  })

  const conventionId = managed?.convention._id
  const context = useMemo(
    () => conventionId && { publicCode, conventionId },
    [publicCode, conventionId],
  )

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {managed && (
        <ConventionManagerSubnav
          publicCode={publicCode}
          conventionId={managed.convention._id}
          lifecycle={managed.convention.lifecycle}
        />
      )}

      <AdminViewsLayout
        organizationId={managed?.convention.organizationId ?? null}
      >
        {managed === undefined ? (
          <Skeleton className="h-72" />
        ) : !context ? (
          <p className="text-sm text-muted-foreground">Convention not found.</p>
        ) : (
          <ManagedConventionProvider value={context}>
            <Outlet />
          </ManagedConventionProvider>
        )}
      </AdminViewsLayout>
    </div>
  )
}
