import { useQuery } from 'convex/react'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import type {
  Doc,
  Id,
} from '@paper-pairings/backend/convex/_generated/dataModel'
import { StatusDot } from '@/components/shared/status-dot'
import { useClientClock } from '@/hooks/use-client-clock'

// Sources and trackers report once a minute. Two missed reports mean something is wrong.
const CONNECTED_MS = 150_000

export function useConnections(broadcastId: Id<'broadcasts'>) {
  return useQuery(api.broadcasts.setup.connections, { broadcastId })
}

// Whether OBS has this output open, so a producer never has to walk over to
// the streaming computer to find out.
export function OutputStatus({
  connections,
  outputId,
}: {
  connections: ReturnType<typeof useConnections>
  outputId: Doc<'broadcastOutputs'>['_id']
}) {
  if (!connections) return null
  const seenAt = connections.find((row) => row.outputId === outputId)?.seenAt
  if (seenAt === undefined)
    return <StatusDot tone="muted">Not opened in OBS yet</StatusDot>
  return <Seen at={seenAt} />
}

// The device counting life at a table. Most shows have none, so its absence
// says nothing.
export function TrackerStatus({ seenAt }: { seenAt: number | undefined }) {
  return seenAt === undefined ? null : (
    <span className="inline-flex flex-wrap items-center gap-x-2 text-sm">
      Life tracker
      <Seen
        at={seenAt}
        note="Life counted there can still be added if it reconnects."
      />
    </span>
  )
}

function Seen({ at: seenAt, note }: { at: number; note?: string }) {
  const now = useClientClock({ resolutionMs: 15_000 })
  if (now - seenAt < CONNECTED_MS)
    return <StatusDot tone="live">Connected</StatusDot>
  return (
    <>
      <StatusDot tone="warning">
        {`Last seen ${new Date(seenAt).toLocaleString(undefined, {
          dateStyle: 'medium',
          timeStyle: 'short',
        })}`}
      </StatusDot>
      {note && <span className="text-xs text-muted-foreground">{note}</span>}
    </>
  )
}
