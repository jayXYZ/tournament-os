// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { getFunctionName } from 'convex/server'
import { ConvexError } from 'convex/values'
import { toast } from 'sonner'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { AccountNotifications, EventNotifications } from './notifications'
import type { Root } from 'react-dom/client'
import type { FunctionReference } from 'convex/server'
import type * as Core from '@paper-pairings/core'
import type { NotificationOwner } from '@paper-pairings/core'

const mocks = vi.hoisted(() => ({ data: vi.fn(), write: vi.fn() }))
vi.mock('convex/react', () => ({ useQuery: mocks.data }))
vi.mock('@paper-pairings/core', async (original) => ({
  ...(await original<typeof Core>()),
  useLivePlayerWrite: () => (fn: FunctionReference<'mutation'>, args: object) =>
    mocks.write(getFunctionName(fn), args),
}))
vi.mock('@tanstack/react-router', () => ({ useBlocker: vi.fn() }))
vi.mock('@/lib/use-app-auth', () => ({
  useAppAuth: () => ({ userId: 'jane' }),
}))
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))

const inApp = { tournament: true, pairing: true, round: false, reminder: false }
const push = { tournament: true, pairing: false, round: true, reminder: false }
const settings = {
  enabled: true,
  detailed: true,
  zone: 'Europe/Paris',
  quiet: { from: '22:00', to: '08:00' },
  inApp,
  push,
}
const ownerId = 'event' as NotificationOwner

let root: Root
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  mocks.write.mockReset().mockResolvedValue(null)
  root = createRoot(document.body.appendChild(document.createElement('div')))
})
afterEach(() => {
  act(() => root.unmount())
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

const switches = () => [
  ...document.querySelectorAll<HTMLButtonElement>('[role=switch]'),
]
const states = () => switches().map((el) => el.dataset.state === 'checked')
const click = (index: number) =>
  act(() => {
    switches()[index].click()
    return Promise.resolve()
  })

const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'

test('each account alert saves alone on click and keeps its focus', async () => {
  mocks.data.mockReturnValue({ configured: true, settings })
  const saves: Array<() => void> = []
  mocks.write.mockImplementation(
    () => new Promise<void>((resolve) => saves.push(resolve)),
  )
  act(() => root.render(<AccountNotifications />))
  expect(states()).toEqual([true, true, false, false])
  expect(document.body.textContent).toContain('from 22:00 to 08:00')
  switches()[2].focus()
  await click(2)
  // A second click waits for the first. Another switch does not.
  await click(2)
  await click(0)
  expect(mocks.write.mock.calls).toEqual([
    ['push:setAlert', { alert: 'round', on: true, zone }],
    ['push:setAlert', { alert: 'tournament', on: false, zone }],
  ])
  expect(states()).toEqual([false, true, true, false])
  expect(document.activeElement).toBe(switches()[2])
  expect(switches().some((el) => el.disabled)).toBe(false)
  await act(() => {
    for (const done of saves) done()
    return Promise.resolve()
  })
  // The stored values show again once a save settles.
  expect(states()).toEqual([true, true, false, false])
})

test('a failed save puts the switch back and says why', async () => {
  mocks.data.mockReturnValue({ configured: false, settings })
  act(() => root.render(<AccountNotifications />))
  mocks.write.mockRejectedValueOnce(new Error('Event disconnected.'))
  await click(1)
  expect(toast.error).toHaveBeenLastCalledWith(
    'Could not update notifications. Check your connection and try again.',
  )
  mocks.write.mockRejectedValueOnce(new ConvexError('Your session changed.'))
  await click(1)
  expect(toast.error).toHaveBeenLastCalledWith('Your session changed.')
  expect(states()).toEqual([true, true, false, false])
})

test('an event can only mute what the account allows', async () => {
  mocks.data.mockReturnValue({ configured: true, settings })
  act(() => root.render(<EventNotifications ownerId={ownerId} />))
  expect(states()).toEqual([true, true, false, false])
  expect(switches().map((el) => el.disabled)).toEqual([
    false,
    false,
    true,
    true,
  ])
  await click(1)
  expect(mocks.write).toHaveBeenCalledExactlyOnceWith('push:setAlert', {
    ownerId,
    alert: 'pairing',
    on: false,
    zone,
  })
  const limits = { inApp: { ...inApp, tournament: false }, push }
  mocks.data.mockReturnValue({ configured: true, settings, limits })
  act(() => root.render(<EventNotifications ownerId={ownerId} />))
  expect(states()).toEqual([false, true, false, false])
})
