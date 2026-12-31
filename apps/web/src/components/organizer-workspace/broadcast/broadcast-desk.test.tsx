// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { getFunctionName } from 'convex/server'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { ManagedTournamentProvider } from '../tournament-manager/tournament-manager-context'
import { TournamentBroadcast } from '../tournament-manager/tournament-broadcast'
import { BroadcastDesk } from './broadcast-desk'
import { BroadcastSetup } from './broadcast-setup'
import { BroadcastsView } from './broadcasts-view'
import { cardsFor } from './card-controls'
import { withLifeChange } from './desk'
import { ManagedBroadcastProvider } from './managed-broadcast'
import { matchesFor } from './match-picker'
import type { ComponentProps } from 'react'
import type { Root } from 'react-dom/client'
import type { Desk, Match, Player, Table } from './desk'
import type { ManagedBroadcast } from './managed-broadcast'
import { unmountDialogRoot } from '@/test/unmount-dialog-root'

type Db = {
  answers: Record<string, unknown>
  calls: Array<[string, unknown]>
  role: string | null
  selected: string
  connection: {
    isWebSocketConnected: boolean
    timeOfOldestInflightRequest: Date | null
  }
  /** Holds back every mutation's answer. */
  pending?: Promise<void>
}
const online = {
  isWebSocketConnected: true,
  timeOfOldestInflightRequest: null,
}
const db = vi.hoisted(
  (): Db => ({
    answers: {},
    calls: [],
    role: 'staff',
    selected: 'org',
    connection: {
      isWebSocketConnected: true,
      timeOfOldestInflightRequest: null,
    },
  }),
)
vi.mock('convex/react', () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    if (args === 'skip') return undefined
    const name = getFunctionName(ref)
    if (name === 'broadcasts/cards:list') return db.answers.cards
    if (name === 'broadcasts/looks:list') return db.answers.looks
    return db.answers[name.split(':')[1]]
  },
  useConvexConnectionState: () => db.connection,
  useMutation: (ref: Parameters<typeof getFunctionName>[0]) => {
    const call = (args: unknown) => {
      db.calls.push([getFunctionName(ref).split(':')[1], args])
      return db.pending ?? Promise.resolve(null)
    }
    return Object.assign(call, { withOptimisticUpdate: () => call })
  },
  useAction:
    (ref: Parameters<typeof getFunctionName>[0]) => (args: unknown) => {
      const name = getFunctionName(ref).split(':')[1]
      db.calls.push([name, args])
      return Promise.resolve(db.answers[name])
    },
}))
vi.mock('@paper-pairings/core', async (original) => ({
  ...(await original<object>()),
  useCardCatalog: (enabled: boolean) =>
    enabled ? { cards: db.answers.catalog } : null,
  useEventPages: (_: unknown, args: { lifecycle: string; q?: string }) => {
    const events = (db.answers.events ?? []) as Array<{
      lifecycle: string
      name: string
    }>
    return {
      status: 'Exhausted',
      loadMore: () => {},
      results: events.filter(
        ({ lifecycle, name }) =>
          lifecycle === args.lifecycle && name.includes(args.q ?? ''),
      ),
    }
  },
}))
vi.mock('@tanstack/react-router', async (original) => ({
  ...(await original<object>()),
  Link: 'a',
  useNavigate: () => (to: unknown) => {
    db.calls.push(['navigate', to])
    return Promise.resolve()
  },
}))
vi.mock('../organization-context', () => ({
  useOrganization: () => ({
    organizations: db.role
      ? [{ organization: { _id: 'org' }, membership: { role: db.role } }]
      : [],
    selectedOrganization: { organization: { _id: 'org' } },
    selectedOrganizationId: db.selected,
    selectOrganization: (id: string) => {
      db.calls.push(['selectOrganization', id])
    },
  }),
}))

const player = (id: string, rest: object = {}) =>
  ({
    registrationId: id,
    live: { name: `Player ${id}`, deck: 'Burn', record: '2-0' },
    display: {},
    life: 20,
    gamesWon: 0,
    officialGamesWon: null,
    ...rest,
  }) as Player
const match = (rest: object = {}) =>
  ({
    roundName: 'Round 3',
    isCurrentRound: true,
    held: false,
    tableNumber: 12,
    bestOf: 3,
    decksOutdated: false,
    gameNumber: 2,
    players: [player('ada'), player('bo')],
    ...rest,
  }) as Match
const table = (rest: object = {}) =>
  ({
    featureTableId: 'tableA',
    label: 'Table A',
    assignmentRevision: 7,
    state: 'assigned',
    match: match(),
    ...rest,
  }) as Table
const desk = (...tables: Array<Table>): Desk => ({
  manualEvent: null,
  decklistRequired: true,
  tables,
})
const regional = {
  tournamentId: 'event',
  publicCode: 'ABC123',
  name: 'Regional',
}
const broadcast = (rest: object = {}) =>
  ({
    broadcastId: 'cast',
    organizationId: 'org',
    name: 'Main stream',
    commentators: [],
    outputs: [],
    tournament: regional,
    ...rest,
  }) as unknown as ManagedBroadcast

