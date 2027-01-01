// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { getFunctionName } from 'convex/server'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { AccountNotifications, EventNotifications } from './notifications'
import type { Root } from 'react-dom/client'
import type { FunctionReference } from 'convex/server'
import type { NotificationOwner } from '@paper-pairings/core'

const mocks = vi.hoisted(() => ({ data: vi.fn(), write: vi.fn() }))
vi.mock('convex/react', () => ({
  useQuery: mocks.data,
  useMutation: (fn: FunctionReference<'mutation'>) => (args: object) =>
    mocks.write(getFunctionName(fn), args),
}))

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

test('account alerts save on click and leave the phone settings alone', async () => {
  mocks.data.mockReturnValue({ configured: true, settings })
  act(() => root.render(<AccountNotifications />))
  expect(states()).toEqual([true, true, false, false])
  await click(2)
  expect(mocks.write).toHaveBeenCalledExactlyOnceWith('push:save', {
    settings: { ...settings, inApp: { ...inApp, round: true } },
  })
})

test('an event can only mute what the account allows, keeping its push choices', async () => {
  const limits = {
    inApp: { tournament: false, pairing: true, round: true, reminder: true },
    push,
  }
  mocks.data.mockReturnValue({ configured: true, settings, limits })
  act(() => root.render(<EventNotifications ownerId={ownerId} />))
  expect(states()).toEqual([false, true, false, false])
  expect(switches().map((el) => el.disabled)).toEqual([
    false,
    false,
    true,
    true,
  ])
  await click(1)
  expect(mocks.write).toHaveBeenCalledExactlyOnceWith('push:override', {
    ownerId,
    channels: { push, inApp: { ...limits.inApp, pairing: false } },
  })
})
