// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { toast } from 'sonner'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { AlertToast } from './alert-toast'
import { PlayerAlerts } from './player-alerts'
import { SeatSurfaceProvider, useAnnounceSeatCard } from './seat-surface'
import type * as Core from '@paper-pairings/core'
import type { MySeat } from '@paper-pairings/core'
import type * as Convex from 'convex/react'
import type { ReactNode } from 'react'
import type { Root } from 'react-dom/client'
import type { PlayerAlert } from './alert-toast'
import { Toaster } from '@/components/ui/sonner'

const mocks = vi.hoisted(() => ({
  events: vi.fn(),
  connection: vi.fn(),
  navigate: vi.fn(),
  checkIn: vi.fn(),
  user: vi.fn(),
  pathname: '/',
}))
vi.mock('@/lib/use-app-auth', () => ({
  useAppAuth: () => ({ userId: mocks.user() }),
}))
vi.mock('@/components/theme-provider', () => ({
  useTheme: () => ({ theme: 'light' }),
}))
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mocks.navigate,
  useLocation: ({
    select,
  }: {
    select: (location: { pathname: string }) => unknown
  }) => select({ pathname: mocks.pathname }),
}))
vi.mock('convex/react', async (original) => ({
  ...(await original<typeof Convex>()),
  useConvexConnectionState: mocks.connection,
}))
vi.mock('@paper-pairings/core', async (original) => ({
  ...(await original<typeof Core>()),
  useMyAlerts: mocks.events,
  useCheckInSelf: () => mocks.checkIn,
}))

const inApp = { tournament: true, pairing: true, round: true, reminder: true }
const alerts = {
  inApp,
  clockStarted: false,
  reminder: false,
}
const upcoming = {
  kind: 'waiting',
  publicCode: 'FRIDAY',
  tournament: { name: 'Friday Modern', lifecycle: 'upcoming' },
  myRegistrationId: 'reg',
  myRegistrationStatus: 'active',
}
const live = {
  ...upcoming,
  tournament: { ...upcoming.tournament, lifecycle: 'in_progress' },
  alerts,
}
const held = { ...live, kind: 'pairings_pending' }
const match = {
  ...live,
  kind: 'match',
  round: { roundNumber: 1 },
  match: { _id: 'm1', matchStatus: 'upcoming', tableNumber: 7 },
  me: { isBye: false },
}
const clock = { ...match, alerts: { ...alerts, clockStarted: true } }
const due = { ...match, alerts: { ...clock.alerts, reminder: true } }

let root: Root
let hidden = false
// Sonner adds and removes toasts on timers.
const settle = (ms = 300) => act(() => vi.advanceTimersByTime(ms))
function render(source: ReactNode) {
  act(() =>
    root.render(
      <>
        {source}
        <Toaster />
      </>,
    ),
  )
  settle()
}
function show(...events: Array<unknown>) {
  mocks.events.mockReturnValue(events)
  render(<PlayerAlerts />)
}
// A toast keeps its place for a moment while it animates out.
const onScreen = '[data-sonner-toast][data-removed=false]'
const toasts = () =>
  [...document.querySelectorAll(onScreen)].map(
    (el) =>
      el.querySelector('[data-title]')!.textContent +
      ' | ' +
      (el.querySelector('[data-description]')?.textContent ?? ''),
  )
const observation = (): number => mocks.events.mock.lastCall![0]
const action = () =>
  document.querySelector<HTMLButtonElement>(onScreen + ' [data-action]')!
// Moves the pointer onto or off a toast, with the mouse events that follow.
const point = (
  type: 'pointerover' | 'pointerout',
  to: Element | null,
  name = '',
) =>
  act(() => {
    const target = [...document.querySelectorAll(onScreen)].find((el) =>
      el.textContent.includes(name),
    )!
    for (const event of [type, type.replace('pointer', 'mouse')])
      target.dispatchEvent(
        new MouseEvent(event, { bubbles: true, relatedTarget: to }),
      )
  })