let root: Root
const text = () => document.body.textContent
const button = (label: string) =>
  // The last match, since a dialog opens after the desk behind it.
  Array.from(document.querySelectorAll('button'))
    .filter(
      (node) => (node.getAttribute('aria-label') ?? node.textContent) === label,
    )
    .at(-1)!
const click = (label: string) => act(() => button(label).click())
const show = (
  tables: Table,
  rest: object = {},
  manualEvent: Desk['manualEvent'] = null,
) => {
  db.answers.get = { ...desk(tables), manualEvent }
  return act(() =>
    root.render(
      <ManagedBroadcastProvider value={broadcast(rest)}>
        <BroadcastDesk />
      </ManagedBroadcastProvider>,
    ),
  )
}
const showEvent = (lifecycle = 'in_progress') =>
  act(() =>
    root.render(
      <ManagedTournamentProvider
        value={
          {
            publicCode: 'ABC123',
            tournamentId: 'event',
            tournament: { organizationId: 'org', lifecycle },
          } as ComponentProps<typeof ManagedTournamentProvider>['value']
        }
      >
        <TournamentBroadcast />
      </ManagedTournamentProvider>,
    ),
  )

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  db.pending = undefined
  db.role = 'staff'
  db.selected = 'org'
  db.connection = online
  db.calls = []
  db.answers = { list: [], connections: [], trackers: [] }
  root = createRoot(document.body.appendChild(document.createElement('div')))
})
afterEach(async () => {
  vi.useRealTimers()
  await unmountDialogRoot(root)
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})

test('every control names the match and game it was pressed for', async () => {
  vi.useFakeTimers()
  await show(table())
  await click('Player ada: lose 5 life')
  await click('Player bo won game 2')
  await click('Swap sides')
  const target = { featureTableId: 'tableA', assignmentRevision: 7 }
  expect(db.calls).toEqual([
    [
      'changeLife',
      { ...target, gameNumber: 2, registrationId: 'ada', change: -5 },
    ],
    ['finishGame', { ...target, gameNumber: 2, winner: 'bo' }],
    ['setLeftPlayer', { ...target, registrationId: 'bo' }],
  ])
})

test('a double tap acts once, even when the first has already landed', async () => {
  vi.useFakeTimers()
  await show(table())
  await click('Player ada won game 2')
  await show(
    table({
      match: match({
        gameNumber: 3,
        players: [player('ada', { gamesWon: 1 }), player('bo')],
      }),
    }),
  )
  await click('Player ada won game 3')
  await click('Player bo won game 3')
  await click('Drawn game')
  expect(db.calls).toHaveLength(1)
  await act(() => vi.advanceTimersByTimeAsync(1000))
  await click('Player bo won game 3')
  expect(db.calls).toHaveLength(2)
  await act(() => vi.advanceTimersByTimeAsync(1000))

  // Swapping twice would put everyone back.
  db.calls = []
  await click('Swap sides')
  await show(
    table({ match: match({ players: [player('bo'), player('ada')] }) }),
  )
  await click('Swap sides')
  expect(db.calls).toHaveLength(1)
  await act(() => vi.advanceTimersByTimeAsync(1000))
  expect(button('Swap sides').disabled).toBe(false)
})

test('the desk shows whether the device at a table is still reporting', async () => {
  await show(table())
  expect(text()).not.toContain('Life tracker')
  db.answers.trackers = [{ featureTableId: 'tableA', seenAt: Date.now() }]
  await show(table())
  expect(text()).toContain('Life trackerConnected')
  const seenAt = Date.now() - 10 * 60_000
  db.answers.trackers = [{ featureTableId: 'tableA', seenAt }]
  await show(table())
  expect(text()).toContain('Life trackerLast seen')
  expect(text()).toContain('added if it reconnects')
})

const field = (label: string) =>
  Array.from(document.querySelectorAll('input')).find(
    (node) =>
      node.getAttribute('aria-label') === label ||
      node.labels?.[0]?.textContent === label,
  )!
const type = (label: string, value: string) =>
  act(() => {
    const input = field(label)
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })

test('commentators are saved for the event the desk is on', async () => {
  await show(table())
  expect(button('Save commentators').disabled).toBe(true)
  await type('Commentator 1', 'Al')
  await type('Commentator 1 second line', '@ada')
  // A new empty row waits for the next name.
  await type('Commentator 2', 'Grace')
  // Retyping a name does not pull the next one into its place.
  await type('Commentator 1', '')
  await type('Commentator 1', 'Ada')
  await click('Save commentators')
  // Blanks are not a change.
  await type('Commentator 1', '')
  await type('Commentator 1 second line', ' ')
  await type('Commentator 2', '')
  expect(button('Save commentators').disabled).toBe(true)
  expect(db.calls).toEqual([
    [
      'setCommentators',
      {
        broadcastId: 'cast',
        tournamentId: 'event',
        commentators: [{ name: 'Ada', detail: '@ada' }, { name: 'Grace' }],
      },
    ],
  ])
})

