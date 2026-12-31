import { createFileRoute } from '@tanstack/react-router'
import { BroadcastDesk } from '@/components/organizer-workspace/broadcast/broadcast-desk'

export const Route = createFileRoute('/admin/broadcasts/$broadcastId/')({
  component: BroadcastDesk,
})