const spoken = () =>
  [...document.querySelectorAll('[role=status]')]
    .map((el) => el.textContent)
    .join('')

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(Date.parse('2026-05-08T19:00:00Z'))
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  hidden = false
  mocks.pathname = '/'
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden)
  mocks.user.mockReturnValue('player')
  mocks.navigate.mockReset()
  mocks.events.mockReset()
  mocks.connection.mockReturnValue({
    isWebSocketConnected: true,
    connectionCount: 1,
  })
  root = createRoot(document.body.appendChild(document.createElement('div')))
})
afterEach(() => {
  act(() => root.unmount())
  settle()
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

test('each category alerts once on any page and opens that event', () => {
  show(upcoming)
  expect(toasts()).toEqual([])
  show(held)
  expect(toasts()).toEqual([
    'Tournament started. Waiting for pairings. | Friday Modern',
  ])
  // The next alert for an event takes the place of its last one.
  show(match)
  expect(toasts()).toEqual(['Round 1 · Table 7 | Friday Modern'])
  show(clock)
  expect(toasts()).toEqual(['The round clock has started. | Friday Modern'])
  show(due)
  expect(toasts()).toEqual(['Your match still needs a result. | Friday Modern'])
  // Sonner's live region reads toasts out, so ours stays quiet.
  expect(spoken()).toBe('')
  act(() => action().click())
  settle()
  expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith({
    to: '/tournaments/$tournamentId/play',
    params: { tournamentId: 'FRIDAY' },
  })
  expect(toasts()).toEqual([])
  show({ ...due })
  expect(toasts()).toEqual([])
})

test('two events alert separately, and losing one withdraws only its toast', () => {
  const other = {
    ...match,
    publicCode: 'SUNDAY',
    myRegistrationId: 'other',
    tournament: { name: 'Sunday Draft', lifecycle: 'in_progress' },
    match: { ...match.match, _id: 'm9', tableNumber: 2 },
  }
  show(held, { ...other, kind: 'pairings_pending' })
  show(match, other)
  // Both in full. A stacked one would expire behind the other, unread.
  expect(
    document.querySelectorAll(
      onScreen + '[data-visible=true][data-expanded=true]',
    ),
  ).toHaveLength(2)
  expect(toasts().sort()).toEqual(
    [
      'Round 1 · Table 7 | Friday Modern',
      'Round 1 · Table 2 | Sunday Draft',
    ].sort(),
  )
  show(match)
  expect(toasts()).toEqual(['Round 1 · Table 7 | Friday Modern'])
  act(() => mocks.user.mockReturnValue(undefined))
  show(match)
  expect(toasts()).toEqual([])
})

test('a first load, a reconnect and a return to the tab replay nothing', () => {
  show(due)
  expect(toasts()).toEqual([])
  show(held)
  mocks.connection.mockReturnValue({
    isWebSocketConnected: false,
    connectionCount: 1,
  })
  show(held)
  mocks.connection.mockReturnValue({
    isWebSocketConnected: true,
    connectionCount: 2,
  })
  mocks.events.mockReturnValue(undefined)
  const connected = observation()
  render(<PlayerAlerts />)
  expect(observation()).toBeGreaterThan(connected)
  show(match)
  expect(toasts()).toEqual([])

  show(held)
  const before = observation()
  hidden = true
  act(() => document.dispatchEvent(new Event('visibilitychange')))
  // Paired while the tab is hidden.
  show(match)
  expect(toasts()).toEqual([])
  hidden = false
  act(() => document.dispatchEvent(new Event('visibilitychange')))
  settle()
  expect(toasts()).toEqual([])
  // The same subscription all along, so switching tabs reads nothing again.
  expect(observation()).toBe(before)
  show(clock)
  expect(toasts()).toEqual(['The round clock has started. | Friday Modern'])
  mocks.user.mockReturnValue('another')
  show({ ...due, myRegistrationId: 'theirs' })
  expect(toasts()).toEqual([])
})

test('the organizer workspace reads and shows no player alerts', () => {
  show(held)
  show(match)
  expect(toasts()).toHaveLength(1)
  mocks.events.mockClear()
  for (const pathname of [
    '/admin',
    '/admin/tournaments/FRIDAY/pairings',
    '/Admin/tournaments/FRIDAY',
  ]) {
    mocks.pathname = pathname
    show(clock)
    expect(toasts()).toEqual([])
  }
  expect(mocks.events).not.toHaveBeenCalled()
  // Leaving it starts from what is true now.
  mocks.pathname = '/administrators'
  show(clock)
  expect(toasts()).toEqual([])
  show(due)
  expect(toasts()).toHaveLength(1)
})

test('the page is watched for the pointer only while a toast is up', () => {
  const watching = new Set<string>()
  const { addEventListener, removeEventListener } = document
  vi.spyOn(document, 'addEventListener').mockImplementation(
    (
      type: string,
      listener: EventListenerOrEventListenerObject,
      options?: boolean | AddEventListenerOptions,
    ) => {
      watching.add(type)
      addEventListener.call(document, type, listener, options)
    },
  )
  vi.spyOn(document, 'removeEventListener').mockImplementation(
    (
      type: string,
      listener: EventListenerOrEventListenerObject,
      options?: boolean | AddEventListenerOptions,
    ) => {
      watching.delete(type)
      removeEventListener.call(document, type, listener, options)
    },
  )
  const pointer = () =>
    [...watching].filter((type) => type.startsWith('pointero')).sort()
  show(held)
  expect(pointer()).toEqual([])
  show(match)
  expect(pointer()).toEqual(['pointerout', 'pointerover'])
  settle(6000)
  settle()
  expect(toasts()).toEqual([])
  expect(pointer()).toEqual([])
})

test('a result, a rewind and a muted category withdraw the toast', () => {
  const gone = [
    { ...match, match: { ...match.match, matchStatus: 'completed' } },
    { ...match, match: { ...match.match, alertsRetired: true } },
    held,
    { ...match, alerts: { ...alerts, inApp: { ...inApp, pairing: false } } },
  ]
  for (const next of gone) {
    show(held)
    show(match)
    expect(toasts()).toHaveLength(1)
    show(next)
    expect(toasts()).toEqual([])
  }
})

test('muted categories show nothing', () => {
  const muted = {
    ...alerts,
    inApp: { ...inApp, tournament: false, pairing: false },
  }
  show(upcoming)
  show({ ...match, alerts: muted })
  expect(toasts()).toEqual([])
  show({ ...match, alerts: { ...muted, clockStarted: true } })
  expect(toasts()).toHaveLength(1)
})

test('a toast lasts six seconds, and longer under the pointer or focus', () => {
  show(held)
  show(match)
  settle(5000)
  expect(toasts()).toHaveLength(1)
  settle(1000)
  expect(toasts()).toEqual([])

  show(held)
  show(match)
  point('pointerover', null)
  settle(20_000)
  expect(toasts()).toHaveLength(1)
  point('pointerout', document.body)
  settle(5000)
  expect(toasts()).toHaveLength(1)
  settle(1000)
  settle()
  expect(toasts()).toEqual([])

  show(held)
  show(match)
  act(() => action().focus())
  settle(20_000)
  expect(toasts()).toHaveLength(1)
  act(() => action().blur())
  settle(5000)
  expect(toasts()).toHaveLength(1)
  settle(1000)
  settle()
  expect(toasts()).toEqual([])
})

test('the pointer holds a toast when its neighbor leaves or focus moves on', () => {
  const other = {
    ...match,
    myRegistrationId: 'other',
    tournament: { name: 'Sunday Draft', lifecycle: 'in_progress' },
  }
  show({ ...other, kind: 'pairings_pending' }, held)
  show(other, match)
  expect(toasts()).toHaveLength(2)
  point('pointerover', null, 'Friday Modern')
  // Both stay. One leaving would slide the other out from under the pointer.
  settle(20_000)
  expect(toasts()).toHaveLength(2)
  // So does one that takes its neighbor's place, with the pointer still.
  show({ ...other, alerts: { ...alerts, clockStarted: true } }, match)
  settle(20_000)
  expect(toasts().sort()).toEqual([
    'Round 1 · Table 7 | Friday Modern',
    'The round clock has started. | Sunday Draft',
  ])
  show(match)
  settle()
  settle(20_000)
  expect(toasts()).toHaveLength(1)
  act(() => action().focus())
  act(() => action().blur())
  settle(20_000)
  expect(toasts()).toHaveLength(1)
  point('pointerout', document.body)
  settle(6000)
  settle()
  expect(toasts()).toEqual([])
})

test('a press that is cut short does not hold the alerts after it', () => {
  // Sonner captures the pointer, and a made-up press has none to capture.
  vi.spyOn(Element.prototype, 'setPointerCapture').mockReturnValue()
  show(held)
  show(match)
  act(() => {
    action().dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
  })
  // Withdrawn under the finger, so the toast never sees it lift.
  show(held)
  show(match)
  expect(toasts()).toHaveLength(1)
  settle(6000)
  settle()
  expect(toasts()).toEqual([])
})

test('page toasts share the one Toaster', () => {
  show(held)
  act(() => void toast.success('Saved.'))
  show(match)
  expect(toasts().sort()).toEqual([
    'Round 1 · Table 7 | Friday Modern',
    'Saved. | ',
  ])
})

// The shape a later "your session is ready" source will pass.
test('a lasting alert stays until it is withdrawn, closed or past its deadline', () => {
  const run = vi.fn()
  const onClose = vi.fn()
  const session: PlayerAlert = {
    id: 'session/1',
    kind: 'session',
    text: 'Your session is ready. Check in by 7:42 PM.',
    action: { label: 'Check in', run },
    persist: true,
  }
  const ready = ['Your session is ready. Check in by 7:42 PM. | ']
  const source = (alert: PlayerAlert | null | undefined) =>
    render(<AlertToast alert={alert} onClose={onClose} />)

  // It is true now, so a first load shows it.
  source(session)
  settle(600_000)
  expect(toasts()).toEqual(ready)
  // A source that is reconnecting cannot tell, so the alert stays.
  source(undefined)
  expect(toasts()).toEqual(ready)
  source({ ...session, text: 'Check in by 7:45 PM.' })
  expect(toasts()).toEqual(['Check in by 7:45 PM. | '])
  source(null)
  expect(toasts()).toEqual([])
  expect(onClose).not.toHaveBeenCalled()

  source({ ...session, id: 'session/2', deadline: Date.now() + 60_000 })
  settle(59_000)
  expect(toasts()).toEqual(ready)
  settle(1000)
  settle()
  expect(toasts()).toEqual([])

  // Closing it is final for this occurrence, whatever the source says next.
  source({ ...session, id: 'session/3' })
  act(() =>
    document
      .querySelector<HTMLButtonElement>(onScreen + ' [data-close-button]')!
      .click(),
  )
  settle()
  expect(onClose).toHaveBeenCalledOnce()
  source({ ...session, id: 'session/3', text: 'Check in soon.' })
  expect(toasts()).toEqual([])

  source({ ...session, id: 'session/4' })
  act(() => action().click())
  settle()
  expect(run).toHaveBeenCalledOnce()
  expect(toasts()).toEqual([])

  source({ ...session, id: 'session/5' })
  expect(toasts()).toEqual(ready)
  render(null)
  expect(toasts()).toEqual([])
})

test('a seat in a new session stays up until the player checks in', async () => {
  mocks.checkIn.mockResolvedValue(null)
  const seat = (minutes: number) => ({
    ...upcoming,
    tournament: { ...upcoming.tournament, name: 'Friday Draft #3' },
    checkIn: {
      tournamentId: 'session',
      by: Date.parse('2026-05-08T19:00:00Z') + minutes * 60_000,
    },
  })
  show(upcoming)
  expect(toasts()).toEqual([])
  show(seat(5))
  const [shown] = toasts()
  expect(shown).toMatch(
    /^You have a seat in Friday Draft #3 \| Check in by .+ to keep it\.$/,
  )
  // An ordinary alert would have gone by now.
  settle(60_000)
  expect(toasts()).toEqual([shown])
  await act(async () => {
    action().click()
    await Promise.resolve()
  })
  expect(mocks.checkIn).toHaveBeenCalledExactlyOnceWith({
    tournamentId: 'session',
  })
  expect(mocks.navigate).toHaveBeenCalledWith({
    to: '/tournaments/$tournamentId',
    params: { tournamentId: 'FRIDAY' },
  })
  settle()
  expect(toasts()).toEqual([])

  // Checking in anywhere else, or running out of time, takes it down too.
  show(seat(10))
  expect(toasts()).toHaveLength(1)
  show(upcoming)
  expect(toasts()).toEqual([])
  show(seat(2))
  settle(120_000)
  settle()
  expect(toasts()).toEqual([])
})

test('a seat card on screen does the asking until it leaves the page', () => {
  let reveal = () => {}
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(report: (entries: Array<object>) => void) {
        reveal = () => report([{ isIntersecting: true }])
      }
      observe() {}
      disconnect() {}
    },
  )
  const Card = () => (
    <section ref={useAnnounceSeatCard(session)}>Your seat</section>
  )
  const session = 'session' as MySeat['tournamentId']
  const by = Date.parse('2026-05-08T19:05:00Z')
  mocks.events.mockReturnValue([
    { ...upcoming, checkIn: { tournamentId: session, by } },
  ])
  const page = (card: boolean) =>
    render(
      <SeatSurfaceProvider>
        {card && <Card />}
        <PlayerAlerts />
      </SeatSurfaceProvider>,
    )
  page(true)
  // Further down the page than they have scrolled.
  expect(toasts()).toHaveLength(1)
  act(() => reveal())
  settle()
  expect(toasts()).toEqual([])
  expect(spoken()).toBe('You have a seat in Friday Modern')
  page(false)
  expect(toasts()).toHaveLength(1)
})