test('commentators cannot be typed while they save', async () => {
  let fail = (_: Error) => {}
  db.pending = new Promise((_, reject) => {
    fail = reject
  })
  await show(table())
  await type('Commentator 1', 'Ada')
  await click('Save commentators')
  const locked = () =>
    ['Commentator 1', 'Commentator 1 second line', 'Commentator 2'].map(
      (label) => field(label).readOnly,
    )
  expect(locked()).toEqual([true, true, true])
  await act(() => {
    fail(new Error('offline'))
    return Promise.resolve()
  })
  expect(locked()).toEqual([false, false, false])
  expect(field('Commentator 1').value).toBe('Ada')
  // The saved names replace the form, which can be typed in again.
  await show(table(), { commentators: [{ name: 'Ada' }] })
  await type('Commentator 2', 'Grace')
  expect(button('Save commentators').disabled).toBe(false)
})

test('the desk turns pages by number and says what is not released', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(100_000)
  const screen = (rest: object = {}) => {
    db.answers.listScreens = [
      {
        outputId: 'ranks',
        label: 'Standings',
        kind: 'standings',
        page: 2,
        timed: null,
        showDecks: true,
        showing: {
          round: 'Round 3',
          pageCount: 3,
          held: ['pairings', 'ranks'],
          decksOutdated: false,
        },
        ...rest,
      },
    ]
    return show(table())
  }
  await screen()
  expect(text()).toContain('After Round 3 · Page 2 of 3')
  expect(text()).toContain('Players cannot see the pairings and ranks on')
  await click('Next page')
  await type('Seconds each', '20')
  await click('Turn pages automatically')
  const target = { outputId: 'ranks', tournamentId: 'event' }
  expect(db.calls).toEqual([
    ['setPage', { ...target, page: 3 }],
    ['setTimedPages', { ...target, pages: 3, seconds: 20 }],
  ])

  // The page on screen right now, worked out as the overlay does.
  db.calls = []
  await screen({ timed: { pages: 3, seconds: 20, startedAt: 75_000 } })
  expect(text()).toContain('Page 2 of 3')
  await act(() => vi.advanceTimersByTimeAsync(16_000))
  expect(text()).toContain('Page 3 of 3')
  await click('Stay on this page')
  expect(db.calls).toEqual([['setPage', { ...target, page: 3 }]])
  // The press counts when it is made, not when the desk last looked.
  db.calls = []
  vi.setSystemTime(135_100)
  await click('Stay on this page')
  expect(db.calls).toEqual([['setPage', { ...target, page: 1 }]])

  // Fewer pages are left than were asked for.
  const timed = { pages: 3, seconds: 20, startedAt: 75_000 }
  const left = (pageCount: number) => ({
    round: 'Round 3',
    pageCount,
    held: [],
    decksOutdated: false,
  })
  await screen({ timed, showing: left(2) })
  expect(text()).toContain('Pages 1 to 2, 20 seconds each')
  await screen({ timed, showing: left(1) })
  expect(text()).not.toContain('seconds each')

  await screen({ page: 1, showing: null })
  expect(text()).toContain('Appears when a round is complete')
  expect(button('Next page')).toBeUndefined()
})

const catalog = new Map(
  [
    ['Delver of Secrets // Insectile Aberration', ''],
    ['Delver of Secrets', '', 4, 'Delver of Secrets // Insectile Aberration'],
    ['Secretkeeper', ''],
    ['Sélective Memory', ''],
    ['Island', ''],
  ].map((row) => [
    String(row[0]).toLowerCase().normalize('NFD').replace(/\p{M}/gu, ''),
    row,
  ]),
) as unknown as Parameters<typeof cardsFor>[0]

test('a card is found by any part of its name and listed once', () => {
  expect(cardsFor(catalog, 'secret')).toEqual([
    'Secretkeeper',
    'Delver of Secrets // Insectile Aberration',
  ])
  expect(cardsFor(catalog, 's')).toEqual([])
  // Shorter names never push out the card that was typed in full.
  const fires = new Map([
    ...['Ant', 'Bolt', 'Imp', 'Whip', 'Ball', 'Fly', 'Storm', 'Blast'].map(
      (end) => [`fire${end}`.toLowerCase(), [`Fire${end}`, '']],
    ),
    ['fire // ice', ['Fire // Ice', '']],
    ['fire', ['Fire', '', 4, 'Fire // Ice']],
  ] as Array<[string, unknown]>) as typeof catalog
  expect(cardsFor(fires, 'fire')[0]).toBe('Fire // Ice')
  expect(cardsFor(fires, 'fire')).toHaveLength(8)
  expect(cardsFor(catalog, 'nothing')).toEqual([])
})

