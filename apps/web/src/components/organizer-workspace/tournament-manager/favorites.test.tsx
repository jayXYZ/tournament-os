// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { getFunctionName } from 'convex/server'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { RegistrationsView } from './registrations-view'
import { StandingsView } from './standings-view'
import { PairingsTable } from './pairings/pairings-table'
import type {
  Doc,
  Id,
} from '@paper-pairings/backend/convex/_generated/dataModel'

const db = vi.hoisted(() => ({
  page: vi.fn(),
  save: vi.fn(),
  ids: ['south-27', 'bye'],
  search: vi.fn(),
}))
vi.mock('convex/react', () => ({
  useMutation: () => db.save,
  useConvex: () => ({}),
  usePaginatedQuery: db.page,
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    if (args === 'skip') return undefined
    switch (getFunctionName(ref).split(':')[1]) {
      case 'roundFavorites':
        return db.ids
      case 'searchRegistrations':
        return db.search(args)
      case 'getTournamentSetup':
        return { tournament: { lifecycle: 'in_progress' } }
      case 'getPairingsBoard':
        return {
          phases: [
            {
              phase: { phaseOrder: 1 },
              rounds: [{ _id: 'round', roundStatus: 'completed' }],
            },
          ],
        }
      case 'listRoundStandings':
        return standings
      case 'listRoundPairings':
        return pairings
    }
  },
}))
vi.mock('./printing/round-print-dialog', () => ({
  RoundPrintDialog: () => null,
}))
vi.mock('@tanstack/react-router', () => ({ Link: 'a' }))

