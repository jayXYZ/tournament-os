import { useAuth, useClerk } from '@clerk/tanstack-react-start'
import { isClerkAPIResponseError } from '@clerk/tanstack-react-start/errors'
import { useEffect, useMemo, useRef, useState } from 'react'

const RETRY_MS = 2000

// Clerk answered that the session ended or was revoked. Any other failure (no
// connection, Clerk down or rate limiting) can pass.
const isRefusal = (error: unknown) =>
  isClerkAPIResponseError(error) && error.status < 500 && error.status !== 429

/**
 * Clerk's useAuth for ConvexClerkAuthProvider, except that a token refresh
 * waits out a lost connection.
 *
 * Clerk's tokens last a minute. Offline, its getToken answers null or throws,
 * and Convex takes a refresh without a token as a sign-out it never retries, so
 * every signed-in page would be replaced until a reload. While the refresh
 * waits, Convex keeps the page as it was, without updates once the old token
 * has expired. The server still checks the new one before it answers anything.
 *
 * Only an account that already had a token on this page waits: a first load
 * without one settles as unverified. A player's own write, which asks for a
 * cached token, fails at once.
 */
export function useConvexClerkAuth() {
  const auth = useAuth()
  const clerk = useClerk()
  const { getToken: getClerkToken, userId } = auth
  const switched = useAccountSwitch(userId)
  // Refreshes Clerk has not answered.
  const unanswered = useRef(0)
  const getToken = useMemo(() => {
    let verified = false
    const signedIn = () => clerk.isSignedIn && clerk.user?.id === userId
    const refresh: typeof getClerkToken = async (options) => {
      for (;;) {
        let token: string | null = null
        try {
          token = await getClerkToken(options)
        } catch (error) {
          if (isRefusal(error) || !verified) throw error
        }
        // A sign-out or another account while Clerk answered: neither this
        // token nor the next one is for the account that asked.
        if (!signedIn()) return null
        verified ||= token !== null
        if (token || !verified) return token
        await new Promise((resolve) => setTimeout(resolve, RETRY_MS))
      }
    }
    const waitForToken: typeof getClerkToken = async (options) => {
      if (switched) return new Promise<never>(() => {})
      if (options?.skipCache) {
        unanswered.current += 1
        try {
          return await refresh(options)
        } finally {
          unanswered.current -= 1
        }
      }
      // Convex starts over, as after signing out and back in. It may have
      // stopped its socket for the refresh it now ignores, and only another
      // forced refresh starts it, which it makes when there is no cached token.
      if (unanswered.current > 0) return null
      const token = await getClerkToken(options)
      if (!signedIn()) return null
      verified ||= token !== null
      return token
    }
    return waitForToken
  }, [clerk, getClerkToken, switched, userId])
  return { ...auth, getToken }
}

// Convex keeps writes made offline and sends them as whoever is signed in when
// it reconnects. Another account on the same page gets a fresh page, and no
// token until then, so nothing of the first account's is sent as theirs.
function useAccountSwitch(userId: string | null | undefined) {
  const [account, setAccount] = useState(userId)
  if (userId && !account) setAccount(userId)
  const switched = !!userId && !!account && account !== userId
  useEffect(() => {
    if (switched) window.location.reload()
  }, [switched])
  return switched
}