test('the desk shows a card at once and asks for printings only on request', async () => {
  const target = { outputId: 'card', tournamentId: 'event' }
  const name = 'Delver of Secrets // Insectile Aberration'
  const showing = (card: object | null) => {
    db.answers.cards = [{ outputId: 'card', label: 'Card', card }]
    return show(table())
  }
  db.answers.catalog = catalog
  db.answers.printings = [
    { printingId: 'new', label: 'Newer #1 (2024)', twoSided: true },
  ]
  await showing(null)
  expect(text()).toContain('No card on the overlay')
  await act(() =>
    document
      .querySelector<HTMLInputElement>('input[type=search]')!
      .dispatchEvent(new FocusEvent('focusin', { bubbles: true })),
  )
  // Enter never guesses between two cards.
  await type('Find a card', 'secret')
  await act(() => document.querySelector('form')!.requestSubmit())
  expect(db.calls).toEqual([])
  await type('Find a card', 'delver')
  await click(name)
  expect(
    document.querySelector<HTMLInputElement>('input[type=search]')?.value,
  ).toBe('')
  const card = {
    name,
    printingId: 'old',
    face: 'front',
    twoSided: true,
    image: 'front.webp',
  }
  await showing(card)
  await click('Show the back')
  await click('Other printings')
  expect(text()).toContain('Choose a printing')
  const printing = () =>
    document.querySelector<HTMLButtonElement>('[aria-label=Printing]')!
  Element.prototype.scrollIntoView = () => {}
  await act(() =>
    printing().dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
    ),
  )
  expect(printing().getAttribute('aria-expanded')).toBe('true')
  // A list left open would send its choice when the connection returns.
  db.connection = { ...online, isWebSocketConnected: false }
  await showing(card)
  expect(printing().getAttribute('aria-expanded')).toBe('false')
  expect(printing().disabled).toBe(true)
  // It does not open again by itself.
  db.connection = online
  await showing(card)
  expect(printing().getAttribute('aria-expanded')).toBe('false')
  await click('Clear card')
  expect(db.calls).toEqual([
    [
      'set',
      {
        ...target,
        card: { name, printingId: null, face: 'front' },
        replaces: null,
      },
    ],
    [
      'set',
      {
        ...target,
        card: { name, printingId: 'old', face: 'back' },
        replaces: 'old',
      },
    ],
    ['printings', { broadcastId: 'cast', name }],
    ['set', { ...target, card: null, replaces: 'old' }],
  ])
})

test('a card looked up for one event cannot go up at the next', async () => {
  db.answers.catalog = catalog
  db.answers.cards = [{ outputId: 'card', label: 'Card', card: null }]
  const search = () =>
    document.querySelector<HTMLInputElement>('input[type=search]')!
  const find = async () => {
    await act(() =>
      search().dispatchEvent(new FocusEvent('focusin', { bubbles: true })),
    )
    await type('Find a card', 'delver')
    expect(document.querySelector('[aria-label="Matching cards"]')).toBeTruthy()
  }
  await show(table())
  // Another producer moves the broadcast, then stops it.
  for (const tournament of [{ ...regional, tournamentId: 'two' }, null]) {
    await find()
    await show(table(), { tournament })
    expect(search().value).toBe('')
    expect(document.querySelector('[aria-label="Matching cards"]')).toBeNull()
  }
})

test('the sidebar names the organization whose broadcast is open', async () => {
  db.selected = 'other'
  await show(table())
  expect(db.calls).toEqual([['selectOrganization', 'org']])
  db.selected = 'org'
  await show(table())
  expect(db.calls).toHaveLength(1)
  // Choosing another organization leaves this one's broadcast.
  db.selected = 'other'
  await show(table())
  expect(db.calls.slice(1)).toEqual([['navigate', { to: '/admin/broadcasts' }]])
})

test('the desk says when a deck overlay is missing cards', async () => {
  db.answers.decks = [
    {
      featureTableId: 'tableA',
      side: 'left',
      hasList: true,
      withoutPicture: ['Homemade Card'],
    },
    {
      featureTableId: 'tableA',
      side: 'right',
      hasList: false,
      withoutPicture: [],
    },
  ]
  await show(table())
  expect(text()).toContain('The right player has no decklist')
  expect(text()).toContain('in place of a picture for Homemade Card.')
})

test('a broadcast is deleted only from the event the producer saw', async () => {
  const setup = (tournament: object | null) =>
    act(() =>
      root.render(
        <ManagedBroadcastProvider value={broadcast({ tournament })}>
          <BroadcastSetup />
        </ManagedBroadcastProvider>,
      ),
    )
  await setup(null)
  await click('Delete')
  expect(button('Delete broadcast')).toBeDefined()
  // Another producer puts it on an event meanwhile.
  await setup(regional)
  expect(button('Delete broadcast')).toBeUndefined()
  await click('Delete')
  expect(text()).toContain('Showing Regional.')
  db.connection = { ...online, isWebSocketConnected: false }
  await setup(regional)
  expect(button('Delete broadcast')).toBeUndefined()
  expect(button('Delete').disabled).toBe(true)
  db.connection = online
  await setup(regional)
  await click('Delete')
  await click('Delete broadcast')
  expect(db.calls).toEqual([
    [
      'remove',
      {
        broadcastId: 'cast',
        expectedTournamentId: 'event',
        discardManualEvent: false,
      },
    ],
    ['navigate', { to: '/admin/broadcasts' }],
  ])
})

