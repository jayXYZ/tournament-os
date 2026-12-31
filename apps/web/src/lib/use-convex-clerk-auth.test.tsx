// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { ConvexClerkAuthProvider } from '@paper-pairings/core'
import { ConvexReactClient } from 'convex/react'
import { makeFunctionReference } from 'convex/server'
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
const render = (convex = client) =>
  act(() =>
    root.render(
      <ConvexClerkAuthProvider client={convex} useAuth={useConvexClerkAuth}>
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

test('a first load without a token settles', async () => {
  clerk.getToken.mockResolvedValue(null)
  const first = refresh()
  await wait(0)
  expect(first).toEqual({ token: null })
})

// Convex's side of the socket: it verifies every token it is sent.
class Server {
  static open: Server | undefined
  static verified: Array<string> = []
  static writes: Array<string> = []
  onopen?: () => void
  onclose?: (event: object) => void
  onmessage?: (event: { data: string }) => void
  readyState = 1
  constructor() {
    Server.open = this
    setTimeout(() => this.onopen?.())
  }
  close() {
    if (Server.open === this) Server.open = undefined
    setTimeout(() => this.onclose?.({ code: 1000, reason: '' }))
  }
  reply(message: object) {
    setTimeout(() => this.onmessage?.({ data: JSON.stringify(message) }))
  }
  send(data: string) {
    const { type, baseVersion, udfPath, value } = JSON.parse(data)
    if (type === 'Mutation') Server.writes.push(udfPath)
    if (type !== 'Authenticate' || !value) return
    Server.verified.push(JSON.parse(atob(value.split('.')[1])).sub)
    const version = (identity: number) => ({
      querySet: 0,
      identity,
      ts: 'AAAAAAAAAAA=',
    })
    this.reply({
      type: 'Transition',
      startVersion: version(baseVersion),
      endVersion: version(baseVersion + 1),
      modifications: [],
    })
  }
}
let issued = 0
const jwt = (sub: string) =>
  ['', btoa(JSON.stringify({ sub, iat: ++issued, exp: issued + 60 })), ''].join(
    '.',
  )

// Ada's token expires while Clerk is down, so Convex stops its socket. A write
// made meanwhile waits for it.
async function expire() {
  Server.verified = []
  Server.writes = []
  clerk.getToken.mockImplementation(() => Promise.resolve(jwt('ada')))
  const convex = new ConvexReactClient('https://local.convex.cloud', {
    webSocketConstructor: Server as unknown as typeof WebSocket,
    logger: false,
  })
  await render(convex)
  await act(() => wait(1000))
  expect(Server.verified.at(-1)).toBe('ada')
  clerk.getToken.mockResolvedValue(null)
  Server.open!.reply({
    type: 'AuthError',
    error: 'expired',
    baseVersion: Server.verified.length - 1,
    authUpdateAttempted: false,
  })
  await act(() => wait(1000))
  expect(Server.open).toBeUndefined()
  void convex.mutation(makeFunctionReference<'mutation'>('users:save'), {})
  Server.verified = []
  return convex
}

test('an account that signs back in during a waiting refresh is connected', async () => {
  const reload = vi.fn()
  vi.stubGlobal('location', { reload })
  const convex = await expire()
  Object.assign(clerk, { user: null, isSignedIn: false })
  await render(convex)
  Object.assign(clerk, { user: { id: 'ada' }, isSignedIn: true })
  clerk.getToken.mockImplementation(() => Promise.resolve(jwt('ada')))
  await render(convex)
  await act(() => wait(5000))
  expect(Server.verified.at(-1)).toBe('ada')
  expect(Server.writes).toEqual(['users:save'])
  expect(reload).not.toHaveBeenCalled()
})

test.each([
  ['directly', false],
  ['after a sign-out', true],
])(
  'another account that takes over %s gets a fresh page and none of the waiting writes',
  async (_, signOut) => {
    const reload = vi.fn()
    vi.stubGlobal('location', { reload })
    const convex = await expire()
    expect(reload).not.toHaveBeenCalled()
    if (signOut) {
      Object.assign(clerk, { user: null, isSignedIn: false })
      await render(convex)
    }
    Object.assign(clerk, { user: { id: 'bo' }, isSignedIn: true })
    clerk.getToken.mockImplementation(() => Promise.resolve(jwt('bo')))
    await render(convex)
    expect(reload).toHaveBeenCalled()
    await act(() => wait(5000))
    expect(Server.verified).toEqual([])
    expect(Server.writes).toEqual([])
  },
)
