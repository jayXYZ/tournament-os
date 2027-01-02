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
  table: vi.fn(),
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
  useHydrated: () => true,
  Link: ({ children }: { children?: ReactNode }) => <a>{children}</a>,
  useNavigate: () => vi.fn(),
}))
vi.mock(import('@/components/tournaments'), async (original) => {
  const actual = await original()
  return {
    ...actual,
    TournamentTable: (props) => {
      mocks.table(props)
      return <actual.TournamentTable {...props} />
    },
  }
})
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

test('the schedule knows every entry either my tournaments query has loaded', () => {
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
    lifecycle: 'upcoming',
    registration: 'open',
    startDate: now,
    timeZone: 'UTC',
    playerCapacity: 8,
    registeredCount: 1,
  }
  // Convex keeps a list's identity until its rows change.
  const none: Array<never> = []
  const listed = [tournament]
  const page = { status: 'Exhausted', results: none, loadMore: vi.fn() }
  mocks.user = { email: 'casey@example.test' }
  mocks.clock.mockReturnValue(now)
  mocks.pages.mockImplementation((query: FunctionReference<'query'>) => ({
    ...page,
    results:
      getFunctionName(query) === 'tournaments/lifecycle:listPublic'
        ? listed
        : none,
  }))
  const entry = {
    registration: { _id: 'entry', entryStatus: 'confirmed' },
    tournament,
  }
  const entered = [entry]
  // The toolbar's own query finds nothing. The other still has the entry.
  let inFullList = true
  mocks.mine.mockImplementation((filters?: object | null) => ({
    ...page,
    results: filters !== null && !filters === inFullList ? entered : none,
  }))
  const tables = () =>
    [...container.querySelectorAll('table')].map((table) => table.textContent)
  const searchMine = (text: string) => {
    const input = container.querySelector<HTMLInputElement>(
      'input[type="search"]',
    )!
    act(() => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )?.set?.call(input, text)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    act(() => void vi.advanceTimersByTime(350))
  }
  try {
    act(() =>
      root.render(
        <PlayerHome scheduleSearch={{}} onScheduleSearchChange={vi.fn()} />,
      ),
    )
    expect(mocks.mine).toHaveBeenLastCalledWith(null)
    expect(tables()[1]).toContain('Open my player view')
    // A minute passing hands both tables the same lists.
    const lists = () =>
      mocks.table.mock.calls
        .slice(-2)
        .map(([{ items, conventions }]) => ({ items, conventions }))
    const before = lists()
    mocks.clock.mockReturnValue(now + 60_000)
    act(() =>
      root.render(
        <PlayerHome scheduleSearch={{}} onScheduleSearchChange={vi.fn()} />,
      ),
    )
    lists().forEach(({ items, conventions }, index) => {
      expect(items).toBe(before[index].items)
      expect(conventions).toBe(before[index].conventions)
    })
    searchMine('nothing')
    expect(mocks.mine).toHaveBeenLastCalledWith(
      expect.objectContaining({ q: 'nothing' }),
    )
    expect(tables()[0]).not.toContain('Cup')
    expect(tables()[1]).toContain('Open my player view')
    // The search finds an entry on a page the full list hasn't loaded.
    inFullList = false
    searchMine('cup')
    expect(tables()[0]).toContain('Cup')
    expect(tables()[1]).toContain('Open my player view')
  } finally {
    act(() => root.unmount())
    mocks.user = null
    vi.useRealTimers()
    vi.unstubAllGlobals()
  }
})
