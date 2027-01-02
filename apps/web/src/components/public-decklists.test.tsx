// @vitest-environment jsdom
import { getFunctionName } from 'convex/server'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { CurrentMatchCard } from './player-controller/current-match-card'
import { DecklistPage } from './player-controller/decklist/decklist-page'
import { PublicDecklists } from './public-decklists'
import type { MyActiveMatch } from '@paper-pairings/core'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import type * as Convex from 'convex/react'
import type * as Router from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { unmountDialogRoot } from '@/test/unmount-dialog-root'

const { query, access, saved, mutate, previous } = vi.hoisted(() => ({
  query: vi.fn(),
  access: vi.fn(),
  saved: vi.fn(),
  mutate: vi.fn(),
  previous: vi.fn(),
}))
vi.mock('./player-controller/use-player-tournament-access', () => ({
  usePlayerTournamentAccess: access,
}))
vi.mock(import('@paper-pairings/core'), async (original) => ({
  ...(await original()),
  useMyDecklist: saved,
  usePreviousDecklists: previous,
}))
vi.mock('@paper-pairings/core/card-catalog', () => ({
  useCardCatalog: () => null,
}))
vi.mock('@/components/shared/site-shell', () => ({
  SiteShell: ({ children }: { children: ReactNode }) => <>{children}</>,
  SiteShellBackLink: () => null,
}))
vi.mock('./player-controller/decklist/card-search-input', () => ({
  CardSearchInput: () => null,
}))
vi.mock('convex/react', async (original) => ({
  ...(await original<typeof Convex>()),
  useQuery: query,
  useMutation: () => mutate,
}))
vi.mock('@tanstack/react-router', async (original) => ({
  ...(await original<typeof Router>()),
  useBlocker: vi.fn(),
  Link: ({
    children,
    search,
  }: {
    children: ReactNode
    search: Record<string, string>
  }) => <a href={'?' + new URLSearchParams(search)}>{children}</a>,
}))

let root: ReturnType<typeof createRoot>
const event = { publicCode: 'ABC123', inviteCode: 'invite' }
function show(code?: string) {
  act(() =>
    root.render(
      <PublicDecklists
        {...event}
        selection={code ? { code, select: vi.fn() } : undefined}
      />,
    ),
  )
}
function click(label: string) {
  const button = [...document.querySelectorAll('button')].find(
    (item) => item.textContent.trim() === label,
  )
  if (!button) throw new Error('Missing ' + label)
  act(() => button.click())
}

