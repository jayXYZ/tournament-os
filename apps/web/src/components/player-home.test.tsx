// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { PlayerHome } from './player-home'
import type { ReactNode } from 'react'

const mocks = vi.hoisted(() => ({ clock: vi.fn(), pages: vi.fn() }))
vi.mock('@/hooks/use-client-clock', () => ({ useClientClock: mocks.clock }))
vi.mock('@/lib/use-app-auth', () => ({ useAppAuth: () => ({ user: null }) }))
vi.mock('@/components/shared/site-shell', () => ({
  SiteShell: ({ children }: { children: ReactNode }) => children,
}))
vi.mock('@tanstack/react-router', () => ({
  Link: () => null,
  useNavigate: () => vi.fn(),
}))
vi.mock('@paper-pairings/core', () => ({
  useMyTournaments: () => ({ results: [] }),
  useEventPages: mocks.pages,
}))

test('public paging keeps its time across ticks and refreshes on request, filter and view changes', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const container = document.createElement('div')
  const root = createRoot(container)
  const loadMore = vi.fn()
  mocks.pages.mockReturnValue({ status: 'CanLoadMore', results: [], loadMore })
  const onViewChange = vi.fn()
  function render(
    now: number,
    format?: string,
    view: 'open' | 'upcoming' = 'upcoming',
  ) {
    mocks.clock.mockReturnValue(now)
    act(() =>
      root.render(
        <PlayerHome
          view={view}
          onViewChange={onViewChange}
          scheduleSearch={{ format }}
          onScheduleSearchChange={vi.fn()}
        />,
      ),
    )
  }
  function click(text: string) {
    const button = [...container.querySelectorAll('button')].find((node) =>
      node.textContent.startsWith(text),
    )
    if (!button) throw new Error('Missing ' + text)
    act(() => button.click())
  }
  const tournamentArgs = () => mocks.pages.mock.calls.at(-2)?.[1]
  try {
    render(60000)
    click('Load more events')
    expect(loadMore).toHaveBeenCalledTimes(2)
    render(120000)
    expect(tournamentArgs()).toMatchObject({ now: 60000, view: 'upcoming' })
    click('Refresh results')
    expect(tournamentArgs()).toMatchObject({ now: 120000 })
    render(180000, 'modern')
    expect(tournamentArgs()).toMatchObject({ now: 180000, formats: ['modern'] })
    expect(mocks.pages.mock.calls.at(-1)?.[1]).toBe('skip')
    render(240000, 'modern')
    expect(tournamentArgs()).toMatchObject({ now: 180000 })
    click('Open now')
    expect(onViewChange).toHaveBeenCalledWith('open')
    render(240000, 'modern', 'open')
    expect(tournamentArgs()).toMatchObject({ now: 240000, view: 'open' })
  } finally {
    act(() => root.unmount())
    vi.unstubAllGlobals()
  }
})
