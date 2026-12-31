import { useAuth, useClerk } from '@clerk/tanstack-react-start'
import { isClerkAPIResponseError } from '@clerk/tanstack-react-start/errors'
import { useMemo } from 'react'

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
  const getToken = useMemo(() => {
    let verified = false
    const waitForToken: typeof getClerkToken = async (options) => {
      for (;;) {
        let token: string | null = null
        try {
          token = await getClerkToken(options)
        } catch (error) {
          if (isRefusal(error) || !verified || !options?.skipCache) throw error
        }
        // A sign-out or another account while Clerk answered: neither this
        // token nor the next one is for the account that asked.
        if (!clerk.isSignedIn || clerk.user?.id !== userId) return null
        verified ||= token !== null
        if (token || !verified || !options?.skipCache) return token
        await new Promise((resolve) => setTimeout(resolve, RETRY_MS))
      }
    }
    return waitForToken
    // Another account starts over.
  }, [clerk, getClerkToken, userId])
  return { ...auth, getToken }
}
