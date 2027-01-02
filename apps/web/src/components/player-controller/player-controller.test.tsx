// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { PlayerController } from './player-controller'
import type * as Core from '@paper-pairings/core'
import type * as Convex from 'convex/react'
import type * as Router from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { MatchSurfaceProvider } from '@/components/player-alerts/match-surface'
import { PlayerAlerts } from '@/components/player-alerts/player-alerts'
import { Toaster } from '@/components/ui/sonner'

const mocks = vi.hoisted(() => ({
  current: vi.fn(),
  access: vi.fn(),
  connection: vi.fn(),
  desktop: vi.fn(() => false),
  navigate: vi.fn(),
}))
vi.mock('@/lib/use-app-auth', () => ({
  useAppAuth: () => ({ userId: 'player' }),
}))
vi.mock('convex/react', async (original) => ({
  ...(await original<typeof Convex>()),
  useConvexConnectionState: mocks.connection,
  useQuery_experimental: ({ args }: { args: unknown }) =>
    args === 'skip'
      ? { status: 'pending' }
      : { status: 'success', data: 'player' },
}))
vi.mock('@paper-pairings/core', async (original) => ({
  ...(await original<typeof Core>()),
  useMyCurrentMatch: mocks.current,
  // The root's alerts watch the same event from their own, smaller query.
  useMyAlerts: () => {
    const view = mocks.current()
    return view && [{ publicCode: 'ABC123', ...view }]
  },
  useMyDecklistStatus: () => null,
  useMySeat: () => undefined,
  useRoundTimer: () => null,
}))
vi.mock('./use-player-tournament-access', () => ({
  usePlayerTournamentAccess: mocks.access,
}))
vi.mock('./standings-list', () => ({
  StandingsList: () => <input aria-label="Find player" />,
}))
vi.mock('./report-result-dialog', () => ({
  ReportResultDialog: () => <input aria-label="Score draft" />,
}))
vi.mock('./more-tab', () => ({ MoreTab: () => null }))
vi.mock('@/hooks/use-desktop', () => ({ useIsDesktop: mocks.desktop }))
vi.mock('@/components/shared/site-shell', () => ({
  SiteShell: ({
    children,
    bottomBar,
  }: {
    children: ReactNode
    bottomBar: ReactNode
  }) => (
    <>
      {children}
      {bottomBar}
    </>
  ),
  SiteShellBackLink: () => null,
}))
vi.mock('@/components/theme-provider', () => ({
  useTheme: () => ({ theme: 'light' }),
}))
vi.mock('./player-access-shell', () => ({ PlayerAccessShell: () => null }))