test('replacing a link names the link it replaces', async () => {
  const showLink = async (code: string) => {
    const outputs = [
      {
        outputId: 'out',
        label: 'Clock',
        kind: 'timer',
        code,
        palette: 'dark',
      },
    ]
    await act(() =>
      root.render(
        <ManagedBroadcastProvider value={broadcast({ outputs })}>
          <BroadcastSetup />
        </ManagedBroadcastProvider>,
      ),
    )
  }
  await showLink('OLD')
  await click('Replace link')
  expect(text()).toContain('Replace the Clock link?')
  // Another producer got there first.
  await showLink('NEW')
  expect(text()).not.toContain('Replace the Clock link?')
  await click('Replace link')
  await click('Replace link')
  expect(db.calls).toEqual([['replaceCode', { outputId: 'out', code: 'NEW' }]])
})

test('a decided match takes no more games', async () => {
  await show(
    table({
      match: match({ players: [player('ada', { gamesWon: 2 }), player('bo')] }),
    }),
  )
  expect(button('Player bo won game 2').disabled).toBe(true)
  expect(button('Drawn game').disabled).toBe(true)
  // Two wins each is not a best of three.
  await show(
    table({
      match: match({
        players: [
          player('ada', { gamesWon: 2 }),
          player('bo', { gamesWon: 1 }),
        ],
      }),
    }),
  )
  expect(button('Player bo: add a game win').disabled).toBe(true)
  expect(button('Player ada: remove a game win').disabled).toBe(false)
})

test('the desk says what viewers see that the event has not shown', async () => {
  await show(
    table({
      match: match({
        held: true,
        recordsHeld: true,
        isCurrentRound: false,
        players: [
          player('ada', { gamesWon: 1, officialGamesWon: 2 }),
          player('bo'),
        ],
      }),
    }),
  )
  expect(text()).toContain('Players cannot see these pairings yet')
  expect(text()).toContain('Players cannot see these standings yet')
  expect(text()).toContain('This match is from Round 3')
  expect(text()).toContain('The official result says 2 games')

  await show(table({ state: 'gone', match: null }))
  expect(document.querySelector('[role=alert]')?.textContent).toContain(
    'no longer paired',
  )
})

test('a match is found by table or player and assigned', async () => {
  const players = [
    { registrationId: 'cy', name: 'Cy' },
    { registrationId: 'di', name: null },
  ]
  db.answers.matchChoices = {
    roundName: 'Round 3',
    held: true,
    matches: [
      { matchId: 'm12', tableNumber: 12, finished: false, players },
      { matchId: 'm1', tableNumber: 1, finished: true, players: [] },
    ],
  }
  const choices = db.answers.matchChoices as Parameters<typeof matchesFor>[0]
  const ids = (search: string) =>
    matchesFor(choices, search).map(({ matchId }) => matchId)
  expect(ids('1')).toEqual(['m1', 'm12'])
  expect(ids('12')).toEqual(['m12'])
  expect(ids(' CY')).toEqual(['m12'])

  await show(table({ state: 'empty', match: null }))
  await click('Choose match')
  await click('12Cy vs Hidden name')
  expect(db.calls).toEqual([
    [
      'assign',
      {
        featureTableId: 'tableA',
        assignmentRevision: 7,
        matchId: 'm12',
        leftRegistrationId: 'cy',
      },
    ],
  ])
})

test('typed text hides or replaces a field and leaves the others live', async () => {
  await show(table())
  await click('Edit Player ada')
  const [, deck] = document.querySelectorAll<HTMLElement>('[role=checkbox]')
  await act(() => deck.click())
  const input = document.querySelector<HTMLInputElement>('#overlay-deck-ada')!
  expect(input.value).toBe('Burn')
  await act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(input, '')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await click('Save')
  expect(db.calls).toEqual([
    [
      'setPlayerDisplay',
      {
        featureTableId: 'tableA',
        assignmentRevision: 7,
        registrationId: 'ada',
        changes: { deck: '' },
      },
    ],
  ])
})

test('an open dialog never touches a match another producer just chose', async () => {
  db.answers.matchChoices = { roundName: 'Round 3', held: false, matches: [] }
  const theirs = table({ assignmentRevision: 8 })
  for (const [open, dialog] of [
    ['Clear', 'Clear Table A?'],
    ['Change match', 'Match for Table A'],
    ['Edit Player ada', 'Overlay text for'],
  ]) {
    await show(table())
    await click(open)
    expect(text()).toContain(dialog)
    await show(theirs)
    expect(text()).not.toContain(dialog)
  }
  expect(db.calls).toEqual([])
})

const events = [
  { _id: 'done', name: 'Last week', lifecycle: 'completed' },
  { _id: 'event', name: 'Regional', lifecycle: 'in_progress' },
  { _id: 'side', name: 'Side event', lifecycle: 'in_progress' },
].map((row) => ({ ...row, startDate: 0, timeZone: 'UTC' }))

test('a broadcast changes event only from the one the producer saw', async () => {
  db.answers.events = events
  await show(table())
  await click('Change event')
  expect(text()).toContain('Regional disappears')
  // The current event is not a choice, and those being played come first.
  const choices = () =>
    Array.from(
      document.querySelectorAll('[role=dialog] li'),
      (row) => row.textContent,
    )
  expect(choices()).toHaveLength(2)
  expect(choices()[0]).toContain('Side event')
  await type('Find an event', 'Last')
  expect(choices()).toHaveLength(1)

  // Another producer moved it meanwhile.
  const moved = { tournamentId: 'two', publicCode: 'TWO', name: 'Event two' }
  await show(table(), { tournament: moved })
  expect(text()).not.toContain('disappear')
  await click('Change event')
  await act(() =>
    document.querySelector<HTMLElement>('[role=dialog] li button')!.click(),
  )
  await click('Stop showing event')
  await click('Stop showing event')
  const from = { broadcastId: 'cast', expectedTournamentId: 'two' }
  const discardManualEvent = false
  expect(db.calls).toEqual([
    ['follow', { ...from, tournamentId: 'event', discardManualEvent }],
    ['follow', { ...from, tournamentId: null }],
  ])
})

