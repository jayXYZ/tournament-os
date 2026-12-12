import { useEventPages } from '@paper-pairings/core'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { CreateConventionDialog } from './create-convention-dialog'
import { useOrganization } from './organization-context'
import { OrganizationEventsPlaceholder } from './organization-events-placeholder'
import { LoadMoreButton } from '@/components/shared/load-more-button'
import { ConventionTable } from '@/components/conventions/convention-table'
import { WorkspacePageHeader } from '@/components/shared/workspace-page-header'

export function ConventionAdminView() {
  const { organizations, selectedOrganization } = useOrganization()
  const { status, results, loadMore } = useEventPages(
    api.conventions.lifecycle.listForOrganization,
    selectedOrganization
      ? { organizationId: selectedOrganization.organization._id }
      : 'skip',
  )
  if (!selectedOrganization) {
    return (
      <OrganizationEventsPlaceholder
        title="Conventions"
        loading={organizations === undefined}
      />
    )
  }
  const items =
    status === 'LoadingFirstPage'
      ? undefined
      : results.map((convention) => ({
          key: convention._id,
          registeredCount: convention.registeredCount,
          convention,
        }))

  return (
    <section className="flex flex-col gap-4">
      <WorkspacePageHeader
        title="Conventions"
        actions={
          <CreateConventionDialog key={selectedOrganization.organization._id} />
        }
      />

      <ConventionTable variant="manage" items={items} />
      <LoadMoreButton
        status={status}
        onLoadMore={loadMore}
        label="Load more conventions"
        loadingLabel="Loading more conventions…"
      />
    </section>
  )
}
