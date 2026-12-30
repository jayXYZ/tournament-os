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
      lifecycle: 'registration',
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
  const props = { search, onSearchChange, publicView: 'open' as const }
  render({
    ...props,
    items: [],
    paging: { status: 'LoadingFirstPage', loadMore },
  })
  expect(container.textContent).toContain('Searching events')
  const input = searchBox()
  input.focus()
  render({ ...props, items: [], paging: { status: 'Exhausted', loadMore } })
  expect(document.activeElement).toBe(input)
  expect(container.textContent).toContain('No events are open')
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

test('sends a player to their seat once the first draft is under way', () => {
  const [, event] = items
  const drafting = {
    ...event,
    registration: { entryStatus: 'confirmed' as const },
    tournament: { ...event.tournament, draftStarted: true as const },
  }
  render({ variant: 'registered', items: [event] })
  expect(container.textContent).toContain('Open for registration')
  expect(container.textContent).toContain('View event')
  render({ variant: 'registered', items: [drafting] })
  expect(container.textContent).toContain('Draft underway')
  expect(container.textContent).toContain('Open my player view')
  render({
    variant: 'registered',
    items: [{ ...drafting, registration: { entryStatus: 'pending' } }],
  })
  expect(container.textContent).toContain('View event')
})