const typedEvent = (rest: object = {}): Desk['manualEvent'] => ({
  name: '',
  round: '',
  bestOf: 3,
  timer: null,
  ...rest,
})
const manual = { tournament: null }

test('without an event a match is typed in and corrected', async () => {
  const empty = table({ state: 'empty', match: null })
  await show(empty, manual, typedEvent())
  expect(button('Choose match')).toBeUndefined()
  await click('Enter match')
  await type('Left player’s name', 'Ada')
  await type('Left player’s deck', 'Burn')
  expect(button('Show match').disabled).toBe(true)
  await type('Right player’s name', 'Grace')
  await click('Show match')
  const target = { featureTableId: 'tableA', assignmentRevision: 7 }
  expect(db.calls).toEqual([
    [
      'enterMatch',
      {
        ...target,
        players: [
          { name: 'Ada', deck: 'Burn', record: '' },
          { name: 'Grace', deck: '', record: '' },
        ],
      },
    ],
  ])

  // Another producer's match closes the dialog rather than being replaced.
  await click('Enter match')
  const live = { name: null, deck: null, record: null }
  const typed = (id: string, name: string) =>
    player(id, { live, display: { name, deck: '', record: '' } })
  const entered = table({
    assignmentRevision: 8,
    match: match({
      roundName: '',
      tableNumber: null,
      players: [typed('first', 'Ada'), typed('second', 'Grace')],
    }),
  })
  await show(entered, manual, typedEvent())
  expect(document.querySelector('[role=dialog]')).toBeNull()

  db.calls = []
  await click('Edit Ada')
  // There is no event to take a value from.
  expect(document.querySelectorAll('[role=checkbox]')).toHaveLength(0)
  await type('Record', '3-0')
  await click('Save')
  await click('Grace: lose 1 life')
  const now = { ...target, assignmentRevision: 8 }
  expect(db.calls).toEqual([
    [
      'setPlayerDisplay',
      { ...now, registrationId: 'first', changes: { record: '3-0' } },
    ],
    [
      'changeLife',
      { ...now, gameNumber: 2, registrationId: 'second', change: -1 },
    ],
  ])
})

test('without an event its details and clock are typed in', async () => {
  const broadcastId = 'cast'
  await show(table(), manual, typedEvent())
  expect(button('Save details').disabled).toBe(true)
  await type('Event name', ' Store Championship ')
  await type('Round', 'Round 4')
  await click('Save details')
  await type('Clock minutes', '0')
  expect(button('Start clock').disabled).toBe(true)
  await type('Clock minutes', '37.5')
  expect(button('Start clock').disabled).toBe(true)
  await type('Clock minutes', '37')
  await click('Start clock')
  const timer = { durationMs: 37 * 60_000, startedAt: 1 }
  const endsAt = Date.now() + timer.durationMs
  const running = { kind: 'running', endsAt, ...timer }
  await show(table(), manual, typedEvent({ timer: running }))
  await click('Take off a minute')
  await click('Pause clock')
  const paused = { kind: 'paused', remainingMs: 90_000, ...timer }
  await show(table(), manual, typedEvent({ timer: paused }))
  expect(text()).toContain('1:30')
  await click('Resume clock')
  await click('Remove clock')
  // Asks first.
  await click('Remove clock')
  const clock = (action: object) => [
    'changeManualClock',
    { broadcastId, action },
  ]
  expect(db.calls).toEqual([
    [
      'setManualEvent',
      { broadcastId, name: 'Store Championship', round: 'Round 4' },
    ],
    clock({ kind: 'start', durationMs: 37 * 60_000 }),
    clock({ kind: 'adjust', startedAt: 1, deltaMs: -60_000 }),
    clock({ kind: 'pause', startedAt: 1 }),
    clock({ kind: 'resume', startedAt: 1 }),
    clock({ kind: 'clear', startedAt: 1 }),
  ])

  // An event from here brings its own.
  await show(table())
  expect(text()).not.toContain('Event details')
})

