import { createFileRoute } from '@tanstack/react-router'
import { EventStaffBoard } from '@/components/event-staff-board'

export const Route = createFileRoute('/staff/$link')({
  component: StaffRoute,
})
function StaffRoute() {
  const { link } = Route.useParams()
  return <EventStaffBoard key={link} link={link} />
}
