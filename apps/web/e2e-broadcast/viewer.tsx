// Only Clerk and the Start server boundary are replaced. Convex validates
// the temporary JWT on both subscriptions and one-shot HTTP writes.
import { useSyncExternalStore } from 'react'
import type { PropsWithChildren } from 'react'

export type Identity = { subject: string; token: string; refresh?: number }
declare global {
  interface Window {
    rehearsalIdentity: Identity | null
  }
}
function listen(notify: () => void) {
  window.addEventListener('fixture-viewer', notify)
  return () => window.removeEventListener('fixture-viewer', notify)
}
function read() {
  return window.rehearsalIdentity
}
function getToken() {
  return Promise.resolve(read()?.token ?? null)
}
export function useAuth() {
  const identity = useSyncExternalStore(listen, read)
  return {
    isLoaded: true,
    // Force the real Convex auth provider to request a replacement token.
    orgId: identity?.refresh?.toString(),
    isSignedIn: !!identity,
    userId: identity?.subject,
    getToken,
    sessionClaims: { aud: 'convex' },
  }
}
export function useUser() {
  const identity = useSyncExternalStore(listen, read)
  return {
    user: identity && {
      id: identity.subject,
      firstName: identity.subject,
      primaryEmailAddress: {
        emailAddress: identity.subject + '@field.invalid',
      },
    },
  }
}
export const useClerk = () => ({})
export const ClerkProvider = ({ children }: PropsWithChildren) => children
export const TanStackRouterDevtools = () => null
export const SignIn = () => null
export const SignUp = () => null
export const auth = () => null
export const getCookie = () => null
export const createServerFn = () => ({
  handler: () => () => Promise.resolve({ userId: read()?.subject }),
})
export const createIsomorphicFn = () => ({
  server: () => ({ client: (fn: unknown) => fn }),
})
