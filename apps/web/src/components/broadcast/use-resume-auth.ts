import { useLayoutEffect, useRef } from 'react'
import { useConvex } from 'convex/react'
import { useRestartConvexAuth } from '@paper-pairings/core'

// A failed token refresh can leave Convex signed out even though the
// provider still has this user. Try once on recovery, never in a retry loop.
export function useResumeAuth(
  verified: boolean,
  unverified: boolean,
  enabled = true,
) {
  const restart = useRestartConvexAuth()
  const client = useConvex()
  const recover = useRef(false)
  useLayoutEffect(() => {
    if (!enabled) {
      recover.current = false
      return
    }
    if (verified) recover.current = true
    if (!verified) {
      const retry = () => {
        if (!recover.current) return
        recover.current = false
        restart()
      }
      // Calling connectionState during server rendering opens a socket.
      // Watch only while a previously verified account needs recovery.
      if (!recover.current) return
      const check = () => {
        if (
          unverified &&
          navigator.onLine &&
          client.connectionState().isWebSocketConnected
        )
          retry()
      }
      const unsubscribe = client.subscribeToConnectionState(check)
      window.addEventListener('online', retry)
      check()
      return () => {
        unsubscribe()
        window.removeEventListener('online', retry)
      }
    }
  }, [verified, unverified, client, restart, enabled])
}
