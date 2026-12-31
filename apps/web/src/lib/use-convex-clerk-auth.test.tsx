// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { ConvexClerkAuthProvider } from '@paper-pairings/core'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { useConvexClerkAuth } from './use-convex-clerk-auth'
import type { ComponentProps } from 'react'
import type { Root } from 'react-dom/client'

// Only Clerk and the server are stood in for. The page asks through the real
// provider, and `refresh` is what convex-react does before a token expires.
const clerk = vi.hoisted(() => ({
  user: null as { id: string } | null,
  getToken: vi.fn<() => Promise<string | null>>(),
}))
vi.mock('@clerk/tanstack-react-start', () => ({
  useClerk: () => clerk,
  useAuth: () => ({
    isLoaded: true,
    isSignedIn: clerk.user !== null,
    userId: clerk.user?.id ?? null,
    getToken: clerk.getToken,
  }),
}))
vi.mock('@clerk/tanstack-react-start/errors', () => ({
  isClerkAPIResponseError: (error: object) => 'status' in error,
}))

type Client = ComponentProps<typeof ConvexClerkAuthProvider>['client']
type Fetch = Parameters<Client['setAuth']>[0]
let fetchToken: Fetch
const client: Client = {
  setAuth: vi.fn((fetch: Fetch) => {
    fetchToken = fetch
  }),
  clearAuth: vi.fn(),
}

let root: Root
const render = () =>
  act(() =>
    root.render(
      <ConvexClerkAuthProvider client={client} useAuth={useConvexClerkAuth}>
        <p />
      </ConvexClerkAuthProvider>,
    ),
  )
// What a refresh has answered so far.
function refresh() {
  const result: { token?: string | null } = {}
  void fetchToken({ forceRefreshToken: true }).then((token) => {
    result.token = token ?? null
  })
  return result
}
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms)
const refused = (status: number) => Object.assign(new Error(), { status })

beforeEach(async () => {
  vi.useFakeTimers()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  clerk.user = { id: 'ada' }
  clerk.getToken.mockReset().mockResolvedValue('first')
  root = createRoot(document.createElement('div'))
  await render()
})
afterEach(async () => {
  await act(() => root.unmount())
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

test.each([
  ['answers null', () => Promise.resolve(null)],
  ['throws', () => Promise.reject(new Error('network'))],
  ['is down', () => Promise.reject(refused(503))],
])('a refresh waits while Clerk %s', async (_, answer) => {
  await fetchToken({ forceRefreshToken: false })
  clerk.getToken.mockImplementation(answer)
  const result = refresh()
  await wait(90_000)
  expect(result).toEqual({})
  clerk.getToken.mockResolvedValue('second')
  await wait(2000)
  expect(result).toEqual({ token: 'second' })
})

test('a session that was ended or signed out is not waited for', async () => {
  await fetchToken({ forceRefreshToken: false })
  clerk.getToken.mockRejectedValue(new Error('network'))
  const revoked = refresh()
  const signedOut = refresh()
  await wait(4000)
  expect(revoked).toEqual({})
  clerk.getToken.mockRejectedValueOnce(refused(401)).mockResolvedValue(null)
  clerk.user = null
  await wait(2000)
  expect(revoked).toEqual({ token: null })
  expect(signedOut).toEqual({ token: null })
})

test('a first load without a token settles, for each account', async () => {
  clerk.getToken.mockResolvedValue(null)
  const first = refresh()
  await wait(0)
  expect(first).toEqual({ token: null })

  clerk.getToken.mockResolvedValue('ada')
  await fetchToken({ forceRefreshToken: false })
  clerk.user = { id: 'bo' }
  await render()
  clerk.getToken.mockResolvedValue(null)
  const second = refresh()
  await wait(0)
  expect(second).toEqual({ token: null })
})
