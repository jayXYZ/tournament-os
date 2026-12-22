// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { broadcast } from './contracts'
import { useResumeAuth } from './use-resume-auth'
import { useCommand, useSignal } from './use-signal'
import type { Command, Signal } from './use-signal'
import type { Target } from './contracts'
import type { Root } from 'react-dom/client'
import { clientBreadcrumb } from '@/lib/client-breadcrumb'

const state = vi.hoisted(() => ({
  socket: { isWebSocketConnected: true, connectionCount: 1 },
  viewer: 'owner',
  verified: true,
  overdue: false,
  restart: vi.fn(),
  read: vi.fn(),
  write: vi.fn(),
}))
const listeners = new Set<() => void>()
const client = {
  connectionState: () => state.socket,
  subscribeToConnectionState: (listener: () => void) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
}
vi.mock('convex/react', () => ({
  useConvex: () => client,
  useQuery_experimental: ({ args }: { args: unknown }) => {
    state.read(args)
    return args === 'skip'
      ? { status: 'pending' }
      : { status: 'success', data: state.viewer }
  },
}))
vi.mock('@paper-pairings/core', () => ({
  useRestartConvexAuth: () => state.restart,
  useLivePlayerWrite: () => state.write,
  mutationErrorMessage: () => 'Review again',
}))

let signal: Signal
let take: Command
let clear: Command
let root: Root
const target = { sourceId: 'source', tournamentId: 'event' } as Target
const request = { ...target, draftRevision: 3, programRevision: 4 }
function Probe() {
  useResumeAuth(state.verified, state.overdue)
  signal = useSignal('owner', state.verified)
  take = useCommand(signal)
  clear = useCommand(signal, 'safety')
  return null
}
function render() {
  act(() => root.render(<Probe />))
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers()
  state.viewer = 'owner'
  state.verified = true
  state.socket = { isWebSocketConnected: true, connectionCount: 1 }
  state.overdue = false
  state.restart.mockClear()
  state.read.mockClear()
  state.write.mockReset()
  root = createRoot(document.createElement('div'))
  render()
})
afterEach(() => {
  act(() => root.unmount())
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

test('requires a fresh viewer on wake, socket change and authentication restart', () => {
  const first = signal
  expect(first.active()).toBe(true)
  state.socket.isWebSocketConnected = false
  expect(first.active()).toBe(false)
  render()
  expect(signal.ready).toBe(false)
  state.socket = { isWebSocketConnected: true, connectionCount: 2 }
  state.viewer = 'other'
  render()
  expect(signal.nonce).not.toBe(first.nonce)
  expect(signal.ready).toBe(false)
  expect(first.active()).toBe(false)
  state.viewer = 'owner'
  render()
  const second = signal
  expect(second.active()).toBe(true)
  state.verified = false
  render()
  state.verified = true
  render()
  expect(second.active()).toBe(false)
  const third = signal
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
  expect(third.active()).toBe(false)
  expect(signal.nonce).not.toBe(third.nonce)
  const awake = signal
  vi.setSystemTime(Date.now() + 9000)
  expect(awake.active()).toBe(false)
  act(() => {
    vi.advanceTimersByTime(1000)
  })
  expect(signal.nonce).not.toBe(awake.nonce)
  expect(signal.active()).toBe(true)
})

test('Clear has an independent HTTP slot and old preflight handlers cannot send or claim success after wake', async () => {
  let finish!: () => void
  const success = vi.fn()
  state.write.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve
      }),
  )
  let pending!: Promise<void>
  act(() => {
    pending = take.run(broadcast.take, request, success)
  })
  expect(take.busy).toBe(true)
  await act(async () => {
    await take.run(broadcast.take, request)
    await clear.run(broadcast.clear, target)
  })
  expect(state.write).toHaveBeenCalledTimes(2)
  expect(state.write.mock.calls[1][1]).toEqual(target)
  const guard = state.write.mock.calls[0][2]
  expect(guard()).toBe(true)
  act(() => {
    window.dispatchEvent(new Event('pageshow'))
  })
  expect(guard()).toBe(false)
  await act(async () => {
    finish()
    await pending
  })
  expect(success).not.toHaveBeenCalled()
})

test('navigation and DOM breadcrumbs omit credentials, staff links and private controls', () => {
  const privateControl = document.createElement('button')
  privateControl.dataset.sentryBlock = ''
  expect(
    clientBreadcrumb({ category: 'ui.click' }, { event: privateControl }),
  ).toBeNull()
  for (const path of [
    '/staff/example',
    '/broadcast/controller/example',
    '/build/obs/index.html#example',
  ]) {
    for (const data of [
      { from: path, to: '/admin' },
      { from: '/admin', to: 'https://test.invalid' + path },
    ]) {
      expect(clientBreadcrumb({ category: 'navigation', data })).toBeNull()
    }
  }
  const dashboard = {
    category: 'navigation',
    data: { from: '/admin/staff', to: '/admin/tournaments/demo/broadcast' },
  }
  expect(clientBreadcrumb(dashboard)).toBe(dashboard)
})

test('Clear survives a visibility change but loses authority when the connection breaks', async () => {
  await act(async () => {
    await clear.run(broadcast.clear, target)
  })
  const guard = state.write.mock.calls[0][2]
  expect(guard()).toBe(true)
  act(() => document.dispatchEvent(new Event('visibilitychange')))
  expect(guard()).toBe(true)
  act(() => window.dispatchEvent(new Event('offline')))
  expect(guard()).toBe(false)
  act(() => window.dispatchEvent(new Event('online')))
  expect(guard()).toBe(false)
})

test('a same-socket account change fences old requests and a stale Clear is reported', async () => {
  const first = signal
  state.viewer = 'other'
  render()
  expect(first.active()).toBe(false)
  expect(first.sameConnection()).toBe(false)
  state.viewer = 'owner'
  render()
  expect(signal.nonce).not.toBe(first.nonce)
  const before = signal.nonce
  vi.setSystemTime(Date.now() + 6_000)
  await act(async () => {
    await clear.run(broadcast.clear, target)
  })
  expect(signal.nonce).not.toBe(before)
  expect(clear.error).toContain('connection changed')
  expect(state.write).not.toHaveBeenCalled()
})

test('reserves the recovery attempt until the token check expires and the socket is up', () => {
  state.verified = false
  render()
  act(() => window.dispatchEvent(new Event('online')))
  expect(state.restart).not.toHaveBeenCalled()
  state.overdue = true
  state.socket.isWebSocketConnected = false
  render()
  act(() => window.dispatchEvent(new Event('online')))
  expect(state.restart).not.toHaveBeenCalled()
  state.socket.isWebSocketConnected = true
  act(() => {
    for (const notify of listeners) notify()
    window.dispatchEvent(new Event('online'))
  })
  expect(state.restart).toHaveBeenCalledTimes(1)
})
