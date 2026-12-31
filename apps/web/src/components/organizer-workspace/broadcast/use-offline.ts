import { useConvexConnectionState } from 'convex/react'

import { useClientClock } from '@/hooks/use-client-clock'

// Longer than any action the desk calls may take. The card printings lookup
// gives up after three seconds (PRINTINGS_TIMEOUT_MS in model/scryfall.ts).
const UNANSWERED_MS = 5000

// Convex keeps a press made offline and sends it on reconnect, on top of
// whatever someone else did meanwhile. A dead socket can take a minute to
// notice, so a press that has gone unanswered counts too.
export function useOffline() {
  const { isWebSocketConnected, timeOfOldestInflightRequest: waitingSince } =
    useConvexConnectionState()
  const now = useClientClock({ resolutionMs: 1000, enabled: !!waitingSince })
  return (
    !isWebSocketConnected ||
    (!!waitingSince && now - waitingSince.getTime() > UNANSWERED_MS)
  )
}