test('without an event what a producer is typing survives other changes', async () => {
  const empty = table({ state: 'empty', match: null })
  const value = (label: string) => field(label).value
  await show(empty, manual, typedEvent())
  await type('Round', 'Round 4')
  await type('Clock minutes', '37')
  const typing = field('Round')
  // Another producer names the event.
  await show(empty, manual, typedEvent({ name: 'Elsewhere' }))
  expect(field('Round')).toBe(typing)
  expect(value('Round')).toBe('Round 4')
  expect(value('Event name')).toBe('Elsewhere')
  await click('Save details')
  expect(db.calls).toEqual([
    ['setManualEvent', { broadcastId: 'cast', round: 'Round 4' }],
  ])
  // A field put back is left alone when another producer saves it.
  db.calls = []
  await show(empty, manual, typedEvent({ round: 'Round 4' }))
  await type('Round', 'Round 5')
  await type('Round', 'Round 4 ')
  expect(value('Round')).toBe('Round 4 ')
  await show(empty, manual, typedEvent({ round: 'Final' }))
  expect(value('Round')).toBe('Final')
  await type('Event name', 'Elsewhere')
  await click('Save details')
  expect(db.calls).toEqual([
    ['setManualEvent', { broadcastId: 'cast', name: 'Elsewhere' }],
  ])

  await click('Enter match')
  await type('Left player’s name', 'Ada')
  db.connection = { ...online, isWebSocketConnected: false }
  await show(empty, manual, typedEvent())
  expect(document.querySelector('[role=dialog]')).toBeNull()
  db.connection = online
  await show(empty, manual, typedEvent())
  expect(value('Left player’s name')).toBe('Ada')
  expect(value('Clock minutes')).toBe('37')
  // Closing it on purpose starts over.
  await click('Close')
  await click('Enter match')
  expect(value('Left player’s name')).toBe('')
})

test('details cannot be typed over while they are saving', async () => {
  const empty = table({ state: 'empty', match: null })
  await show(empty, manual, typedEvent({ round: 'Round 4' }))
  await type('Round', ' Round 5 ')
  let finish = () => {}
  db.pending = new Promise((resolve) => (finish = resolve))
  await click('Save details')
  const locked = () => [
    field('Event name').readOnly,
    field('Round').readOnly,
    document.querySelector<HTMLButtonElement>('#manual-event-best-of')!
      .disabled,
  ]
  expect(locked()).toEqual([true, true, true])
  await show(empty, manual, typedEvent({ round: 'Round 5' }))
  await act(() => {
    finish()
    return Promise.resolve()
  })
  expect(locked()).toEqual([false, false, false])
  expect(field('Round').value).toBe('Round 5')
  // Putting it back is a new change, whatever else is saved meanwhile.
  await type('Round', 'Round 4')
  const renamed = { name: 'Elsewhere', round: 'Round 5' }
  await show(empty, manual, typedEvent(renamed))
  await click('Save details')
  expect(db.calls).toEqual([
    ['setManualEvent', { broadcastId: 'cast', round: 'Round 5' }],
    ['setManualEvent', { broadcastId: 'cast', round: 'Round 4' }],
  ])
})

test('something another producer types in closes what would discard or change it', async () => {
  const empty = table({ state: 'empty', match: null })
  await show(empty, manual, typedEvent())
  await click('Choose event')
  expect(text()).not.toContain('are discarded')
  const used = { ...manual, manualEvent: { name: null } }
  await show(table(), used, typedEvent())
  expect(document.querySelector('[role=dialog]')).toBeNull()
  await click('Choose event')
  expect(text()).toContain('typed in are discarded')
  await click('Close')

  // Typed players have the same ids in every match, so a held press would
  // otherwise land on the next one.
  const controls = ['Player ada: lose 1 life', 'Swap sides', 'Drawn game']
  const held = controls.map(button)
  await show(table({ assignmentRevision: 8 }), used, typedEvent())
  controls.forEach((label, index) =>
    expect(button(label)).not.toBe(held[index]),
  )
})

test('without an event the card and commentators still work', async () => {
  const image = 'front.webp'
  const card = { name: 'Island', printingId: 'old', face: 'front', image }
  db.answers.cards = [{ outputId: 'card', label: 'Card', card }]
  await show(table(), manual, typedEvent())
  expect(button('Stop showing event')).toBeUndefined()
  expect(button('Choose event')).toBeDefined()
  await click('Clear card')
  await type('Commentator 1', 'Ada')
  await click('Save commentators')
  expect(db.calls).toEqual([
    [
      'set',
      { outputId: 'card', tournamentId: null, card: null, replaces: 'old' },
    ],
    [
      'setCommentators',
      {
        broadcastId: 'cast',
        tournamentId: null,
        commentators: [{ name: 'Ada' }],
      },
    ],
  ])
  // Names typed before the event was chosen elsewhere are not saved to it.
  await type('Commentator 2', 'Grace')
  await show(table())
  expect(button('Save commentators').disabled).toBe(true)
})

