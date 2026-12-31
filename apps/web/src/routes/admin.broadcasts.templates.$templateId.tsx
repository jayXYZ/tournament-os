import { createFileRoute } from '@tanstack/react-router'
import { AdminViewsLayout } from '@/components/organizer-workspace/admin-views-layout'
import { TemplateEditor } from '@/components/organizer-workspace/broadcast/looks/template-editor'

export const Route = createFileRoute('/admin/broadcasts/templates/$templateId')(
  {
    component: RouteComponent,
  },
)

function RouteComponent() {
  const { templateId } = Route.useParams()
  return (
    <AdminViewsLayout>
      <TemplateEditor templateId={templateId} />
    </AdminViewsLayout>
  )
}
