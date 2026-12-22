import { createFileRoute } from '@tanstack/react-router'
import { BroadcastPhone } from '@/components/broadcast/controller/phone'

export const Route = createFileRoute('/broadcast/controller/$link')({
  component: ControllerRoute,
})
function ControllerRoute() {
  const { link } = Route.useParams()
  return <BroadcastPhone key={link} link={link} />
}