test('an alert that arrives past its deadline is never shown or read out', async () => {
  const late: PlayerAlert = {
    id: 'session/1',
    kind: 'session',
    text: 'Check in by 7:42 PM.',
    action: { label: 'Check in', run: vi.fn() },
    persist: true,
    deadline: Date.now() - 1000,
  }
  const added = vi.fn()
  const observer = new MutationObserver(added)
  render(null)
  observer.observe(document.body, {
    subtree: true,
    childList: true,
    characterData: true,
  })
  render(<AlertToast alert={late} />)
  await Promise.resolve()
  const text = added.mock.calls
    .flatMap(([records]) => records as Array<MutationRecord>)
    .flatMap(({ addedNodes }) => [...addedNodes])
    .map((node) => node.textContent)
  observer.disconnect()
  // The empty status region was added, so the observer was listening.
  expect(text).toEqual([''])
})

test('a withdrawn toast leaves no working button or focus hold behind', () => {
  const run = vi.fn()
  const next = vi.fn()
  const alert: PlayerAlert = {
    id: 'reminder/1',
    kind: 'reminder',
    text: 'Your match still needs a result.',
    action: { label: 'View match', run },
  }
  render(<AlertToast alert={alert} />)
  const old = action()
  act(() => old.focus())
  // Replaced, but still animating out.
  act(() =>
    root.render(
      <>
        <AlertToast
          alert={{
            ...alert,
            id: 'pairing/2',
            action: { label: 'Open', run: next },
          }}
        />
        <Toaster />
      </>,
    ),
  )
  act(() => old.click())
  expect(run).not.toHaveBeenCalled()
  expect(next).not.toHaveBeenCalled()
  settle()

  render(<AlertToast alert={alert} />)
  act(() => action().focus())
  render(<AlertToast alert={null} />)
  render(<AlertToast alert={alert} />)
  expect(toasts()).toHaveLength(1)
  settle(6000)
  settle()
  expect(toasts()).toEqual([])
})

