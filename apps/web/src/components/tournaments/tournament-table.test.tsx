// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { TournamentTable } from './tournament-table'
import type { ReactNode } from 'react'
import type { Root } from 'react-dom/client'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { TournamentTableItem } from './tournament-table'

// The table's row links and manage-row navigation want a router; nothing
// here follows one.
vi.mock('@tanstack/react-router', () => ({
  useHydrated: () => true,
  Link: ({ children }: { children?: ReactNode }) => <a>{children}</a>,
  useNavigate: () => () => undefined,
}))

function item(
  name: string,
  format: 'modern' | 'draft',
  startDate: number,
): TournamentTableItem {
  return {
    key: name,
    organizationName: 'Paper Pairings',
    registeredCount: 4,
    tournament: {
      _id: name as Id<'tournaments'>,
      name,
      publicCode: '7K3M9Q',
      format,
      lifecycle: 'upcoming',
      registration: 'open',
      startDate,
      timeZone: 'UTC',
      playerCapacity: 16,
      isTestEvent: false,
    },
  }
}

// Soonest first, the order the public table keeps.
const items = [
  item('Modern Cup', 'modern', 1_760_000_000_000),
  item('Draft Open', 'draft', 1_760_086_400_000),
]

let root: Root
let container: HTMLDivElement

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => {
    root.unmount()
  })
  container.remove()
  vi.unstubAllGlobals()
})

type Props = Parameters<typeof TournamentTable>[0]

function render(props: Partial<Props>) {
  act(() => {
    root.render(<TournamentTable variant="public" items={items} {...props} />)
  })
}

function toolbar() {
  return container.querySelector('[data-slot="data-table-toolbar"]')
}

function searchBox() {
  const input = container.querySelector<HTMLInputElement>(
    'input[type="search"]',
  )
  if (input === null) {
    throw new Error('no search box rendered')
  }
  return input
}

function rowNames() {
  return [...container.querySelectorAll('tbody tr')].map(
    (row) => row.querySelector('td')?.textContent,
  )
}

