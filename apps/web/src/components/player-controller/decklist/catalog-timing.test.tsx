// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { getFunctionName } from 'convex/server'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { checkDecklist } from '@paper-pairings/shared/decklist-legality'
import { reviewAfter } from '@paper-pairings/shared/decklist-coverage'
import { fixtureCatalog } from '../../../../../../packages/shared/src/decklist.fixture'
import { DecklistPage } from './decklist-page'
import { LocalDeckPreview } from './paste-list'
import type { ReactNode } from 'react'
import type { FunctionReference } from 'convex/server'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import {
  DecklistReview,
  FlaggedDecklists,
} from '@/components/organizer-workspace/tournament-manager/decklist-review'
import { DeckCheckDialog } from '@/components/organizer-workspace/tournament-manager/pairings/deck-check-dialog'
import { DecklistPolicyField } from '@/components/organizer-workspace/decklist-policy'
import { unmountDialogRoot } from '@/test/unmount-dialog-root'

// The web screens run with the real core hooks over a small stand-in for the
// server. Like the real queries, it judges a list only by the `now` argument,
// so a verdict changes on screen only if the client asks again at the boundary.
const db = vi.hoisted(() => ({
  published: true,
  deadline: 0,
  reads: [] as Array<{ name: string; now?: number }>,
  mutate: vi.fn(),
}))
const released = fixtureCatalog.updatedAt
const expires = released + reviewAfter
const minuteOf = (at: number) => Math.floor(at / 60_000) * 60_000
const policy = { format: 'standard' as const, enforceDecklistLegality: true }
const list = {
  _id: 'd1',
  tournamentId: 't1',
  registrationId: 'r1',
  maindeck: [{ name: 'Island', quantity: 60 }],
  sideboard: [{ name: 'Badgermole Cub', quantity: 1 }],
  verdict: { ...policy, revision: 1, status: 'legal' },
}

function serve(name: string, now: number) {
  const catalog = db.published ? fixtureCatalog : null
  const check = checkDecklist(list, policy, 1, now, catalog)
  if (name === 'tournaments/decklists:listDecklistsForReview')
    return [
      {
        registrationId: 'r1',
        playerName: 'Alex',
        status: check.status,
        acceptedStatus: 'legal',
      },
    ]
  return {
    ...policy,
    check,
    dataVersion: catalog?.version ?? 'unavailable',
    registrationId: 'r1',
    decklist: list,
    revision: 1,
    submissionOpen: now < db.deadline,
    staffEditable: true,
    original: null,
    deadline: db.deadline,
    timeZone: 'UTC',
  }
}
function read(query: FunctionReference<'query'>, args: unknown) {
  if (args === 'skip') return undefined
  const name = getFunctionName(query)
  const { now } = args as { now?: number }
  db.reads.push({ name, now })
  if (name === 'cardCatalog:latest')
    return db.published
      ? { version: fixtureCatalog.version, updatedAt: released }
      : null
  if (name === 'tournaments/decklists:getTableDeckCheck')
    return {
      collecting: true,
      players: ['r1', 'r2'].map((registrationId) => ({
        registrationId,
        playerName: 'Alex',
        revision: 1,
        list: {
          ...list,
          companion: 'Badgermole Cub',
          companionInfo: db.published
            ? { updatedAt: released, lacksAbility: true }
            : undefined,
        },
      })),
    }
  return serve(name, now!)
}
vi.mock('convex/react', () => ({
  useMutation: () => db.mutate,
  useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }),
  useConvexConnectionState: () => ({
    isWebSocketConnected: true,
    connectionCount: 1,
  }),
  useQuery: read,
  usePaginatedQuery: (query: FunctionReference<'query'>, args: unknown) => ({
    results: read(query, args) ?? [],
    status: 'Exhausted',
  }),
}))
vi.mock(import('@paper-pairings/core'), async (original) => ({
  ...(await original()),
  useCardCatalog: () => (db.published ? fixtureCatalog : null),
}))
vi.mock(import('@tanstack/react-router'), async (original) => ({
  ...(await original()),
  useBlocker: vi.fn(),
}))
vi.mock('../use-player-tournament-access', () => ({
  usePlayerTournamentAccess: () => ({
    state: 'ready',
    registration: { _id: 'r1' },
    event: {
      tournament: {
        _id: 't1',
        name: 'Standard',
        format: 'standard',
        decklistRequired: true,
      },
      publication: {},
    },
  }),
}))
vi.mock('@/components/shared/site-shell', () => ({
  SiteShell: (props: { children: ReactNode; bottomBar?: ReactNode }) => (
    <>
      {props.children}
      {props.bottomBar}
    </>
  ),
  SiteShellBackLink: () => null,
}))
vi.mock('./card-search-input', () => ({ CardSearchInput: () => null }))