function type(value: string) {
  const input = document.querySelector('input')!
  act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers()
  root = createRoot(document.body.appendChild(document.createElement('div')))
  query.mockReset().mockImplementation((_, args) => {
    if (args === 'skip') return undefined
    if (args.code)
      return {
        name: 'Alex',
        maindeck: [
          { name: 'Island', quantity: 58 },
          { name: 'Forest', quantity: 2 },
        ],
        sideboard: [{ name: 'Keruga, the Macrosage', quantity: 1 }],
        companion: 'Keruga, the Macrosage',
      }
    return [{ code: 'key', name: 'Alex' }]
  })
})
afterEach(async () => {
  await unmountDialogRoot(root)
  document.body.replaceChildren()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

test('typing or a page update does not draw the names again', () => {
  let drawn = 0
  const players = [
    {
      code: 'key',
      get name() {
        drawn++
        return 'Alex'
      },
    },
  ]
  query.mockImplementation((_, args) => (args === 'skip' ? undefined : players))
  show()
  click('Decklists')
  expect(drawn).toBeGreaterThan(0)
  drawn = 0
  type('A')
  type('Al')
  show()
  expect(drawn).toBe(0)
})

test('search and detail retain the invite, announce totals and restore search focus', () => {
  show()
  expect(query).not.toHaveBeenCalled()
  click('Decklists')
  expect(document.activeElement).toBe(document.querySelector('input'))
  type('Alex')
  expect(document.querySelector('[role=status]')?.textContent).toBe(
    '1 decklist',
  )
  act(() => vi.advanceTimersByTime(200))
  expect(query).toHaveBeenCalledWith(expect.anything(), {
    ...event,
    search: 'Alex',
  })
  click('Alex')
  expect(query).toHaveBeenCalledWith(expect.anything(), {
    ...event,
    code: 'key',
  })
  expect(document.querySelector('[role=status]')?.textContent).toBe('Alex')
  expect(document.body.textContent).toContain('Maindeck 60')
  expect(document.body.textContent).toContain('Sideboard 1')
  expect(document.body.textContent).toContain(
    'Keruga, the Macrosage · 1 declared Companion',
  )
  expect(document.querySelector('a')?.href).toContain('decklist=key')
  click('All players')
  expect(document.querySelector('input')?.value).toBe('Alex')
  expect(document.activeElement).toBe(document.querySelector('input'))
  click('Close')
  act(() => vi.runOnlyPendingTimers())
  expect(document.activeElement?.textContent.trim()).toBe('Decklists')
})

test('a direct link subscribes only to the selected list and removes refused data immediately', () => {
  show('key')
  expect(query.mock.calls.map(([, args]) => args)).toEqual([
    'skip',
    { ...event, code: 'key' },
  ])
  expect(document.body.textContent).toContain('Island')
  query.mockImplementation((_, args) => (args === 'skip' ? undefined : null))
  show('key')
  expect(document.body.textContent).toContain('This decklist is unavailable.')
  expect(document.body.textContent).not.toContain('Island')
  expect(document.querySelector('a')).toBeNull()
})

test('the event page clears the direct selection on return and close, and replaces it for a new player', () => {
  const select = vi.fn()
  function render(code?: string) {
    act(() =>
      root.render(<PublicDecklists {...event} selection={{ code, select }} />),
    )
  }
  render('first')
  click('All players')
  expect(select).toHaveBeenLastCalledWith(undefined)
  render()
  click('Alex')
  expect(select).toHaveBeenLastCalledWith('key')
  render('key')
  expect(document.querySelector('a')?.href).toContain('decklist=key')
  click('Close')
  expect(select).toHaveBeenLastCalledWith(undefined)
  render()
  expect(document.querySelector('[role=dialog]')).toBeNull()
})

test('changing seats clears a copied draft and hides stale subscription results', () => {
  previous.mockReturnValue({
    selected: { id: 'older', label: 'Earlier Cup' },
    source: {
      deckName: 'Private title',
      maindeck: [{ name: 'Swamp', quantity: 60 }],
      sideboard: [],
    },
  })
  function render(seat: string, resultSeat: string) {
    access.mockReturnValue({
      state: 'ready',
      registration: { _id: seat },
      event: {
        tournament: { _id: 'event', name: 'Cup', decklistRequired: true },
        publication: {},
      },
    })
    saved.mockReturnValue({
      registrationId: resultSeat,
      revision: 0,
      format: 'standard',
      enforceDecklistLegality: true,
      dataVersion: 'unavailable',
      check: null,
      submissionOpen: true,
      decklist: null,
    })
    act(() => root.render(<DecklistPage publicCode={event.publicCode} />))
  }
  render('first', 'first')
  click('Use a previous decklist')
  click('Copy to draft')
  expect(document.body.textContent).toContain('Swamp')
  render('second', 'first')
  expect(document.body.textContent).not.toContain('Swamp')
  render('second', 'second')
  expect(document.body.textContent).not.toContain('Swamp')
  expect(document.querySelector('input')?.value).toBe('')
  expect(mutate).not.toHaveBeenCalled()
})

test('the web editor preserves a private draft while reading another list and through rewind', () => {
  function render(started: boolean) {
    access.mockReturnValue({
      state: 'ready',
      registration: { _id: 'registration' },
      event: {
        tournament: {
          _id: 'event',
          name: 'Cup',
          decklistRequired: true,
          lifecycle: started ? 'in_progress' : 'upcoming',
        },
        publication: {
          decklists: { canView: started, timing: 'start', audience: 'event' },
        },
      },
    })
    saved.mockReturnValue({
      registrationId: 'registration',
      revision: 1,
      format: 'standard',
      enforceDecklistLegality: true,
      dataVersion: 'unavailable',
      check: null,
      submissionOpen: !started,
      decklist: { maindeck: [{ name: 'Forest', quantity: 60 }], sideboard: [] },
    })
    act(() => root.render(<DecklistPage publicCode={event.publicCode} />))
  }
  render(false)
  act(() =>
    document
      .querySelector<HTMLButtonElement>('[aria-label="Add one Forest"]')!
      .click(),
  )
  render(true)
  click('Decklists')
  click('Alex')
  expect(document.querySelector('[role=dialog]')?.textContent).toContain(
    'Island',
  )
  render(false)
  expect(document.querySelector('[role=dialog]')).toBeNull()
  expect(document.body.textContent).toContain('61')
  expect(mutate).not.toHaveBeenCalled()
})

test('the current match opens only the opponent subscription and discards replaced or revoked data', () => {
  const label = 'View opponent’s decklist'
  function render(id: string, token?: string, live = true) {
    const current = {
      kind: 'match',
      tournament: { lifecycle: 'in_progress' },
      myRegistrationId: 'me',
      myRegistrationStatus: 'active',
      round: { roundName: 'Round 1' },
      match: { _id: id, matchStatus: 'upcoming', tableNumber: 2, bestOf: 3 },
      me: { isBye: false },
      opponent: {
        name: 'Alex',
        decklist: token ? { matchId: id, token } : undefined,
      },
    } as MyActiveMatch
    act(() =>
      root.render(
        <CurrentMatchCard
          live={live}
          tournamentId={'event' as Id<'tournaments'>}
          currentMatch={current}
        />,
      ),
    )
  }
  const companion = 'Keruga, the Macrosage'
  const deck = (name: string, declared = false) => ({
    name: 'Alex',
    maindeck: [{ name, quantity: 60 }],
    sideboard: [{ name: companion, quantity: 2 }],
    companion: declared ? companion : undefined,
  })
  query.mockReturnValue(deck('Island', true))
  render('m')
  expect(document.body.textContent).not.toContain(label)
  render('m', 'first')
  expect(query).not.toHaveBeenCalled()
  click(label)
  expect(
    query.mock.calls.map(([ref, args]) => [getFunctionName(ref), args]),
  ).toEqual([
    [
      'tournaments/player:getOpponentDecklist',
      { matchId: 'm', token: 'first' },
    ],
  ])
  expect(document.body.textContent).toContain('Island')
  expect(document.body.textContent).toContain(companion)
  expect(document.body.textContent.match(/1 declared Companion/g)).toHaveLength(
    1,
  )
  expect(document.body.textContent).toContain('Sideboard 2')
  expect(document.body.textContent).not.toContain('All players')
  expect(document.querySelector('a')).toBeNull()
  query.mockReturnValue(deck('Forest'))
  render('m', 'first')
  expect(document.body.textContent).toContain('Forest')
  expect(document.body.textContent).toContain(companion)
  expect(document.body.textContent).not.toContain('declared Companion')
  expect(document.body.textContent).not.toContain('Island')
  query.mockReturnValue(null)
  render('m', 'first')
  expect(document.body.textContent).toContain('This decklist is unavailable.')
  expect(document.body.textContent).not.toContain(companion)
  expect(document.body.textContent).not.toContain('Forest')
  render('replacement', 'second')
  expect(document.querySelector('[role=dialog]')).toBeNull()
  query.mockReturnValue(deck('Forest'))
  click(label)
  render('replacement', 'second', false)
  expect(document.body.textContent).not.toContain('Forest')
  expect(document.body.textContent).not.toContain(label)
  render('replacement', 'second')
  expect(document.querySelector('[role=dialog]')).toBeNull()
  click(label)
  render('replacement')
  expect(document.body.textContent).not.toContain('Forest')
  expect(document.body.textContent).toContain('Report result')
})
