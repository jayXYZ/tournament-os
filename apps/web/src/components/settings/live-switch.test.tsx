// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import { toast } from 'sonner'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { LiveSwitch } from './live-switch'
import type { Root } from 'react-dom/client'
import type * as Core from '@paper-pairings/core'

const live = vi.hoisted(() => vi.fn())
vi.mock('@paper-pairings/core', async (original) => ({
  ...(await original<typeof Core>()),
  useLivePlayerWrite: () => live,
}))
vi.mock('@/lib/use-app-auth', () => ({
  useAppAuth: () => ({ userId: 'jane' }),
}))
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))

const settle = () =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)))
const switches = () => [
  ...document.querySelectorAll<HTMLButtonElement>('[role=switch]'),
]

let root: Root
let leave: () => Promise<void>
beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('scrollTo', vi.fn())
  vi.mocked(toast.error).mockReset()
  const rootRoute = createRootRoute({ component: Outlet })
  const router = createRouter({
    history: createMemoryHistory({ initialEntries: ['/settings'] }),
    routeTree: rootRoute.addChildren([
      createRoute({
        getParentRoute: () => rootRoute,
        path: '/settings',
        component: () =>
          ['First', 'Second'].map((label) => (
            <LiveSwitch
              key={label}
              label={label}
              description=""
              on
              failure={`${label} failed.`}
              save={(write) => write(api.users.updateMyProfileSettings, {})}
            />
          )),
      }),
      createRoute({
        getParentRoute: () => rootRoute,
        path: '/away',
        component: () => <p>Away</p>,
      }),
    ]),
  })
  leave = () => {
    act(() => router.history.push('/away'))
    return settle()
  }
  root = createRoot(document.body.appendChild(document.createElement('div')))
  act(() => root.render(<RouterProvider router={router as never} />))
  await settle()
})
afterEach(() => {
  act(() => root.unmount())
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

// Flips a switch and returns how its save ends.
function flip(index: number) {
  let end: (error?: Error) => void = () => {}
  live.mockReturnValueOnce(
    new Promise<void>((resolve, reject) => {
      end = (error) => (error ? reject(error) : resolve())
    }),
  )
  act(() => switches()[index].click())
  return (error?: Error) => {
    end(error)
    return settle()
  }
}
const left = () => document.body.textContent === 'Away'

test('leaving waits for a save, and a failed save stays to say so', async () => {
  const fail = flip(0)
  await leave()
  expect(switches()[0].getAttribute('aria-busy')).toBe('true')
  await fail(new Error('offline'))
  expect(switches()[0].getAttribute('aria-checked')).toBe('true')
  expect(toast.error).toHaveBeenCalledExactlyOnceWith(
    'First failed. Check your connection and try again.',
  )

  // That failure has been shown, so it does not hold up the next attempt.
  const save = flip(0)
  await leave()
  expect(left()).toBe(false)
  await save()
  expect(left()).toBe(true)
})

test.each([
  [0, 1],
  [1, 0],
])(
  'a save that fails while leaving waits for another still stays (%i, %i)',
  async (slow, failing) => {
    const save = flip(slow)
    const fail = flip(failing)
    await leave()
    await fail(new Error('offline'))
    await save()
    expect(left()).toBe(false)
    expect(toast.error).toHaveBeenCalledOnce()
  },
)

test.each([
  [0, 1],
  [1, 0],
])(
  'a save started while leaving waits is waited for too (%i, %i)',
  async (first, second) => {
    const save = flip(first)
    await leave()
    const late = flip(second)
    await save()
    expect(left()).toBe(false)
    await late()
    expect(left()).toBe(true)
  },
)