let container: HTMLDivElement
let root: ReturnType<typeof createRoot>
beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  db.published = true
  db.reads = []
  db.mutate.mockReset()
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})
afterEach(async () => {
  await unmountDialogRoot(root)
  container.remove()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const row = {
  match: { _id: 'm1', tournamentRoundId: 'round', tableNumber: 7 },
  players: ['r1', 'r2'].map((playerId) => ({ playerId, isBye: false })),
} as unknown as Parameters<typeof DeckCheckDialog>[0]['row']
const screens = {
  player: () => <DecklistPage publicCode="ABC123" />,
  staff: () => (
    <DecklistReview
      registrationId={'r1' as Id<'tournamentRegistrations'>}
      opener={document.body}
      close={() => {}}
    />
  ),
  queue: () => (
    <FlaggedDecklists
      tournamentId={'t1' as Id<'tournaments'>}
      inspect={() => {}}
    />
  ),
  preview: () => <LocalDeckPreview />,
  settings: () => (
    <DecklistPolicyField
      format="standard"
      checked
      disabled={false}
      onChange={() => {}}
    />
  ),
  table: () => (
    <DeckCheckDialog
      available
      row={row}
      onClose={() => {}}
      onCloseAutoFocus={() => {}}
    />
  ),
}
type Screen = keyof typeof screens
const text = () => document.body.textContent
async function show(screen: Screen) {
  await act(async () => {
    root.render(screens[screen]())
    // Staff load the editor on demand.
    await import('./decklist-editor')
  })
  // The staff queue checks lists only while it is open.
  const queue = document.querySelector('details')
  if (screen === 'queue' && queue && !queue.open)
    await act(async () => {
      queue.open = true
      queue.dispatchEvent(new Event('toggle'))
      await Promise.resolve()
    })
}
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
function click(label: string) {
  const button = Array.from(document.querySelectorAll('button')).find(
    (el) => (el.getAttribute('aria-label') ?? el.textContent) === label,
  )
  if (!button) throw new Error('Missing ' + label)
  act(() => button.click())
}
function type(selector: string, value: string) {
  const field = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(
    selector,
  )!
  act(() => {
    Object.getOwnPropertyDescriptor(
      Object.getPrototypeOf(field),
      'value',
    )!.set!.call(field, value)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
const clocks = (name: string) => [
  ...new Set(
    db.reads.filter((r) => r.name.endsWith(':' + name)).map((r) => r.now),
  ),
]
const banned = 'Badgermole Cub (0 main, 1 side) is banned'
const delayed = 'Card updates are delayed'
const pasted = '60 Island\nSideboard\n1 Badgermole Cub'

const missing = 'Card data is unavailable'

// Each screen with no release, a current one, and one past nine days.
const wording: Record<
  Screen,
  { none: string; current: string; review: string }
> = {
  player: { none: missing, current: 'On file · Illegal', review: delayed },
  staff: { none: missing, current: 'On file · Illegal', review: delayed },
  queue: {
    none: 'Now unverified',
    current: 'Now illegal',
    review: 'Now unverified',
  },
  preview: { none: missing, current: 'standard · illegal', review: delayed },
  settings: { none: delayed, current: 'Players must correct', review: delayed },
  table: {
    none: missing,
    current: 'lacks the Companion ability',
    review: delayed,
  },
}
const all = Object.keys(screens) as Array<Screen>

// The lag needs an export time inside the current minute. An older export
// is already behind the minute clock when it arrives.
describe('a release exported and published inside the current minute', () => {
  test.each(all)('%s warnings use it without waiting for a tick', async (s) => {
    vi.setSystemTime(released + 1000)
    db.deadline = minuteOf(released) + 60_000
    db.published = false
    await show(s)
    if (s === 'preview') {
      click('Check a decklist for free')
      type('textarea', pasted)
    }
    expect(text()).toContain(wording[s].none)
    db.published = true
    await show(s)
    expect(text()).toContain(wording[s].current)
    expect(text()).not.toContain(wording[s].review)
    if (s === 'preview')
      expect(document.querySelector('textarea')?.value).toBe(pasted)
    expect(db.mutate).not.toHaveBeenCalled()
  })
})

describe('a release reaching nine days inside the current minute', () => {
  test.each(all)('%s warnings change at the boundary', async (s) => {
    vi.setSystemTime(expires - 1000)
    db.deadline = minuteOf(expires) + 60_000
    await show(s)
    if (s === 'preview') {
      click('Check a decklist for free')
      type('textarea', pasted)
    }
    await advance(999)
    expect(text()).toContain(wording[s].current)
    expect(text()).not.toContain(wording[s].review)
    await advance(2)
    expect(Date.now()).toBeLessThan(db.deadline)
    expect(text()).toContain(wording[s].review)
    if (s === 'preview')
      expect(document.querySelector('textarea')?.value).toBe(pasted)
    expect(db.mutate).not.toHaveBeenCalled()
  })
})

test.each(['player', 'staff'] as const)(
  'an unsaved %s draft and its deadline survive publication and expiry',
  async (s) => {
    const query =
      s === 'player' ? 'getMyDecklist' : 'getDecklistForRegistration'
    vi.setSystemTime(released + 1000)
    db.deadline = minuteOf(expires) + 60_000
    db.published = false
    await show(s)
    click('Add one Island')
    expect(text()).toContain(missing)
    db.published = true
    await show(s)
    expect(text()).toContain('Draft · Illegal')
    expect(text()).toContain(banned)
    // Commit ordinary ticks one at a time so none is batched away.
    for (let tick = 0; tick < 5; tick++) {
      await advance(60_000)
      expect(clocks(query)).toEqual([0, released])
    }
    // Skip the idle days. Ticking through all 12,955 minutes can exceed the
    // test timeout on a busy machine.
    vi.setSystemTime(minuteOf(expires) - 60_000)
    await advance(expires - 1 - Date.now())
    expect(text()).toContain('Draft · Illegal')
    await advance(2)
    expect(text()).toContain('Draft · Unable to verify')
    expect(text()).toContain(delayed)
    expect(text()).toContain('Unsaved changes')
    expect(text()).toContain('61 main')
    expect(text()).toContain('Submissions close at')
    await advance(db.deadline + 1 - Date.now())
    // One read before the release, one for it and one at nine days. The
    // deadline adds none.
    expect(clocks(query)).toEqual([0, released, expires])
    expect(text()).toContain(
      s === 'player'
        ? 'Your unsaved draft is preserved'
        : 'Player submissions closed',
    )
    expect(text()).toContain('Maindeck ·\u00a061')
    expect(db.mutate).not.toHaveBeenCalled()
  },
)

test.each([
  ['expired', expires + 1000, delayed, 'lacks the Companion ability'],
  ['current', released + 1000, 'lacks the Companion ability', delayed],
])(
  'a table check opened just after a boundary is %s at once',
  async (_, at, shown, hidden) => {
    vi.setSystemTime(at)
    await show('table')
    expect(text()).toContain(shown)
    expect(text()).not.toContain(hidden)
    // The check carries its own export time, so it never waits on this read.
    expect(clocks('latest')).toEqual([])
  },
)

test('an open paste and the draft behind it survive expiry', async () => {
  vi.setSystemTime(expires - 1000)
  db.deadline = minuteOf(expires) + 60_000
  await show('player')
  click('Add one Island')
  click('Paste list')
  type('textarea', '60 Mountain')
  expect(text()).toContain('Draft · Illegal')
  await advance(1001)
  expect(text()).toContain('Draft · Unable to verify')
  expect(text()).toContain(delayed)
  expect(document.querySelector('textarea')?.value).toBe('60 Mountain')
  expect(text()).toContain('Maindeck ·\u00a061')
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  click('Replace draft')
  expect(text()).toContain('Draft · Legal')
  expect(db.mutate).not.toHaveBeenCalled()
})
