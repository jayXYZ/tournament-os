// @vitest-environment jsdom
import { act } from 'react'
import { htmlTreeAsString } from '@sentry/browser-utils'
import { createRoot } from 'react-dom/client'
import { getFunctionName } from 'convex/server'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { RegistrationsView } from './registrations-view'
import { StandingsView } from './standings-view'
import { PairingsTable } from './pairings/pairings-table'
import { PlayerDialogProvider } from './player/player-dialog'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { ManagedTournament } from '@/components/organizer-workspace/managed-event'
import { clientBreadcrumb } from '@/lib/client-breadcrumb'

const db = vi.hoisted(() => ({
  page: vi.fn(),
  save: vi.fn(),
  ids: ['south-27', 'bye'],
  search: vi.fn(),
}))
vi.mock('convex/react', async () => {
  const { queriesThrough } = await import('@/test/queries-through')
  const mock = {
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
            tournament: { lifecycle: 'in_progress', reviewStandings: true },
            field: {
              active: 1,
              confirmed: 1,
              dropped: 0,
              eliminated: 0,
              disqualified: 0,
            },
            playersAwaitingDetails: [],
            phases: [
              {
                phase: { phaseOrder: 1 },
                timeline: { startRoundNumber: 1, plannedRoundCount: 1 },
                rounds: [
                  {
                    _id: 'round',
                    roundStatus: 'completed',
                    roundNumber: 1,
                    standingsRelease: approved ? { final: false } : undefined,
                  },
                ],
              },
            ],
          }
        case 'previewStandings':
          return approved ? null : { token: 'held' }
        case 'listRoundStandings':
          return currentStandings
        case 'listRoundPairings':
          return currentPairings
        case 'listRoundPlayerLabels':
          return []
      }
    },
  }
  return { ...mock, useQueries: queriesThrough(mock.useQuery) }
})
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
let currentStandings = standings
let currentPairings = pairings
let approved = false
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  currentStandings = standings
  currentPairings = pairings
  approved = false
  db.ids = ['south-27', 'bye']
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
      <StandingsView
        onRoundSelectionChange={vi.fn()}
        publicCode="T"
        tournamentId={tournamentId}
        roundSelection={{}}
      />,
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

test('browse ranks follows live favorites across pages, renames and approval', async () => {
  const render = () =>
    act(() =>
      root.render(
        <StandingsView
          onRoundSelectionChange={vi.fn()}
          publicCode="T"
          tournamentId={tournamentId}
          roundSelection={{}}
        />,
      ),
    )
  db.ids = standings.slice(1).map((entry) => entry.standing.playerId)
  await render()
  await toggle()
  await search('South')
  expect(body().rows).toHaveLength(25)
  await act(() => button('Browse ranks').click())
  const dialog = document.querySelector('[role=dialog]')!
  const ranks = () => [
    ...dialog.querySelectorAll<HTMLButtonElement>('ol li button'),
  ]
  const expectFocus = (rank: number) => {
    const stops = ranks().filter((node) => node.tabIndex === 0)
    expect(stops).toHaveLength(1)
    expect(document.activeElement).toBe(stops[0])
    expect(stops[0].textContent).toMatch(new RegExp('^Rank ' + rank + 'South '))
    expect(stops[0].hasAttribute('aria-label')).toBe(false)
  }
  const press = (key: string) =>
    act(() => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key, bubbles: true }),
      )
    })
  expect(ranks()).toHaveLength(29)
  await act(() => ranks()[0].focus())
  expectFocus(2)
  await press('End')
  expectFocus(30)
  await press('PageUp')
  expectFocus(20)
  await act(() => ranks()[18].click())
  currentStandings = standings.map((entry) =>
    entry.standing.rank === 20
      ? { ...entry, playerName: 'South renamed' }
      : entry,
  )
  approved = true
  await render()
  expect(host.textContent).toContain('Last release after round 1')
  expectFocus(20)
  expect(document.activeElement?.textContent).toContain('South renamed')
  expect(document.activeElement?.getAttribute('aria-expanded')).toBe('true')
  // Dropping an earlier favorite must not move focus off a surviving rank.
  db.ids = ['south-4', 'south-20', 'south-27', 'south-30']
  await render()
  expectFocus(20)
  db.ids = ['south-2', ...db.ids]
  await render()
  expectFocus(20)
  await press('ArrowDown')
  expectFocus(27)
  db.ids = ['south-4', 'south-20', 'south-30']
  await render()
  expectFocus(30)
  db.ids = ['south-4', 'south-20']
  await render()
  expectFocus(20)
  currentStandings = standings.map((entry) =>
    entry.standing.rank === 20
      ? { ...entry, playerName: 'Outside search' }
      : entry,
  )
  await render()
  expectFocus(4)
  db.ids = []
  await render()
  expect(ranks()).toHaveLength(0)
  expect(dialog.textContent).toContain('No favorites match')
  expect(dialog.contains(document.activeElement)).toBe(true)
  expect(document.activeElement).toBe(dialog.querySelector('[role=status]'))
  db.ids = ['south-4']
  await render()
  expectFocus(4)
  // A live results update can remove the entire ranked field, leaving
  // the organizer's favorites unchanged.
  currentStandings = []
  await render()
  expect(dialog.isConnected).toBe(true)
  expect(dialog.querySelector('[role=status]')?.textContent).toContain(
    'No players hold a placement',
  )
  expect(document.activeElement).toBe(dialog.querySelector('[role=status]'))
  currentStandings = standings
  await render()
  expectFocus(4)
  expect(db.save).not.toHaveBeenCalled()
})

