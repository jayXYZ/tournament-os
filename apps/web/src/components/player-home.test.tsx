// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { getFunctionName } from 'convex/server'
import { PlayerHome } from './player-home'
import type { FunctionReference } from 'convex/server'
import type { ReactNode } from 'react'

const mocks = vi.hoisted(() => ({
  clock: vi.fn(),
  pages: vi.fn(),
  mine: vi.fn(),
  user: null as { email: string } | null,
}))
vi.mock('@/hooks/use-client-clock', () => ({ useClientClock: mocks.clock }))
vi.mock('@/lib/use-app-auth', () => ({
  useAppAuth: () => ({ user: mocks.user }),
}))
vi.mock('@/components/shared/site-shell', () => ({
  SiteShell: ({ children }: { children: ReactNode }) => children,
}))
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children?: ReactNode }) => <a>{children}</a>,
  useNavigate: () => vi.fn(),
}))
vi.mock('@paper-pairings/core', () => ({
  useMyTournaments: mocks.mine,
  useEventPages: mocks.pages,
}))

test('public paging keeps its place through the day and moves on at midnight', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const container = document.createElement('div')
  const root = createRoot(container)
  const loadMore = vi.fn()
  mocks.pages.mockReturnValue({ status: 'CanLoadMore', results: [], loadMore })
  mocks.mine.mockReturnValue({ results: [] })
  function render(now: Date, format?: string) {
    mocks.clock.mockReturnValue(now.getTime())
    act(() =>
      root.render(
        <PlayerHome
          scheduleSearch={{ format }}
          onScheduleSearchChange={vi.fn()}
        />,
      ),
    )
    return mocks.pages.mock.calls.slice(-3).map(([, args]) => args)
  }
  const midnight = new Date(2027, 2, 6).getTime()
  try {
    const first = render(new Date(2027, 2, 6, 9))
    expect(first).toHaveLength(3)
    for (const args of first) expect(args).toMatchObject({ today: midnight })
    const more = [...container.querySelectorAll('button')].find(
      (node) => node.textContent === 'Load more events',
    )
    act(() => more?.click())
    expect(loadMore).toHaveBeenCalledTimes(3)
    expect(render(new Date(2027, 2, 6, 23, 59))).toEqual(first)
    expect(render(new Date(2027, 2, 7))[0]).toMatchObject({
      today: new Date(2027, 2, 7).getTime(),
    })
    const modern = render(new Date(2027, 2, 7), 'modern')
    expect(modern[0]).toMatchObject({ formats: ['modern'] })
    expect(modern[2]).toBe('skip')
  } finally {
    act(() => root.unmount())
    vi.unstubAllGlobals()
  }
})

test('filtering my tournaments leaves the schedule knowing every entry', () => {
  vi.useFakeTimers()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const container = document.createElement('div')
  const root = createRoot(container)
  const now = new Date(2027, 2, 6, 9).getTime()
  const tournament = {
    _id: 'cup',
    name: 'Cup',
    publicCode: 'CUPCUP',
    format: 'modern',
    lifecycle: 'registration',
    startDate: now,
    timeZone: 'UTC',
    playerCapacity: 8,
    registeredCount: 1,
  }
  const page = { status: 'Exhausted', results: [], loadMore: vi.fn() }
  mocks.user = { email: 'casey@example.test' }
  mocks.clock.mockReturnValue(now)
  mocks.pages.mockImplementation((query: FunctionReference<'query'>) => ({
    ...page,
    results:
      getFunctionName(query) === 'tournaments/lifecycle:listPublic'
        ? [tournament]
        : [],
  }))
  // The toolbar's own query finds nothing. The other still has the entry.
  mocks.mine.mockImplementation((filters?: object | null) => ({
    ...page,
    results:
      filters === undefined
        ? [
            {
              registration: { _id: 'entry', entryStatus: 'confirmed' },
              tournament,
            },
          ]
        : [],
  }))
  const tables = () =>
    [...container.querySelectorAll('table')].map((table) => table.textContent)
  try {
    act(() =>
      root.render(
        <PlayerHome scheduleSearch={{}} onScheduleSearchChange={vi.fn()} />,
      ),
    )
    expect(mocks.mine).toHaveBeenLastCalledWith(null)
    expect(tables()[1]).toContain('Open my player view')
    const input = container.querySelector<HTMLInputElement>(
      'input[type="search"]',
    )!
    act(() => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )?.set?.call(input, 'nothing')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    act(() => void vi.advanceTimersByTime(350))
    expect(mocks.mine).toHaveBeenLastCalledWith(
      expect.objectContaining({ q: 'nothing' }),
    )
    expect(tables()[0]).not.toContain('Cup')
    expect(tables()[1]).toContain('Open my player view')
  } finally {
    act(() => root.unmount())
    mocks.user = null
    vi.useRealTimers()
    vi.unstubAllGlobals()
  }
})
