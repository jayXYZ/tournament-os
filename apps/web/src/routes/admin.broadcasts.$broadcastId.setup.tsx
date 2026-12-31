import { createFileRoute } from '@tanstack/react-router'
import { BroadcastSetup } from '@/components/organizer-workspace/broadcast/broadcast-setup'

export const Route = createFileRoute('/admin/broadcasts/$broadcastId/setup')({
  component: BroadcastSetup,
})