test('new text restarts the six seconds, and cannot revive a finished alert', () => {
  const alert: PlayerAlert = {
    id: 'pairing/1',
    kind: 'pairing',
    text: 'Round 1 · Table 7',
    action: { label: 'View match', run: vi.fn() },
  }
  render(<AlertToast alert={alert} />)
  settle(5000)
  render(<AlertToast alert={{ ...alert, text: 'Round 1 · Table 8' }} />)
  settle(5000)
  expect(toasts()).toEqual(['Round 1 · Table 8 | '])
  // The time is up, but Sonner has not had a frame to act on it.
  act(() => vi.advanceTimersByTime(700))
  act(() =>
    root.render(
      <>
        <AlertToast alert={{ ...alert, text: 'Round 1 · Table 9' }} />
        <Toaster />
      </>,
    ),
  )
  settle()
  expect(toasts()).toEqual([])
})

test('an alert keeps its button label and action together', () => {
  const run = vi.fn()
  const alert: PlayerAlert = {
    id: 'session/1',
    kind: 'session',
    text: 'Your session is ready.',
    action: { label: 'Check in', run: vi.fn() },
    persist: true,
  }
  render(<AlertToast alert={alert} />)
  render(<AlertToast alert={{ ...alert, action: { label: 'Open', run } }} />)
  expect(action().textContent).toBe('Open')
  act(() => action().click())
  settle()
  expect(run).toHaveBeenCalledOnce()
})

test('an alert for what is already on screen is only read out', () => {
  const alert: PlayerAlert = {
    id: 'pairing/1',
    kind: 'pairing',
    text: 'Round 1 · Table 7',
    action: { label: 'View match', run: vi.fn() },
    announceOnly: true,
  }
  const onClose = vi.fn()
  render(<AlertToast alert={alert} onClose={onClose} />)
  expect(toasts()).toEqual([])
  expect(spoken()).toBe('Round 1 · Table 7')
  settle(6000)
  expect(onClose).toHaveBeenCalledOnce()
})
