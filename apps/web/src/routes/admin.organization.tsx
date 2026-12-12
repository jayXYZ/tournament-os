import { useEffect } from 'react'
import { Link, createFileRoute } from '@tanstack/react-router'
import { canManageOrganizationPayments } from '@paper-pairings/shared/organizer-utils'
import { useOrganization } from '@/components/organizer-workspace/organization-context'
import { Spinner } from '@/components/ui/spinner'
import { AdminViewsLayout } from '@/components/organizer-workspace/admin-views-layout'
import { OrganizationProfileView } from '@/components/organizer-workspace/organization-profile-view'

export const Route = createFileRoute('/admin/organization')({
  validateSearch: (
    search: Record<string, unknown>,
  ): { paymentsFor?: string } => ({
    paymentsFor:
      typeof search.paymentsFor === 'string' ? search.paymentsFor : undefined,
  }),
  component: RouteComponent,
})

function RouteComponent() {
  const { paymentsFor } = Route.useSearch()
  const navigate = Route.useNavigate()
  const { organizations, selectOrganization, selectedOrganizationId } =
    useOrganization()
  const target = organizations?.find(
    (row) => row.organization._id === paymentsFor,
  )
  const authorizedId =
    target && canManageOrganizationPayments(target.membership.role)
      ? target.organization._id
      : null

  // Opening an event link in another tab must never show the last workspace's
  // payment controls. Consume the hint once so the switcher still works.
  useEffect(() => {
    if (!authorizedId) return
    if (selectedOrganizationId !== authorizedId)
      selectOrganization(authorizedId)
    else void navigate({ search: {}, replace: true })
  }, [authorizedId, navigate, selectOrganization, selectedOrganizationId])

  return (
    <AdminViewsLayout>
      {paymentsFor === undefined ? (
        <OrganizationProfileView />
      ) : organizations === undefined || authorizedId ? (
        <Spinner />
      ) : (
        <p>
          Payment settings are unavailable for this organization.{' '}
          <Link to="/admin/organization" search={{}} className="underline">
            Back to organization
          </Link>
        </p>
      )}
    </AdminViewsLayout>
  )
}