test('held release announces once without stealing focus and the live tab remains the destination', () => {
  vi.useFakeTimers()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  const ready = {
    state: 'ready',
    registration: { _id: 'reg' },
    event: {
      tournament: { _id: 'event', name: 'Tournament' },
      publication: { pairings: true, standings: true },
    },
  }
  mocks.access.mockReturnValue(ready)
  mocks.connection.mockReturnValue({
    isWebSocketConnected: true,
    connectionCount: 1,
  })
  const match = {
    kind: 'match',
    myRegistrationStatus: 'active',
    myRegistrationId: 'reg',
    tournament: { lifecycle: 'in_progress' },
    round: { roundNumber: 4, roundName: 'Round 4' },
    match: { _id: 'm', matchStatus: 'upcoming', tableNumber: 7, bestOf: 3 },
    me: { isBye: false },
  }
  const held = { ...match, kind: 'pairings_pending' }
  function render(value: unknown) {
    mocks.current.mockReturnValue(value)
    act(() =>
      root.render(
        <MatchSurfaceProvider>
          <PlayerController publicCode="ABC123" />
          <PlayerAlerts />
          <Toaster />
        </MatchSurfaceProvider>,
      ),
    )
    settle()
  }
  // Sonner adds and removes toasts on timers.
  function settle() {
    act(() => vi.advanceTimersByTime(300))
  }
  function click(label: string) {
    const button = [...container.querySelectorAll('button')].find(
      (el) => el.textContent === label && !el.closest('[data-removed=true]'),
    )
    if (!button) throw new Error('Missing ' + label)
    act(() => button.click())
    settle()
  }
  // A toast keeps its place for a moment while it animates out.
  const onScreen = '[data-sonner-toast][data-removed=false]'
  const status = () =>
    container.querySelector(onScreen + ' [data-title]')?.textContent ??
    container.querySelector('[role=status]')?.textContent
  const hasToast = () => container.querySelector(onScreen) !== null
  try {
    render(held)
    expect(container.textContent).not.toContain('Table 7')
    click('Standings')
    const input = container.querySelector('input')!
    input.focus()
    expect(status()).toBe('')
    render(match)
    expect(status()).toBe('Round 4 · Table 7')
    expect(document.activeElement).toBe(input)
    expect(hasToast()).toBe(true)
    const action = [...container.querySelectorAll('button')].find(
      (el) => el.textContent === 'View match',
    )!
    act(() => action.focus())
    act(() => vi.advanceTimersByTime(6001))
    expect(document.activeElement).toBe(action)
    expect(hasToast()).toBe(true)
    act(() => action.blur())
    act(() => vi.advanceTimersByTime(6001))
    settle()
    expect(hasToast()).toBe(false)
    click('Match')
    expect(container.textContent).toContain('Table 7')
    click('Report result')
    const draft = container.querySelector<HTMLInputElement>(
      '[aria-label="Score draft"]',
    )!
    draft.value = '2–1'
    mocks.connection.mockReturnValue({
      isWebSocketConnected: true,
      connectionCount: 2,
    })
    render(undefined)
    render(match)
    expect(container.querySelector('[aria-label="Score draft"]')).toBe(draft)
    expect(draft.value).toBe('2–1')
    mocks.access.mockReturnValue({
      ...ready,
      event: { ...ready.event, convention: { scheduleWarning: 'both_live' } },
    })
    render(match)
    expect(container.textContent).toContain('two events underway')
    expect(container.querySelector('[aria-label="Score draft"]')).toBe(draft)
    mocks.access.mockReturnValue(ready)
    render(match)
    expect(container.textContent).not.toContain('Schedule conflict')
    expect(status()).toBe('')
    click('Standings')
    render({ ...match })
    expect(hasToast()).toBe(false)
    const following = {
      ...match,
      round: { roundNumber: 5, roundName: 'Round 5' },
      match: { ...match.match, _id: 'following' },
    }
    render({ ...following, kind: 'pairings_pending' })
    render(following)
    expect(status()).toBe('Round 5 · Table 7')
    expect(container.textContent).not.toMatch(
      /fixed table|accessible|reservation/i,
    )
    const next = {
      ...match,
      match: { ...match.match, _id: 'next', tableNumber: 12 },
    }
    render({
      ...next,
      kind: 'pairings_pending',
      match: { ...next.match, tableNumber: 101 },
    })
    expect(container.textContent).not.toContain('Table 101')
    expect(hasToast()).toBe(false)
    render(next)
    expect(status()).toBe('Round 4 · Table 12')
    expect(container.querySelector('[aria-label="Score draft"]')).toBeNull()
    click('View match')
    expect(container.querySelector('[aria-current=page]')?.textContent).toBe(
      'Match',
    )
    expect(hasToast()).toBe(false)
    render(match)
    expect(status()).toBe('Round 4 · Table 7')
    expect(hasToast()).toBe(false)
    click('Standings')
    expect(hasToast()).toBe(false)
    render(next)
    render({
      ...next,
      match: {
        ...next.match,
        matchStatus: 'completed',
        currentResultKind: 'played',
      },
      me: { isBye: false, gameWins: 2, gameLosses: 0, gameDraws: 0 },
    })
    expect(hasToast()).toBe(false)
    expect(container.textContent).not.toContain('Report result')
    mocks.connection.mockReturnValue({
      isWebSocketConnected: false,
      connectionCount: 1,
    })
    render(held)
    mocks.connection.mockReturnValue({
      isWebSocketConnected: true,
      connectionCount: 2,
    })
    render(undefined)
    render(next)
    expect(hasToast()).toBe(false)
    let setVisible: (visible: boolean) => void = () => {}
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(
          callback: (entries: Array<{ intersectionRatio: number }>) => void,
        ) {
          setVisible = (visible) =>
            callback([{ intersectionRatio: visible ? 1 : 0.01 }])
        }
        observe() {}
        disconnect() {}
      },
    )
    mocks.desktop.mockReturnValue(true)
    render(next)
    act(() => setVisible(false))
    render(match)
    expect(hasToast()).toBe(true)
    const panel = container.querySelector<HTMLElement>(
      '[aria-label="Current match"]',
    )!
    panel.scrollIntoView = vi.fn(() => setVisible(true))
    click('View match')
    expect(panel.scrollIntoView).toHaveBeenCalledOnce()
    expect(hasToast()).toBe(false)
    act(() => setVisible(false))
    render(next)
    expect(hasToast()).toBe(true)
    expect(container.querySelectorAll(onScreen)).toHaveLength(1)
    expect(mocks.navigate).not.toHaveBeenCalled()
    mocks.access.mockReturnValue({ state: 'signedOut' })
    render(undefined)
    expect(hasToast()).toBe(false)
    expect(container.textContent).not.toContain('Table 7')
  } finally {
    act(() => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  }
})

