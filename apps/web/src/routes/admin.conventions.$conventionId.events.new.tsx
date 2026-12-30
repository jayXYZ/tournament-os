import { createFileRoute } from '@tanstack/react-router'
import { CreateConventionEventView } from '@/components/organizer-workspace/create-tournament-view'

export const Route = createFileRoute(
  '/admin/conventions/$conventionId/events/new',
)({
  component: CreateConventionEventView,
})