// React reads an input through its own value tracker on the node; setting
// through the prototype goes around it, so the input event reads as a change.
function type(input: HTMLInputElement, value: string) {
  const setValue = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    'value',
  )?.set
  act(() => {
    setValue?.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

test('labels only an organizer known to be unreviewed', () => {
  render({ items: [items[0], { ...items[1], organizerReviewed: false }] })
  const rows = [...container.querySelectorAll('tbody tr')].map(
    (row) => row.textContent,
  )
  expect(rows[0]).not.toContain('Unreviewed organizer')
  expect(rows[1]).toContain('Paper Pairings · Unreviewed organizer')
})

test('the start filter uses the labeled viewer date when the venue is across midnight', () => {
  const instant = Date.parse('2027-01-01T15:30Z')
  const event = item('Remote Cup', 'modern', instant)
  // Tokyo is on Jan 2 and Los Angeles is on Jan 1. Pick the opposite day
  // from the test runner so this covers a date crossing in every zone.
  const day = new Date(instant).getDate()
  event.tournament.timeZone = day === 1 ? 'Asia/Tokyo' : 'America/Los_Angeles'
  render({
    items: [event, item('Later', 'draft', instant + 86_400_000)],
    search: {
      from: new Date(2027, 0, day).getTime(),
      to: new Date(2027, 0, day + 1).getTime() - 1,
    },
    onSearchChange: vi.fn(),
  })
  expect(toolbar()?.textContent).toContain('Start date (your time)')
  expect(rowNames()).toEqual(['Remote Cup'])
  expect(container.textContent).toContain(
    `Venue · Jan ${day === 1 ? 2 : 1}, 2027`,
  )
  expect(container.textContent).toContain(`Your time · Jan ${day}, 2027`)
})

test('a convention’s events are open for registration only within their hours', () => {
  vi.useFakeTimers()
  const status = (now: number) => {
    vi.setSystemTime(now)
    render({ items: [] })
    render({ now, items: [session(3, waiting, 2)] })
    return container.querySelector('td[data-column="status"]')?.textContent
  }
  expect(status(DAY.opensAt - 1)).toBe('Registration not open yet')
  expect(status(DAY.opensAt)).toBe('Open for registration')
  expect(status(DAY.closesAt + 60_000)).toBe('Registration closed')
  vi.useRealTimers()
})

test('on-demand hours show in the viewer’s time too when the venue’s differ', () => {
  const opensAt = Date.parse('2027-01-01T15:30Z')
  const event = item('Remote Pod', 'draft', opensAt + 14_400_000)
  event.tournament.lifecycle = 'upcoming'
  event.tournament.onDemand = {
    opensAt,
    closesAt: event.tournament.startDate,
  }
  event.tournament.timeZone =
    new Date(opensAt).getDate() === 1 ? 'Asia/Tokyo' : 'America/Los_Angeles'
  render({ items: [event] })
  expect(container.textContent).toMatch(
    /Venue · On demand · .+Your time · On demand · /,
  )
})

test('withholds the toolbar, and the filters it holds, while pages are still to come', () => {
  render({ hasUnloadedItems: true })
  expect(toolbar()).toBeNull()
  expect(rowNames()).toEqual(['Modern Cup', 'Draft Open'])

  // The last page lands: the toolbar appears and narrows the whole list.
  render({ hasUnloadedItems: false })
  expect(toolbar()).not.toBeNull()
  type(searchBox(), 'cup')
  expect(rowNames()).toEqual(['Modern Cup'])

  // The open last page grew past its size, so the list is partial again.
  // The search goes with the toolbar rather than narrow rows it cannot see.
  render({ hasUnloadedItems: true })
  expect(toolbar()).toBeNull()
  expect(rowNames()).toEqual(['Modern Cup', 'Draft Open'])

  // Whole once more: the toolbar comes back with the search it was holding.
  render({ hasUnloadedItems: false })
  expect(searchBox().value).toBe('cup')
  expect(rowNames()).toEqual(['Modern Cup'])
})

test('a search the URL holds waits for the list to be whole too', () => {
  const search = { q: 'cup' }
  const onSearchChange = () => undefined
  render({ hasUnloadedItems: true, search, onSearchChange })
  expect(toolbar()).toBeNull()
  expect(rowNames()).toEqual(['Modern Cup', 'Draft Open'])

  render({ hasUnloadedItems: false, search, onSearchChange })
  expect(searchBox().value).toBe('cup')
  expect(rowNames()).toEqual(['Modern Cup'])
})

test('a title the caller supplies heads the section while it loads, when it is empty, and once it fills', () => {
  const heading = () => container.querySelector('h2')?.textContent
  render({ title: 'Events', items: undefined })
  expect(heading()).toBe('Events')

  render({ title: 'Events', items: [] })
  expect(heading()).toBe('Events')
  expect(container.textContent).toContain('No upcoming tournaments')

  render({ title: 'Events', items })
  expect(heading()).toBe('Events')
  expect(rowNames()).toEqual(['Modern Cup', 'Draft Open'])
})

test('the manage empty state is kept for an organization with nothing in any lifecycle', () => {
  // Events the Status chip leaves out keep the table and its toolbar.
  render({
    variant: 'manage',
    items: [],
    paging: { status: 'Exhausted', loadMore: vi.fn() },
  })
  expect(toolbar()).not.toBeNull()

  // Nothing in any lifecycle: the empty state, which must not read as
  // merely "nothing upcoming" when the list would show history too.
  render({ variant: 'manage', items: [] })
  expect(toolbar()).toBeNull()
  expect(container.textContent).toContain('No tournaments yet')
  expect(container.textContent).not.toContain('upcoming')
})

test('server paging keeps search focused, reaches later results and uses one pager', () => {
  const loadMore = vi.fn()
  const search = {}
  const onSearchChange = vi.fn()
  const props = { search, onSearchChange }
  const loading = {
    ...props,
    items: [],
    paging: { status: 'LoadingFirstPage' as const, loadMore },
  }
  // Only a skeleton until the first answer, so a server-rendered page carries
  // no empty toolbar or table.
  render(loading)
  expect(container.querySelector('[data-slot=skeleton]')).not.toBeNull()
  expect(toolbar()).toBeNull()
  expect(container.querySelector('table')).toBeNull()
  render({ ...props, paging: { status: 'Exhausted', loadMore } })
  const input = searchBox()
  input.focus()
  // A later search keeps them while it loads.
  render(loading)
  expect(container.textContent).toContain('Searching events')
  expect(document.activeElement).toBe(input)
  render({ ...props, items: [], paging: { status: 'Exhausted', loadMore } })
  expect(document.activeElement).toBe(input)
  expect(container.textContent).toContain('No events scheduled.')
  render({ ...props, paging: { status: 'CanLoadMore', loadMore } })
  expect(container.textContent).toContain('Only loaded events are sorted')
  const button = [...container.querySelectorAll('button')].find(
    (node) => node.textContent === 'Load more events',
  )
  act(() => button?.click())
  expect(loadMore).toHaveBeenCalledTimes(1)
  render({
    ...props,
    items: Array.from({ length: 30 }, (_, i) => item('Cup ' + i, 'modern', i)),
    paging: { status: 'Exhausted', loadMore },
  })
  expect(rowNames()).toHaveLength(30)
  expect(container.textContent).not.toContain('Rows per page')
  expect(container.textContent).not.toContain('Load more events')
})

test('rows already loaded show while another list is still loading', () => {
  render({ paging: { status: 'LoadingFirstPage', loadMore: vi.fn() } })
  expect(rowNames()).toEqual(['Modern Cup', 'Draft Open'])
})

test('paged empty states distinguish a new player, filtered history and a partial group', () => {
  const paging = { status: 'Exhausted' as const, loadMore: vi.fn() }
  render({ items: [], variant: 'registered', paging })
  expect(container.textContent).toContain('You are not registered')
  render({ items: [], variant: 'manage', paging })
  expect(container.textContent).toContain('Clear Status')
  expect(toolbar()).not.toBeNull()
  render({
    items: [],
    paging: { ...paging, status: 'CanLoadMore' },
    conventions: [
      {
        key: 'con',
        convention: {
          _id: 'con' as Id<'conventions'>,
          publicCode: 'C0N001',
          name: 'Convention',
          lifecycle: 'registration',
          isTestEvent: false,
          startDate: 100,
          endDate: 200,
          timeZone: 'UTC',
          playerCapacity: 10,
        },
      },
    ],
  })
  expect(container.textContent).toContain('0 events loaded')
  expect(container.textContent).toContain('Only loaded events are sorted')
})

test('a published convention with no events stays in the organizer’s default list', () => {
  render({
    items: [],
    variant: 'manage',
    conventions: [convention('con' as Id<'conventions'>)],
  })
  expect(container.textContent).toContain('Con')
  expect(
    container.querySelector('a[href*="CONCON"], tbody')?.textContent,
  ).toContain('Con')
})

test('a convention’s schedule says when a closed event opens', () => {
  const event = item('Later', 'modern', 0)
  event.tournament.registration = 'closed'
  event.tournament.registrationOpensAt = Date.parse('2099-03-06T23:00Z')
  event.tournament.timeZone = 'America/New_York'
  render({ items: [event], variant: 'public' })
  expect(container.textContent).toMatch(
    /Registration opens Mar 6, 2099, 6:00\sPM EST/,
  )
})

test('a city search carries date and format through a sparse page', () => {
  vi.useFakeTimers()
  try {
    const event = item('City Cup', 'modern', 100)
    event.tournament.venue = {
      name: 'Hall',
      city: 'New York',
      region: 'NY',
      street: '5 Elm St',
      postalCode: '',
      country: 'US',
    }
    const onSearchChange = vi.fn()
    const search = { format: 'modern', from: 50, to: 101 }
    render({
      items: [],
      search,
      onSearchChange,
      paging: { status: 'CanLoadMore', loadMore: vi.fn() },
    })
    type(
      container.querySelector<HTMLInputElement>(
        '[aria-label="Filter by city"]',
      )!,
      'NEW  york',
    )
    act(() => {
      vi.advanceTimersByTime(350)
    })
    const filtered = { ...search, city: 'NEW  york' }
    expect(onSearchChange).toHaveBeenCalledWith(filtered)
    render({ items: [event, ...items], search: filtered, onSearchChange })
    expect(rowNames()).toEqual(['City Cup'])
    expect(container.textContent).toContain('Hall, 5 Elm St, New York, NY, US')
  } finally {
    vi.useRealTimers()
  }
})

test('a player’s own list leads to their player view once they are confirmed', () => {
  const [, event] = items
  const drafting = {
    ...event,
    registration: { entryStatus: 'confirmed' as const },
    tournament: {
      ...event.tournament,
      lifecycle: 'in_progress' as const,
      registration: 'closed' as const,
    },
  }
  render({
    variant: 'registered',
    items: [{ ...event, registration: { entryStatus: 'confirmed' } }],
  })
  expect(container.textContent).toContain('Open for registration')
  expect(container.textContent).toContain('Open my player view')
  render({ variant: 'registered', items: [drafting] })
  expect(container.textContent).toContain('In progress')
  expect(container.textContent).toContain('Open my player view')
  render({
    variant: 'registered',
    items: [{ ...drafting, registration: { entryStatus: 'pending' } }],
  })
  expect(container.textContent).toContain('View event')
})

const HOUR = 3_600_000
const NOON = Date.parse('2027-03-06T12:00Z')
const DAY = {
  opensAt: Date.parse('2027-03-06T00:00Z'),
  closesAt: Date.parse('2027-03-07T00:00Z') - 1,
}

function session(
  number: number,
  tournament: Partial<TournamentTableItem['tournament']>,
  registeredCount = 0,
): TournamentTableItem {
  const base = item(`Pod #${number}`, 'draft', NOON)
  return {
    ...base,
    registeredCount,
    series: { publicCode: 'PODPOD', name: 'Pod' },
    tournament: { ...base.tournament, playerCapacity: 8, ...tournament },
  }
}

function convention(id: Id<'conventions'>) {
  return {
    key: id,
    convention: {
      _id: id,
      name: 'Con',
      publicCode: 'CONCON',
      lifecycle: 'registration' as const,
      startDate: DAY.opensAt,
      endDate: DAY.closesAt,
      timeZone: 'UTC',
      playerCapacity: 100,
      isTestEvent: false,
    },
  }
}

const waiting = { onDemand: DAY, startDate: DAY.closesAt }

function nameCells() {
  return [...container.querySelectorAll('td[data-column="tournament"]')].map(
    (cell) => cell.textContent,
  )
}

function sortByStart() {
  const header = [
    ...container.querySelectorAll<HTMLButtonElement>('th button'),
  ].find((button) => button.textContent === 'Start date')
  if (!header) throw new Error('no Start date header')
  act(() => header.click())
}

function toggle(label: string) {
  const button = container.querySelector<HTMLButtonElement>(
    `button[aria-label="${label}"]`,
  )
  if (!button) throw new Error(`no ${label} button`)
  act(() => button.click())
}

test("today's on-demand events lead a public list, each as one event", () => {
  const tomorrow = {
    opensAt: DAY.closesAt + 1,
    closesAt: DAY.closesAt + 24 * HOUR,
  }
  const later = session(4, { onDemand: tomorrow, startDate: tomorrow.closesAt })
  render({
    now: NOON,
    items: [
      item('Already running', 'modern', NOON - 2 * HOUR),
      item('Tonight', 'modern', NOON + HOUR),
      item('Tomorrow', 'modern', tomorrow.opensAt + HOUR),
      session(3, waiting, 2),
      {
        ...later,
        key: 'later',
        series: { publicCode: 'LATER', name: 'Sunday' },
      },
    ],
  })
  expect(nameCells()).toEqual([
    'Pod #3',
    'Already running',
    'Tonight',
    'Pod #4',
    'Tomorrow',
  ])
  // Sorting by start date keeps it first.
  sortByStart()
  expect(nameCells().slice(0, 2)).toEqual(['Pod #3', 'Already running'])
})

function actions() {
  return [...container.querySelectorAll('td[data-column="actions"]')].map(
    (cell) => cell.textContent,
  )
}

test('a public row offers what a player can do with it now', () => {
  const con = convention('con' as Id<'conventions'>)
  const sale = { opensAt: NOON + HOUR, closesAt: DAY.closesAt }
  const offered = (
    event: Partial<TournamentTableItem['tournament']>,
    registered = 0,
    now = NOON,
  ) => {
    render({ now, items: [session(1, event, registered)], conventions: [] })
    return actions()
  }
  expect(offered({})).toEqual(['Register'])
  // Late, but not started.
  expect(offered({ startDate: NOON - HOUR })).toEqual(['Register'])
  expect(offered({}, 8)).toEqual(['Full'])
  const queue = { automaticWaitlist: true }
  expect(offered(queue, 6)).toEqual(['Register'])
  expect(offered(queue, 8)).toEqual(['Join waitlist'])
  // The last seats are held for players paying for them.
  expect(offered({ ...queue, queueBusy: true }, 6)).toEqual(['Join waitlist'])
  // The organizer decides, so nobody joins the queue directly.
  const approval = { registrationRequiresApproval: true }
  expect(offered(approval, 6)).toEqual(['Request to register'])
  expect(offered(approval, 8)).toEqual(['Full'])
  expect(offered({ ...queue, ...approval, queueBusy: true }, 8)).toEqual([
    'Request to register',
  ])
  expect(offered(waiting, 0, DAY.opensAt - 1)).toEqual([
    'Registration opens Mar 6, 2027, 12:00 AM UTC',
  ])
  // A line holds more players than one of its sessions.
  expect(offered(waiting, 8)).toEqual(['Join the line'])
  expect(offered(waiting, 500)).toEqual(['Full'])
  expect(offered(waiting, 0, DAY.closesAt + 1)).toEqual(['Registration closed'])
  // Closed by hand, whatever its hours or seats say.
  const closed = { registration: 'closed' as const }
  expect(offered(closed, 8)).toEqual(['Registration closed'])
  expect(offered({ ...waiting, ...closed })).toEqual(['Registration closed'])
  expect(offered({ ...closed, registrationOpensAt: NOON + HOUR })).toEqual([
    'Registration opens Mar 6, 2027, 1:00 PM UTC',
  ])
  for (const unavailable of [
    { inviteOnly: true },
    { lifecycle: 'in_progress' as const },
  ])
    expect(offered(unavailable)).toEqual(['View details'])

  const badges = (
    entry: Partial<NonNullable<Props['conventions']>[number]>,
    now = NOON,
  ) => {
    render({ now, items: [], conventions: [{ ...con, ...entry }] })
    return actions()
  }
  expect(badges({ sales: [sale] })).toEqual([
    'Badges on sale Mar 6, 2027, 1:00 PM UTC',
  ])
  expect(badges({ sales: [sale] }, sale.opensAt)).toEqual(['Register'])
  expect(badges({ sales: [sale] }, sale.closesAt + 1)).toEqual(['View details'])
  expect(badges({ sales: [sale, { closesAt: NOON }] })).toEqual(['Register'])
  const approving = { ...con.convention, registrationRequiresApproval: true }
  expect(
    badges({ convention: approving, sales: [{ closesAt: NOON }] }),
  ).toEqual(['Request to register'])
  expect(badges({ sales: [], registeredCount: 5 })).toEqual(['Sold out'])
  // It has no badge types.
  expect(badges({ sales: [] })).toEqual(['View details'])
  expect(badges({ sales: [sale], registeredCount: 100 })).toEqual(['Sold out'])
  // The action stands in for a status there.
  expect(container.querySelector('td[data-column="status"]')).toBeNull()

  // A convention's own page keeps the status, and can't tell who has entered.
  render({ now: NOON, items: [session(1, {})] })
  expect(actions()).toEqual(['View details'])
  expect(container.querySelector('td[data-column="status"]')).not.toBeNull()
})

test('a public row leads a player already entered to their own view', () => {
  const entered = (
    entryStatus: 'confirmed' | 'pending' | 'waitlisted',
    format: TournamentTableItem['tournament']['format'] = 'draft',
  ) => {
    render({
      now: NOON,
      items: [{ ...session(1, { format }, 8), registration: { entryStatus } }],
    })
    return actions()
  }
  expect(entered('confirmed')).toEqual(['Open my player view'])
  expect(entered('confirmed', 'registration only')).toEqual(['View event'])
  // Neither holds a seat, so the player view would turn them away.
  expect(entered('pending')).toEqual(['View event'])
  expect(entered('waitlisted')).toEqual(['View event'])
  expect(nameCells()).toEqual(['Pod #1Waitlisted'])
  for (const [awaitingReview, label] of [
    [true, 'Pending approval'],
    [undefined, 'Payment needed'],
  ] as const) {
    const registration = { entryStatus: 'pending' as const, awaitingReview }
    render({ now: NOON, items: [{ ...session(1, {}), registration }] })
    expect(nameCells()).toEqual([`Pod #1${label}`])
  }
})

test('a session running late still stands for its series', () => {
  const late = NOON + 60_000
  const nextWeek = session(2, { startDate: NOON + 7 * 24 * HOUR }, 8)
  render({ now: late, items: [session(1, {}, 3), nextWeek] })
  expect(container.textContent).toContain('3/ 8')
  // Once it starts, the next one does.
  render({
    now: late,
    items: [session(1, { lifecycle: 'in_progress' }, 3), nextWeek],
  })
  expect(container.textContent).toContain('8/ 8')
  // So it does once on-demand hours are over, though that was today.
  render({
    now: DAY.closesAt,
    items: [
      session(1, { onDemand: { ...DAY, closesAt: late }, startDate: late }, 3),
      nextWeek,
    ],
  })
  expect(container.textContent).toContain('8/ 8')
})

test('sessions of a series share one row and twirl down in order', () => {
  render({
    now: NOON,
    items: [
      session(1, { startDate: NOON - HOUR, lifecycle: 'completed' }, 8),
      session(4, { startDate: NOON + 3 * HOUR }, 2),
      session(2, { startDate: NOON + HOUR }, 8),
      session(3, { startDate: NOON + 2 * HOUR }, 5),
      item('Later', 'modern', NOON + 4 * HOUR),
      item('Soon', 'modern', NOON + 1.5 * HOUR),
    ],
  })
  // Shown by its next session with room, and sorted by it.
  expect(nameCells()).toEqual(['Soon', 'Pod4 sessions loaded', 'Later'])
  expect(container.textContent).toContain('5/ 8')
  toggle('Expand Pod sessions')
  expect(nameCells()).toEqual([
    'Soon',
    'Pod4 sessions loaded',
    'Pod #1',
    'Pod #2',
    'Pod #3',
    'Pod #4',
    'Later',
  ])
  toggle('Collapse Pod sessions')
  expect(nameCells()).toHaveLength(3)
})

test('a series with nothing left to join shows its latest session', () => {
  render({
    now: NOON,
    items: [
      session(1, { startDate: NOON - 3 * HOUR, lifecycle: 'completed' }, 8),
      session(2, { startDate: NOON - HOUR, lifecycle: 'in_progress' }, 7),
      session(3, { ...waiting, lifecycle: 'cancelled' }, 1),
    ],
  })
  expect(container.textContent).toContain('7/ 8')
})

test('a filter shows, places and sorts a series by the sessions that match it', () => {
  render({
    now: NOON,
    items: [
      session(1, { startDate: NOON + HOUR }, 1),
      session(2, { startDate: NOON + 26 * HOUR }, 6),
      session(3, { startDate: NOON + 27 * HOUR }, 0),
      item('Today', 'modern', NOON + 2 * HOUR),
      item('Tomorrow', 'modern', NOON + 24 * HOUR),
    ],
    search: { from: NOON + 20 * HOUR, to: NOON + 30 * HOUR },
    onSearchChange: vi.fn(),
  })
  expect(nameCells()).toEqual(['Tomorrow', 'Pod2 sessions loaded'])
  expect(container.textContent).toContain('6/ 8')
  expect(container.textContent).not.toContain('1/ 8')
})

test('a list that keeps its own filters still has its toolbar when none match', () => {
  render({ now: NOON, items: [session(1, waiting)] })
  type(searchBox(), 'nothing')
  expect(rowNames()).toEqual(['No tournaments match these filters.'])
  type(searchBox(), 'pod')
  expect(nameCells()).toEqual(['Pod #1'])
})

test('neither a clock tick nor a first group drops the focused control', () => {
  const other = item('Other', 'modern', NOON + 4 * HOUR)
  const first = session(1, { startDate: NOON + HOUR })
  render({ now: NOON, items: [first, other] })
  const header = container.querySelector<HTMLButtonElement>('th button')
  header?.focus()
  render({ now: NOON + 60_000, items: [first, other] })
  render({
    now: NOON + 60_000,
    items: [first, session(2, { startDate: NOON + 2 * HOUR }), other],
  })
  expect(nameCells()).toEqual(['Pod2 sessions loaded', 'Other'])
  expect(header?.isConnected).toBe(true)
  expect(document.activeElement).toBe(header)
})

test('an on-demand event cancelled while waiting still leads its day', () => {
  render({
    now: NOON,
    items: [
      item('Evening', 'modern', NOON + 7 * HOUR),
      session(1, { ...waiting, lifecycle: 'cancelled' }),
    ],
  })
  expect(nameCells()).toEqual(['Pod #1', 'Evening'])
})

test("the date filter finds an on-demand event by any of the viewer's days it touches", () => {
  const filtered = (from: number, to: number) => {
    render({
      now: NOON,
      items: [session(1, waiting)],
      search: { from, to },
      onSearchChange: vi.fn(),
    })
    return nameCells()
  }
  expect(filtered(DAY.opensAt - 12 * HOUR, DAY.opensAt + HOUR)).toEqual([
    'Pod #1',
  ])
  expect(filtered(DAY.closesAt, DAY.closesAt + HOUR)).toEqual(['Pod #1'])
  expect(filtered(DAY.closesAt + 1, DAY.closesAt + HOUR)).toEqual([])
})

test('a series inside a convention twirls down on its own', () => {
  const conventionId = 'con' as Id<'conventions'>
  render({
    now: NOON,
    conventions: [convention(conventionId)],
    items: [
      session(1, { ...waiting, conventionId }, 8),
      session(2, { ...waiting, conventionId }, 3),
    ],
  })
  expect(nameCells()).toEqual(['Con1 event loaded', 'Pod2 sessions loaded'])
  toggle('Expand Pod sessions')
  expect(nameCells()).toEqual([
    'Con1 event loaded',
    'Pod2 sessions loaded',
    'Pod #1',
    'Pod #2',
  ])
})

test('sessions stay with their own convention', () => {
  const conventionId = 'con' as Id<'conventions'>
  render({
    now: NOON,
    conventions: [convention(conventionId)],
    items: [
      session(1, waiting, 8),
      session(2, { ...waiting, conventionId }, 3),
    ],
  })
  expect(nameCells()).toEqual(['Pod #1', 'Con1 event loaded', 'Pod #2'])
})

test("a player's own list keeps each of their seats", () => {
  render({
    variant: 'registered',
    items: [session(1, waiting), session(2, waiting)],
  })
  expect(nameCells()).toHaveLength(2)
})

test("an organizer's list keeps an on-demand event at the head of its day", () => {
  render({
    variant: 'manage',
    items: [
      item('Morning', 'modern', NOON - 2 * HOUR),
      session(1, waiting),
      item('Evening', 'modern', NOON + 7 * HOUR),
    ],
  })
  expect(nameCells()).toEqual(['Pod #1', 'Evening', 'Morning'])
  sortByStart()
  expect(nameCells()).toEqual(['Morning', 'Evening', 'Pod #1'])
  sortByStart()
  expect(nameCells()).toEqual(['Pod #1', 'Evening', 'Morning'])
})

test("sessions open on their series' page of the table", () => {
  render({
    now: NOON,
    items: [
      ...Array.from({ length: 24 }, (_, n) =>
        item(`Event ${n}`, 'modern', NOON + n),
      ),
      session(1, { startDate: NOON + HOUR }),
      session(2, { startDate: NOON + 2 * HOUR }),
      item('Last', 'modern', NOON + 3 * HOUR),
    ],
  })
  expect(nameCells()).toHaveLength(25)
  toggle('Expand Pod sessions')
  expect(nameCells().slice(24)).toEqual([
    'Pod2 sessions loaded',
    'Pod #1',
    'Pod #2',
  ])
  expect(container.textContent).toContain('Page 1 of 2')
})

test('a few folded sessions bring up no page controls', () => {
  render({
    now: NOON,
    items: Array.from({ length: 12 }, (_, n) =>
      session(n + 1, { startDate: NOON + n * HOUR }),
    ),
  })
  expect(nameCells()).toEqual(['Pod12 sessions loaded'])
  expect(container.textContent).not.toContain('Rows per page')
})
