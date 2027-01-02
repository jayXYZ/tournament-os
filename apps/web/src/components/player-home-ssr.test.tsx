// @vitest-environment jsdom
import { act, useSyncExternalStore } from 'react'
import { hydrateRoot } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { expect, test, vi } from 'vitest'
import { PlayerHome } from './player-home'
import type { ComponentProps, ReactNode } from 'react'

const mocks = vi.hoisted(() => ({ pages: vi.fn() }))
vi.mock('convex/react', () => ({
  usePaginatedQuery: mocks.pages,
  useConvexAuth: () => ({ isLoading: true, isAuthenticated: false }),
}))
vi.mock('@/lib/use-app-auth', () => ({ useAppAuth: () => ({ user: null }) }))
vi.mock('@/components/shared/site-shell', () => ({
  SiteShell: ({ children }: { children: ReactNode }) => children,
}))
vi.mock('@tanstack/react-router', () => ({
  useHydrated: () =>
    useSyncExternalStore(
      () => () => {},
      () => true,
      () => false,
    ),
  Link: ({ children }: { children?: ReactNode }) => <a>{children}</a>,
  useNavigate: () => vi.fn(),
}))

test('the server lists events in their own time, and the browser adds the viewer’s without a mismatch', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers({ now: Date.parse('2027-03-06T12:00:30Z') })
  const now = Date.parse('2027-03-06T12:00:00Z')
  const tournament = {
    _id: 'cup',
    name: 'Cup',
    publicCode: 'CUPCUP',
    format: 'modern',
    lifecycle: 'upcoming',
    registration: 'open',
    startDate: now + 86_400_000,
    timeZone: 'Pacific/Kiritimati',
    playerCapacity: 8,
    registeredCount: 1,
  }
  const empty = { page: [], isDone: true, continueCursor: '' }
  const prefetched = {
    now,
    tournaments: { ...empty, page: [tournament] },
    onDemand: empty,
    conventions: empty,
  } as unknown as ComponentProps<typeof PlayerHome>['prefetched']
  const page = (
    <PlayerHome
      scheduleSearch={{}}
      onScheduleSearchChange={vi.fn()}
      prefetched={prefetched}
    />
  )
  const loading = { status: 'LoadingFirstPage', results: [], loadMore: vi.fn() }
  mocks.pages.mockReturnValue(loading)
  const container = document.createElement('div')
  container.innerHTML = renderToString(page)
  expect(container.textContent).toContain('Cup')
  expect(container.textContent).toContain('GMT+14')
  expect(container.textContent).not.toMatch(/your time/i)

  // The browser gets there a few minutes later.
  vi.setSystemTime(now + 300_000)
  const mismatch = vi.fn()
  let root!: ReturnType<typeof hydrateRoot>
  act(() => {
    root = hydrateRoot(container, page, { onRecoverableError: mismatch })
  })
  expect(mismatch).not.toHaveBeenCalled()
  expect(container.textContent).toMatch(/your time/i)

  // The live answer replaces the server's, even with nothing in it.
  mocks.pages.mockReturnValue({ ...loading, status: 'Exhausted' })
  act(() => root.render(<PlayerHome {...page.props} />))
  expect(container.textContent).not.toContain('Cup')
  // While a later filter loads, the server's rows don't come back.
  mocks.pages.mockReturnValue(loading)
  act(() =>
    root.render(<PlayerHome {...page.props} scheduleSearch={{ q: 'Cup' }} />),
  )
  expect(container.textContent).not.toContain('GMT+14')
  act(() => root.render(<PlayerHome {...page.props} />))
  expect(container.textContent).not.toContain('GMT+14')
  act(() => root.unmount())
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