test('an event leads to its broadcasts, or offers one', async () => {
  const side = (tournament: object | null) => ({
    broadcastId: 'side',
    name: 'Side stream',
    tournament,
  })
  await showEvent()
  expect(text()).toBe('')

  const other = { ...regional, tournamentId: 'one', name: 'Other event' }
  db.answers.list = [side(other)]
  await showEvent('cancelled')
  expect(text()).toBe('')
  await showEvent()
  await click('Broadcast')
  expect(text()).toContain('Showing Other event')
  db.answers.list = [{ ...side(null), manualEvent: { name: null } }]
  await showEvent()
  await click('Broadcast')
  expect(text()).toContain('Showing a match or details typed in')
  db.answers.list = [{ ...side(null), manualEvent: { name: 'Typed event' } }]
  await showEvent()
  expect(text()).toContain('Showing Typed event')
  // Another producer moved it meanwhile.
  db.answers.list = [side({ ...other, tournamentId: 'two' })]
  await showEvent()
  expect(text()).not.toContain('Broadcast this event')
  await click('Broadcast')
  await click('Use Side stream for this event')
  expect(db.calls).toEqual([
    [
      'follow',
      {
        broadcastId: 'side',
        tournamentId: 'event',
        expectedTournamentId: 'two',
        discardManualEvent: false,
      },
    ],
    [
      'navigate',
      { to: '/admin/broadcasts/$broadcastId', params: { broadcastId: 'side' } },
    ],
  ])

  db.answers.list = [side(regional), { ...side(regional), broadcastId: 'cast' }]
  await showEvent('completed')
  expect(document.querySelectorAll('a')).toHaveLength(2)
  expect(button('Broadcast')).toBeUndefined()

  // Visiting staff can open the event but not its broadcast.
  db.role = null
  await showEvent()
  expect(text()).toBe('')
})

test('an event takes no broadcast while the connection is lost', async () => {
  db.answers.list = [{ broadcastId: 'side', name: 'Side', tournament: null }]
  for (const connection of [
    { ...online, isWebSocketConnected: false },
    {
      ...online,
      timeOfOldestInflightRequest: new Date(Date.now() - 10_000),
    },
  ]) {
    db.connection = online
    await showEvent()
    await click('Broadcast')
    expect(button('Use Side for this event')).toBeDefined()
    db.connection = connection
    await showEvent()
    expect(button('Use Side for this event')).toBeUndefined()
    expect(button('Broadcast').disabled).toBe(true)
  }
})

test('an organization makes up to three broadcasts', async () => {
  const rows = ['a', 'b', 'c'].map((id) => ({
    broadcastId: id,
    name: `Stream ${id}`,
    tournament: null,
  }))
  db.answers.list = rows.slice(0, 2)
  await act(() => root.render(<BroadcastsView />))
  expect(text()).toContain('Not showing an event')
  await type('Broadcast name', 'Stream c')
  await click('Create broadcast')
  expect(db.calls.map(([name]) => name)).toEqual(['create', 'navigate'])
  db.answers.list = rows
  await act(() => root.render(<BroadcastsView key="full" />))
  expect(button('Create broadcast')).toBeUndefined()
  expect(text()).toContain('can have 3 broadcasts')

  // Saved designs outlive the last broadcast.
  db.answers.list = []
  const looks = { files: [], templates: [], themes: [] }
  db.answers.looks = looks
  await act(() => root.render(<BroadcastsView key="new" />))
  expect(text()).not.toContain('Gold')
  const theme = { themeId: 'gold', name: 'Gold', colors: {} }
  db.answers.looks = { ...looks, themes: [theme] }
  await act(() => root.render(<BroadcastsView key="kept" />))
  expect(text()).toContain('Gold')
})

test('a desk that lost its connection says so and takes no presses', async () => {
  const press = () => button('Player ada: lose 1 life')
  const enabled = () => !press().matches(':disabled')
  await show(table())
  expect(enabled()).toBe(true)

  db.connection = { ...online, isWebSocketConnected: false }
  await show(table())
  expect(document.querySelector('[role=alert]')?.textContent).toContain(
    'not connected',
  )
  expect(enabled()).toBe(false)

  // The socket still looks open, but nothing answers.
  db.connection = {
    ...online,
    timeOfOldestInflightRequest: new Date(Date.now() - 10_000),
  }
  await show(table())
  expect(enabled()).toBe(false)

  db.connection = online
  await show(table())
  expect(enabled()).toBe(true)

  // Dialogs sit outside the desk in the page, so each closes itself.
  db.answers.matchChoices = { roundName: 'Round 3', held: false, matches: [] }
  for (const open of [
    'Clear',
    'Change match',
    'Edit Player ada',
    'Change event',
    'Stop showing event',
  ]) {
    db.connection = online
    await show(table())
    await click(open)
    const dialog = '[role=dialog], [role=alertdialog]'
    expect(document.querySelector(dialog)).not.toBeNull()
    db.connection = { ...online, isWebSocketConnected: false }
    await show(table())
    expect(document.querySelector(dialog)).toBeNull()
    expect(button('Change event').matches(':disabled')).toBe(true)
    if (open === 'Change match' || open === 'Edit Player ada') {
      // It comes back where it was, so close it for the next one.
      db.connection = online
      await show(table())
      await click('Close')
    }
  }
})

test('a quick tap shows only on the game it was made for', () => {
  const change = {
    featureTableId: table().featureTableId,
    registrationId: player('ada').registrationId,
    assignmentRevision: 7,
    gameNumber: 2,
    change: -3,
  }
  const life = (args: typeof change) =>
    withLifeChange(desk(table()), args).tables[0].match!.players.map(
      (row) => row.life,
    )
  expect(life(change)).toEqual([17, 20])
  expect(life({ ...change, gameNumber: 1 })).toEqual([20, 20])
  expect(life({ ...change, assignmentRevision: 6 })).toEqual([20, 20])
})