const tournamentId = 'event' as Id<'tournaments'>
const roundId = 'round' as Id<'tournamentRounds'>
const standings = Array.from({ length: 30 }, (_, i) => ({
  standing: {
    rank: i + 1,
    playerId: 'south-' + (i + 1),
    matchPoints: 3,
    matchWins: 1,
    matchLosses: 0,
    matchDraws: 0,
    opponentMatchWinPct: 0.5,
    gameWinPct: 1,
    opponentGameWinPct: 0.5,
  },
  playerName: 'South ' + (i + 1),
  registrationStatus: i === 26 ? 'dropped' : 'active',
}))
const matches = standings.map(
  ({ standing: { rank, playerId }, playerName }) => ({
    match: {
      _id: 'm' + rank,
      matchStatus: 'upcoming',
      tableNumber: rank,
      tournamentRoundId: roundId,
    },
    players: [
      { playerName: 'North ' + rank, playerId: 'north-' + rank },
      { playerName, playerId },
    ],
  }),
)
const pairings = [
  ...matches,
  {
    match: {
      _id: 'bye-match',
      matchStatus: 'completed',
      tournamentRoundId: roundId,
    },
    players: [{ playerName: 'Solo', playerId: 'bye', isBye: true }],
  },
]
const row = {
  registration: {
    _id: 'seat',
    tournamentId,
    participantId: 'participant',
    entryStatus: 'confirmed',
    participationStatus: 'active',
    fixedTable: 8,
  },
  favoriteMembershipId: 'member',
  favorite: true,
  playerName: 'Alex',
  canSetFixedTable: true,
  nameEffect: null,
  disqualifyEffect: null,
  approveEffect: null,
  rejectEffect: null,
  waitlistEffect: null,
  dropEffect: 'drop',
  dropToken: 'token',
}
let host: HTMLDivElement
let root: ReturnType<typeof createRoot>
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  db.save.mockReset().mockResolvedValue(null)
  db.page.mockReset()
  db.search.mockReset()
})
afterEach(async () => {
  await act(() => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})
function button(name: string) {
  return Array.from(host.querySelectorAll('button')).find(
    (node) => node.textContent.trim() === name,
  )!
}
function toggle() {
  return act(() => button('My favorites').click())
}
function search(text: string) {
  return act(() => {
    const box = host.querySelector<HTMLInputElement>('input[type=search]')!
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(box, text)
    box.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
const body = () => host.querySelector('tbody')!

test('a late-page favorite keeps its rank, status and search when the filter clears', async () => {
  await act(() =>
    root.render(
      <StandingsView tournamentId={tournamentId} roundSelection={{}} />,
    ),
  )
  expect(body().textContent).not.toContain('South 27')
  await toggle()
  expect(button('My favorites').getAttribute('aria-pressed')).toBe('true')
  expect(body().rows).toHaveLength(1)
  expect(body().rows[0].cells[0].textContent).toBe('27')
  expect(body().textContent).toContain('South 27')
  expect(body().textContent).toContain('Dropped')
  await search('South 20')
  expect(body().textContent).toContain('No favorites match')
  await toggle()
  expect(body().rows).toHaveLength(1)
  expect(body().textContent).toContain('South 20')
})

test('filter keeps byes, opponents and the full held table swap choices', async () => {
  await act(() =>
    root.render(
      <PairingsTable
        roundId={roundId}
        bestOf={3}
        allowDraws
        canEditPairings
        canEnterResults
        isPublishedLiveRound={false}
        heldRevision={7}
      />,
    ),
  )
  await toggle()
  expect(body().rows).toHaveLength(2)
  expect(body().textContent).toContain('Solo')
  expect(body().textContent).toContain('Bye')
  expect(body().textContent).toContain('North 27')
  expect(body().textContent).toContain('South 27')
  expect(body().querySelectorAll('[aria-label="My favorite"]')).toHaveLength(2)
  await search('North 27')
  expect(body().rows).toHaveLength(1)
  await act(() => button('Change table').click())
  const dialog = document.querySelector('[role=dialog]')!
  const [from, to] = dialog.querySelectorAll('input')
  for (const [box, text] of [
    [from, '27'],
    [to, '1'],
  ] as const) {
    await act(() => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!.call(box, text)
      box.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }
  expect(dialog.textContent).toContain('North 1 vs South 1')
  expect(dialog.textContent).toContain('North 27 vs South 27')
})

function registrations() {
  return act(() =>
    root.render(
      <RegistrationsView
        tournament={
          {
            _id: tournamentId,
            format: 'standard',
            lifecycle: 'in_progress',
          } as Doc<'tournaments'>
        }
        filter="active"
        setFilter={vi.fn()}
      />,
    ),
  )
}
test('the roster sends guarded writes and skips empty favorite windows without leaving search', async () => {
  const loadMore = vi.fn()
  db.page.mockReturnValue({ status: 'Exhausted', results: [row], loadMore })
  await registrations()
  const star = host.querySelector<HTMLButtonElement>(
    'button[aria-label="Favorite Alex"]',
  )!
  expect(star.getAttribute('aria-pressed')).toBe('true')
  await act(() => star.click())
  expect(db.save).toHaveBeenCalledExactlyOnceWith({
    tournamentId,
    registrationId: 'seat',
    expectedParticipantId: 'participant',
    expectedMembershipId: 'member',
    favorite: false,
  })
  db.page.mockReturnValue({ status: 'CanLoadMore', results: [], loadMore })
  await toggle()
  expect(loadMore).toHaveBeenCalledWith(100)
  expect(body().textContent).toContain('Loading registrations')
  await search('Alex')
  expect(db.search).not.toHaveBeenCalled()
  expect(db.page.mock.lastCall?.[1]).toMatchObject({
    filter: 'active',
    favorites: { search: 'Alex' },
  })
  db.page.mockReturnValue({ status: 'Exhausted', results: [row], loadMore })
  await registrations()
  expect(body().textContent).toContain('Fixed table 8')
  const remove = host.querySelector<HTMLButtonElement>(
    'button[aria-label="Favorite Alex"]',
  )!
  remove.focus()
  await act(() => remove.click())
  expect(document.activeElement).toBe(button('My favorites'))
  const manage = host.querySelector<HTMLButtonElement>(
    '[aria-label="Manage Alex"]',
  )!
  await act(() => {
    manage.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    )
  })
  const items = Array.from(
    document.querySelectorAll('[role=menuitem]'),
    (item) => item.textContent,
  )
  expect(items).toContain('Edit fixed table')
  expect(items.join(' ')).toMatch(/Drop/)
})
test('pending search results cannot change favorites and clearing does not reuse another filter’s results', async () => {
  db.page.mockReturnValue({ status: 'Exhausted', results: [row] })
  db.search.mockReturnValue([row])
  await registrations()
  await search('A')
  db.search.mockReturnValue(undefined)
  await search('Al')
  expect(
    host.querySelector<HTMLButtonElement>('button[aria-label="Favorite Alex"]')!
      .disabled,
  ).toBe(true)
  db.page.mockReturnValue({ status: 'Exhausted', results: [] })
  await toggle()
  expect(body().textContent).toContain('No favorites match')
  db.page.mockReturnValue({ status: 'Exhausted', results: [row] })
  await toggle()
  expect(body().textContent).toContain('Searching registrations')
  expect(body().textContent).not.toContain('Alex')
})

test('an account change hides cached search stars while the next query loads', async () => {
  db.page.mockReturnValue({ status: 'Exhausted', results: [row] })
  db.search.mockReturnValue([row])
  await registrations()
  await search('A')
  db.search.mockReturnValue(undefined)
  await search('Al')
  const star = () => host.querySelector('button[aria-label="Favorite Alex"]')
  expect(star()?.getAttribute('aria-pressed')).toBe('true')
  const other = { ...row, favoriteMembershipId: 'other', favorite: false }
  for (const results of [[], [other]]) {
    db.page.mockReturnValue({ status: 'Exhausted', results })
    await registrations()
    expect(star()).toBeNull()
    expect(body().textContent).toContain('Searching registrations')
  }
  db.search.mockReturnValue([other])
  await registrations()
  expect(star()?.getAttribute('aria-pressed')).toBe('false')
})
