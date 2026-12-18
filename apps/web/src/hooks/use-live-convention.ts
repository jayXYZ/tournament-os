import {
  useConvexConnectionState,
  useQuery_experimental as useObservation,
} from 'convex/react'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import type {
  PlayerTournamentEvent,
  ViewerAuthGate,
} from '@paper-pairings/core'
import { useAppAuth } from '@/lib/use-app-auth'

// Convex can retain the last event across a gap. Wait for an observation
// on the current socket and compare it with Clerk before displaying the
// parent link or personal warning. The event read still authorizes both.
export function useLiveConvention(
  summary: PlayerTournamentEvent['convention'],
  viewer: ViewerAuthGate,
) {
  const { userId } = useAppAuth()
  const { isWebSocketConnected, connectionCount } = useConvexConnectionState()
  const expected =
    viewer === 'signedOut' ? null : viewer === 'ready' ? userId : undefined
  const result = useObservation({
    query: api.users.viewerSubject,
    args:
      summary && isWebSocketConnected && expected !== undefined
        ? { observation: connectionCount }
        : 'skip',
  })
  if (
    !isWebSocketConnected ||
    result.status !== 'success' ||
    result.data !== expected
  )
    return null
  if (
    result.data === null &&
    (summary?.scheduleWarning || summary?.myBadgeCompsThisEvent)
  )
    return null
  return summary
}
