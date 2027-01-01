// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { followingTime } from './add-times-dialog'
import { SessionsCard } from './sessions-card'
import type { Doc } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { Root } from 'react-dom/client'

const state = vi.hoisted(() => ({
  series: {
    name: 'Pod',
    publicCode: 'PDS234',
    repeats: false,
    newest: {},
    repeatHours: null as { opensAt: number; closesAt: number } | null,
    upcoming: [] as Array<object>,
  },
  setRepeats: vi.fn(() => Promise.resolve()),
}))
vi.mock('convex/react', () => ({
  useQuery: () => state.series,
  useMutation: () => state.setRepeats,
}))
vi.mock('@/hooks/use-client-clock', () => ({ useClientClock: () => 1500 }))
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}))

let root: Root
let container: HTMLDivElement
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

function render(
  repeats: boolean,
  onDemand: { opensAt: number; closesAt: number } | undefined = {
    opensAt: 1000,
    closesAt: 2000,
  },
  lifecycle = 'in_progress',
) {
  state.series = {
    ...state.series,
    repeats,
    repeatHours: onDemand,
    newest: { lifecycle },
  }
  act(() =>
    root.render(
      <SessionsCard
        tournament={
          {
            _id: 'session',
            seriesId: 'series',
            lifecycle: 'in_progress',
            onDemand: { opensAt: 1000, closesAt: 2000 },
          } as Doc<'tournaments'>
        }
      />,
    ),
  )
  return container.querySelector<HTMLButtonElement>('#keep-running')
}

test('a session under way can still turn its series on or off', async () => {
  const control = render(false)!
  expect(control.disabled).toBe(false)
  await act(async () => {
    control.click()
    await Promise.resolve()
  })
  expect(state.setRepeats).toHaveBeenCalledWith({
    tournamentId: 'session',
    repeats: true,
  })
})

test('a series has no page to open before it is published', () => {
  render(false, undefined, 'setup')
  expect(container.textContent).toContain('Once published')
  expect(container.querySelector('a')).toBeNull()
})

test('it ends with its day', () => {
  expect(render(true, { opensAt: 100, closesAt: 200 })).toBeNull()
  expect(container.textContent).toContain('Every session of Pod')
})

const HOUR = 3_600_000
const ten = Date.parse('2027-03-06T10:00Z')
const scheduled = {
  _id: 'session',
  name: 'Learn to Play',
  publicCode: 'AAA222',
  lifecycle: 'setup',
  startDate: ten,
  timeZone: 'UTC',
  playerCapacity: 8,
  confirmedRegistrationCount: 0,
}
const renderScheduled = (fields: object = {}) =>
  act(() =>
    root.render(
      <SessionsCard
        tournament={
          { ...scheduled, ...fields } as unknown as Doc<'tournaments'>
        }
      />,
    ),
  )
const button = (name: string) =>
  [...document.querySelectorAll('button')].find(
    ({ textContent }) => textContent.trim() === name,
  )

test('a scheduled event lists its other start times and offers more', async () => {
  state.series = {
    ...state.series,
    repeats: false,
    newest: { lifecycle: 'setup' },
    repeatHours: null,
    upcoming: [
      scheduled,
      {
        ...scheduled,
        _id: 'second',
        name: 'Learn to Play #2',
        startDate: ten + 2 * HOUR,
      },
    ],
  }
  renderScheduled({ seriesId: 'series' })
  const rows = [...container.querySelectorAll('li')].map(
    (row) => row.textContent,
  )
  expect(rows).toHaveLength(2)
  expect(rows[0]).toContain('This session')
  expect(rows[1]).toContain('Learn to Play #2 · 0 of 8 players')
  expect(container.querySelector('#keep-running')).toBeNull()

  // Each new time keeps the gap between the last two.
  state.setRepeats.mockClear()
  act(() => button('Add start times')!.click())
  act(() => button('Another time')!.click())
  const inputs = document.querySelectorAll<HTMLInputElement>(
    'input[type=datetime-local]',
  )
  expect([...inputs].map((input) => input.value)).toEqual([
    '2027-03-06T14:00',
    '2027-03-06T16:00',
  ])
  await act(async () => {
    button('Add 2 sessions')!.click()
    await Promise.resolve()
  })
  // useMutation answers the same mock for every mutation.
  expect(state.setRepeats).toHaveBeenCalledWith({
    tournamentId: 'session',
    startDates: [ten + 4 * HOUR, ten + 6 * HOUR],
  })
})

test('adding the first times keeps the card while its series loads', () => {
  const { series } = state
  renderScheduled()
  const add = button('Add start times')
  state.series = undefined as never
  renderScheduled({ seriesId: 'series' })
  expect(button('Add start times')).toBe(add)
  // It can't offer a next time until the others are known.
  act(() => add!.click())
  expect(document.querySelector('[role=dialog]')).toBeNull()
  state.series = series
})

test('a scheduled session can stop a series whose day is over', () => {
  state.series = {
    ...state.series,
    repeats: true,
    newest: { lifecycle: 'cancelled' },
    repeatHours: { opensAt: 1, closesAt: 2 },
    upcoming: [],
  }
  renderScheduled({ seriesId: 'series' })
  expect(container.querySelector('#keep-running')).not.toBeNull()
  expect(button('Add start times')).toBeUndefined()
})

test('a scheduled session offers no times while an on-demand one waits', () => {
  const day = { opensAt: 1000, closesAt: 2000 }
  state.series = {
    ...state.series,
    repeats: false,
    newest: { lifecycle: 'upcoming', registration: 'open' },
    repeatHours: day,
    upcoming: [scheduled, { ...scheduled, _id: 'waiting', onDemand: day }],
  }
  renderScheduled({ seriesId: 'series' })
  expect(button('Add start times')).toBeUndefined()
  expect(container.querySelector('#keep-running')).toBeNull()
})

test('an event without a series can be repeated until it is cancelled', () => {
  renderScheduled()
  expect(container.textContent).toContain('Run this event again')
  expect(button('Add start times')).toBeDefined()
  renderScheduled({ lifecycle: 'cancelled' })
  expect(container.textContent).toBe('')
})

test('a time follows on only when there is a gap to keep', () => {
  expect(followingTime(['2027-03-06T10:00'])).toBe('')
  expect(followingTime(['2027-03-06T10:00', ''])).toBe('')
  expect(followingTime(['2027-03-06T10:00', '2027-03-06T10:00'])).toBe('')
  expect(followingTime(['2027-03-06T10:00', '20277-03-06T10:00'])).toBe('')
  expect(followingTime(['2027-03-06T22:00', '2027-03-07T00:30'])).toBe(
    '2027-03-07T03:00',
  )
})
