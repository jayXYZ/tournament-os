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
import { expect, test, vi } from 'vitest'
import { LiveSwitch } from './live-switch'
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

test('leaving waits for a save, and a failed save stays to say so', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('scrollTo', vi.fn())
  const rootRoute = createRootRoute({ component: Outlet })
  const router = createRouter({
    history: createMemoryHistory({ initialEntries: ['/settings'] }),
    routeTree: rootRoute.addChildren([
      createRoute({
        getParentRoute: () => rootRoute,
        path: '/settings',
        component: () => (
          <LiveSwitch
            label="Public profile"
            description="Who sees it."
            on
            failure="Could not update."
            save={(write) => write(api.users.updateMyProfileSettings, {})}
          />
        ),
      }),
      createRoute({
        getParentRoute: () => rootRoute,
        path: '/away',
        component: () => <p>Away</p>,
      }),
    ]),
  })
  const root = createRoot(
    document.body.appendChild(document.createElement('div')),
  )
  const settle = () =>
    act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)))
  act(() => root.render(<RouterProvider router={router as never} />))
  await settle()
  const control = () =>
    document.querySelector<HTMLButtonElement>('[role=switch]')
  const switchAndLeave = async () => {
    let resolve = () => {}
    let reject = (_: Error) => {}
    live.mockReturnValueOnce(
      new Promise<void>((...settlers) => ([resolve, reject] = settlers)),
    )
    act(() => control()!.click())
    act(() => router.history.push('/away'))
    await settle()
    expect(control()?.getAttribute('aria-busy')).toBe('true')
    return { resolve, reject }
  }

  const failed = await switchAndLeave()
  failed.reject(new Error('offline'))
  await settle()
  expect(control()?.getAttribute('aria-checked')).toBe('true')
  expect(toast.error).toHaveBeenCalledWith(
    'Could not update. Check your connection and try again.',
  )

  const saved = await switchAndLeave()
  saved.resolve()
  await settle()
  expect(document.body.textContent).toBe('Away')
  act(() => root.unmount())
  vi.unstubAllGlobals()
})