test('filter keeps byes, opponents and the full held table swap choices', async () => {
  const render = (revision: number) =>
    act(() =>
      root.render(
        <PairingsTable
          tournamentId={tournamentId}
          roundId={roundId}
          matchSlices={1}
          bestOf={3}
          allowDraws
          canEditPairings
          canEnterResults
          isPublishedLiveRound={false}
          heldRevision={revision}
        />,
      ),
    )
  await render(7)
  await toggle()
  expect(body().rows).toHaveLength(2)
  expect(body().textContent).toContain('Solo')
  expect(body().textContent).toContain('Bye')
  expect(body().textContent).toContain('North 27')
  expect(body().textContent).toContain('South 27')
  const marks = body().querySelectorAll('[aria-label="My favorite"]')
  expect(marks).toHaveLength(2)
  for (const mark of marks) {
    expect(htmlTreeAsString(mark, { maxStringLength: 1000 })).not.toMatch(
      /favorite/i,
    )
  }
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
  currentPairings = pairings.map((pairing) =>
    pairing.match._id === 'm27'
      ? { ...pairing, match: { ...pairing.match, tableNumber: 40 } }
      : pairing,
  )
  await render(8)
  expect(dialog.textContent).toContain('Pairings changed')
  expect(from.disabled && to.disabled).toBe(true)
  expect(body().rows[0].cells[0].textContent).toContain('40')
  expect(body().textContent).toContain('North 27')
  expect(body().textContent).toContain('South 27')
  expect(db.save).not.toHaveBeenCalled()
})

function registrations() {
  return act(() =>
    root.render(
      <PlayerDialogProvider>
        <RegistrationsView
          tournament={
            {
              publicCode: 'ABC123',
              _id: tournamentId,
              format: 'standard',
              lifecycle: 'in_progress',
            } as ManagedTournament
          }
          filter="active"
          setFilter={vi.fn()}
        />
      </PlayerDialogProvider>,
    ),
  )
}

