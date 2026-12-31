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
  isSignedIn: true,
  getToken: vi.fn<() => Promise<string | null>>(),
}))
vi.mock('@clerk/tanstack-react-start', () => ({
  useClerk: () => clerk,
  useAuth: () => ({
    isLoaded: true,
    isSignedIn: clerk.isSignedIn,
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

// A page that writes as the player, outside Convex's own refreshes.
let getToken: ReturnType<typeof useConvexClerkAuth>['getToken']
function Write() {
  getToken = useConvexClerkAuth().getToken
  return null
}

let root: Root
const render = () =>
  act(() =>
    root.render(
      <ConvexClerkAuthProvider client={client} useAuth={useConvexClerkAuth}>
        <Write />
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
  clerk.isSignedIn = true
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
  ['limits the rate', () => Promise.reject(refused(429))],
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

test('a session that was ended or revoked is not waited for', async () => {
  await fetchToken({ forceRefreshToken: false })
  clerk.getToken.mockRejectedValue(refused(401))
  const result = refresh()
  await wait(0)
  expect(result).toEqual({ token: null })
})

test.each([
  ['signs out', { user: null, isSignedIn: false }],
  ['has sign-in steps left', { isSignedIn: false }],
  ['switches', { user: { id: 'bo' } }],
])('no token is used once the account %s', async (_, change) => {
  await fetchToken({ forceRefreshToken: false })
  // One refresh Clerk is still answering, and one waiting to ask again.
  let answer = (_token: string) => {}
  clerk.getToken.mockReturnValueOnce(
    new Promise((resolve) => {
      answer = resolve
    }),
  )
  const answered = refresh()
  clerk.getToken.mockRejectedValue(new Error('network'))
  const waiting = refresh()
  await wait(0)
  Object.assign(clerk, change)
  answer('late')
  await wait(2000)
  expect(answered).toEqual({ token: null })
  expect(waiting).toEqual({ token: null })
  const asked = clerk.getToken.mock.calls.length
  await wait(10_000)
  expect(clerk.getToken).toHaveBeenCalledTimes(asked)
})

test("a player's own write does not wait", async () => {
  const playerToken = () => getToken({ skipCache: false })
  expect(await playerToken()).toBe('first')
  clerk.getToken.mockRejectedValue(new Error('network'))
  await expect(playerToken()).rejects.toThrow('network')
  clerk.getToken.mockResolvedValue(null)
  expect(await playerToken()).toBeNull()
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