vi.mock('@tanstack/react-router', async (original) => ({
  ...(await original<typeof Router>()),
  useNavigate: () => mocks.navigate,
  // The root's alerts ask which page this is.
  useLocation: () => false,
  Navigate: ({ to }: { to: string }) => <span>Redirect {to}</span>,
  Link: ({
    to,
    params,
    children,
  }: {
    to: string
    params: { code?: string }
    children: ReactNode
  }) => <a href={to.replace('$code', params.code ?? '')}>{children}</a>,
}))

test('a player who is out can find another session while this one plays', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  mocks.connection.mockReturnValue({
    isWebSocketConnected: true,
    connectionCount: 1,
  })
  const link = (
    lifecycle: string,
    myRegistrationStatus: string,
    series: unknown = { publicCode: 'PDS234' },
  ) => {
    mocks.access.mockReturnValue({
      state: 'ready',
      registration: { _id: 'reg' },
      event: {
        series,
        tournament: { _id: 'event', name: 'Friday Draft #1', lifecycle },
        publication: {},
      },
    })
    mocks.current.mockReturnValue({
      kind: 'between_rounds',
      myRegistrationStatus,
      myRegistrationId: 'reg',
      tournament: { lifecycle },
      round: { roundNumber: 1, roundName: 'Round 1' },
    })
    act(() => root.render(<PlayerController publicCode="ABC123" />))
    return [...container.querySelectorAll('a')].find(
      (el) => el.textContent === 'Find another session',
    )
  }
  try {
    expect(link('in_progress', 'active')).toBeUndefined()
    expect(link('in_progress', 'dropped')?.getAttribute('href')).toBe(
      '/series/PDS234',
    )
    expect(link('in_progress', 'eliminated')).toBeDefined()
    expect(link('completed', 'active')).toBeDefined()
    expect(link('in_progress', 'dropped', null)).toBeUndefined()
    // Also where they drop, without going back to the match.
    link('in_progress', 'dropped')
    const more = [...container.querySelectorAll('button')].find(
      (el) => el.textContent === 'More',
    )
    act(() => more!.click())
    expect(
      container.querySelector('[aria-label="Tournament options"]')?.textContent,
    ).toContain('Find another session')
  } finally {
    act(() => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
  }
})

test('a direct play or decklist link to a registration event returns to the event page', async () => {
  const { DecklistPage } = await import('./decklist/decklist-page')
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  mocks.current.mockClear()
  mocks.access.mockReturnValue({
    state: 'ready',
    registration: { _id: 'reg' },
    event: { tournament: { format: 'registration only' } },
  })
  try {
    for (const Page of [PlayerController, DecklistPage]) {
      act(() => root.render(<Page publicCode="ABC123" />))
      expect(container.textContent).toBe('Redirect /tournaments/$tournamentId')
    }
    expect(mocks.current).not.toHaveBeenCalled()
  } finally {
    act(() => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
  }
})