test('same-name favorite buttons use the registration reference for voice control', async () => {
  db.page.mockReturnValue({
    status: 'Exhausted',
    results: [
      row,
      {
        ...row,
        registration: {
          ...row.registration,
          _id: 'differentSeat',
          participantId: 'other',
        },
      },
    ],
  })
  await registrations()
  expect(host.querySelector('[aria-label="Favorite Alex #seat"]')).toBeTruthy()
  expect(
    host.querySelector('[aria-label="Favorite Alex #differen"]'),
  ).toBeTruthy()
})

test('monitoring omits favorite interactions and keeps accessible player labels', async () => {
  const name = 'private@example.test'
  db.page.mockReturnValue({
    status: 'Exhausted',
    results: [{ ...row, playerName: name }],
  })
  await registrations()
  const star = host.querySelector(
    `button[aria-label="Favorite ${name} #seat"]`,
  )!
  const manage = host.querySelector(`button[aria-label="Manage ${name}"]`)!
  // Performance traces serialize the interaction separately from breadcrumbs.
  for (const control of [star, manage, button('My favorites')]) {
    for (const target of [control, control.querySelector('svg')!]) {
      const trace = htmlTreeAsString(target, { maxStringLength: 1000 })
      expect(trace).not.toMatch(/favorite|private@example|#seat/i)
      expect(trace).toContain('Control')
    }
  }
  const crumb = {
    category: 'ui.click',
    message: `button[aria-label="Favorite ${name} #seat"][title="Remove from my favorites"]`,
  }
  const click = new MouseEvent('click', { bubbles: true })
  await act(() => {
    star.querySelector('svg')!.dispatchEvent(click)
  })
  expect(clientBreadcrumb(crumb, { event: click })).toBeNull()
  expect(clientBreadcrumb(crumb, { event: star })).toBeNull()
  expect(clientBreadcrumb(crumb, { event: manage })).toBeNull()
  expect(clientBreadcrumb(crumb, { event: button('My favorites') })).toBeNull()
  expect(clientBreadcrumb(crumb)).toBeNull()
  const ordinary = { category: 'ui.click', message: 'button' }
  expect(
    clientBreadcrumb(ordinary, { event: document.createElement('button') }),
  ).toBe(ordinary)
  expect(
    clientBreadcrumb({
      category: 'navigation',
      data: { to: '/invitation#private' },
    }),
  ).toBeNull()
})

test('the roster sends guarded writes and skips empty favorite windows without leaving search', async () => {
  const loadMore = vi.fn()
  db.page.mockReturnValue({ status: 'Exhausted', results: [row], loadMore })
  await registrations()
  const star = host.querySelector<HTMLButtonElement>(
    'button[aria-label="Favorite Alex #seat"]',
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
    'button[aria-label="Favorite Alex #seat"]',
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
    host.querySelector<HTMLButtonElement>(
      'button[aria-label="Favorite Alex #seat"]',
    )!.disabled,
  ).toBe(true)
  db.page.mockReturnValue({ status: 'Exhausted', results: [] })
  await toggle()
  expect(body().textContent).toContain('No favorites match')
  db.page.mockReturnValue({ status: 'Exhausted', results: [row] })
  await toggle()
  expect(body().textContent).toContain('Searching registrations')
  expect(body().textContent).not.toContain('Alex')
})

test('a name left over from the previous search cannot open that player', async () => {
  db.page.mockReturnValue({ status: 'Exhausted', results: [row] })
  db.search.mockReturnValue([row])
  await registrations()
  await search('A')
  expect(button('Alex').disabled).toBe(false)
  db.search.mockReturnValue(undefined)
  await search('Al')
  expect(button('Alex').disabled).toBe(true)
  await act(() => button('Alex').click())
  expect(document.querySelector('[role=dialog]')).toBeNull()
})

test('an account change hides cached search stars while the next query loads', async () => {
  db.page.mockReturnValue({ status: 'Exhausted', results: [row] })
  db.search.mockReturnValue([row])
  await registrations()
  await search('A')
  db.search.mockReturnValue(undefined)
  await search('Al')
  const star = () =>
    host.querySelector('button[aria-label="Favorite Alex #seat"]')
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
