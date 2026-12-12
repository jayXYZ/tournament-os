import { TableLoadingSkeleton } from '@/components/shared/table-loading-skeleton'
import { WorkspacePageHeader } from '@/components/shared/workspace-page-header'

export function OrganizationEventsPlaceholder({
  title,
  loading,
}: {
  title: string
  loading: boolean
}) {
  return (
    <section className="flex flex-col gap-4">
      <WorkspacePageHeader title={title} />
      {loading ? (
        <TableLoadingSkeleton rows={3} />
      ) : (
        <p className="text-sm text-muted-foreground">
          Create or select an organization in the sidebar to manage events.
        </p>
      )}
    </section>
  )
}
