import { useConvexConnectionState } from 'convex/react'

const OFFLINE = { isWebSocketConnected: false, connectionCount: 0 }

// Convex's hook opens the socket as it renders. On the server that would be one
// more socket per page, and nothing closes it.
export const useConnectionState: () => typeof OFFLINE =
  typeof window === 'undefined' ? () => OFFLINE : useConvexConnectionState
