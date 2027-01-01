// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { ManageMatchMenu } from './manage-match-menu'
import type { PairingRow } from './pairing-row'
import { unmountDialogRoot } from '@/test/unmount-dialog-root'

const db = vi.hoisted(() => ({
  query: vi.fn(),
  save: vi.fn(),
  connection: vi.fn(),
}))
vi.mock('convex/react', () => ({
  useQuery: db.query,
  useConvexConnectionState: db.connection,
  useMutation: () => db.save,
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const pairing = {
  matchId: 'match',
  roundId: 'round',
  tableNumber: 7,
  registrationIds: ['north', 'south'],
}
function row() {
  return {
    match: {
      _id: pairing.matchId,
      tournamentRoundId: pairing.roundId,
      tableNumber: 7,
      matchStatus: 'upcoming',
    },
    players: pairing.registrationIds.map((playerId) => ({
      playerId,
      playerName: 'Sam',
      isBye: false,
    })),
  } as PairingRow
}
function review(revision = 1) {
  return {
    collecting: true,
    players: pairing.registrationIds.map((registrationId, i) => ({
      registrationId,
      playerName: 'Sam',
      revision: i ? 1 : revision,
      list: {
        corrected: !i && revision > 1,
        maindeck: [
          {
            name: i ? 'Island' : revision > 1 ? 'Plains' : 'Forest',
            quantity: 60,
          },
        ],
        sideboard: i ? [] : [{ name: 'Mountain', quantity: 2 }],
      },
    })),
  }
}

let container: HTMLDivElement
let root: ReturnType<typeof createRoot>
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
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  db.connection.mockReturnValue({
    isWebSocketConnected: true,
    connectionCount: 1,
  })
  db.query.mockReset().mockReturnValue(review())
  db.save.mockReset().mockResolvedValue('match')
})
afterEach(async () => {
  await unmountDialogRoot(root)
  container.remove()
  vi.unstubAllGlobals()
})

function render(pair = row(), live = true) {
  return act(() =>
    root.render(
      <ManageMatchMenu
        row={pair}
        bestOf={3}
        allowDraws
        canEnterResults
        canEditPairings={false}
        isPublishedLiveRound={live}
        onManage={vi.fn()}
      />,
    ),
  )
}
function click(text: string) {
  const item = Array.from(
    document.querySelectorAll<HTMLElement>('button,[role=menuitem]'),
  ).find((el) => el.textContent === text)
  if (!item) throw Error('Missing ' + text)
  return act(() => {
    item.click()
  })
}
async function menu(pair = row(), live = true) {
  await render(pair, live)
  await act(() => {
    container.querySelector('button')!.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        bubbles: true,
        cancelable: true,
      }),
    )
  })
}
const content = () => document.body.textContent

test('only opening a check subscribes, corrections replace the boards and dismiss stale time entry', async () => {
  await menu()
  expect(db.query).not.toHaveBeenCalled()
  await click('Check decklists')
  expect(db.query).toHaveBeenLastCalledWith(expect.anything(), {
    ...pairing,
    observation: expect.any(String),
  })
  for (const label of [
    '#north',
    '#south',
    'Maindeck 60',
    'Sideboard 2',
    'Mountain',
    'Sideboard 0',
    'Island',
    'Forest',
  ])
    expect(content()).toContain(label)
  expect(
    document.querySelector('[role=dialog]')?.hasAttribute('data-sentry-block'),
  ).toBe(true)
  await click('Add time extension')
  db.query.mockReturnValue(review(2))
  await render()
  expect(content()).not.toContain('Forest')
  expect(content()).toContain('Plains')
  expect(content()).toContain('Staff correction')
  expect(content()).toContain('A decklist changed')
  expect(document.querySelector('form')).toBeNull()
  expect(db.save).not.toHaveBeenCalled()
  await click('Add time extension')
  await click('Add extension')
  expect(db.save).toHaveBeenCalledWith({
    matchId: 'match',
    expectedRevision: 0,
    minutes: 5,
    expectedDeckCheck: { ...pairing, revisions: [2, 1] },
  })
  expect(content()).toContain('Plains')
})

test('missing, paper and guest are separate states and losing access removes private data and the form', async () => {
  await menu()
  await click('Check decklists')
  const [north, south] = review().players
  for (const exception of ['paper', 'guest']) {
    db.query.mockReturnValue({
      collecting: true,
      players: [
        { ...north, list: null, exception },
        { ...south, list: null },
      ],
    })
    await render()
    expect(content()).toContain(
      exception === 'paper' ? 'paper decklist' : 'guest exception',
    )
    expect(content()).toContain('No decklist submitted.')
  }
  db.query.mockReturnValue(review(3))
  await render()
  await click('Add time extension')
  db.query.mockReturnValue(null)
  await render()
  expect(content()).not.toMatch(/Sam|Island|Plains|extension/)
  expect(document.querySelector('form')).toBeNull()
  expect(content()).toContain('no longer available')
})

test.each(['registration', 'match', 'table'])(
  'a changed %s never retargets the open check',
  async (changed) => {
    await menu()
    await click('Check decklists')
    await click('Add time extension')
    const next = row()
    if (changed === 'registration')
      next.players[0].playerId = next.players[1].playerId
    if (changed === 'match') next.match._id = 'other' as typeof next.match._id
    if (changed === 'table') next.match.tableNumber = 9
    await render(next)
    expect(content()).not.toMatch(/Forest|Island|extension/)
    expect(db.query).toHaveBeenLastCalledWith(expect.anything(), 'skip')
  },
)

test.each(['bye', 'unreleased', 'finished'])(
  '%s pairings have no check action',
  async (state) => {
    const pair = row()
    if (state === 'bye') pair.players[0].isBye = true
    if (state === 'finished') pair.match.matchStatus = 'completed'
    await menu(pair, state !== 'unreleased')
    expect(content()).toContain('Enter result')
    expect(content()).not.toContain('Check decklists')
  },
)

test('a disconnect hides cached lists and cancels a time draft through reconnect', async () => {
  await menu()
  await click('Check decklists')
  const first = db.query.mock.lastCall![1].observation
  await click('Add time extension')
  for (const connected of [false, true]) {
    db.connection.mockReturnValue({
      isWebSocketConnected: connected,
      connectionCount: connected ? 2 : 1,
    })
    await render()
    expect(content()).toContain('Connection interrupted')
    expect(content()).not.toMatch(/Forest|Island|extension/)
    expect(db.query).toHaveBeenLastCalledWith(expect.anything(), 'skip')
  }

  await click('Close')
  db.query.mockImplementation((_, args) =>
    args.observation === first ? review() : undefined,
  )
  await menu()
  await click('Check decklists')
  expect(db.query.mock.lastCall![1].observation).not.toBe(first)
  expect(content()).toContain('Loading decklists')
  expect(content()).not.toMatch(/Forest|Island|extension/)
  db.query.mockReturnValue(null)
  await render()
  expect(content()).toContain('no longer available')
  expect(content()).not.toMatch(/Forest|Island|extension/)
})

test('each declaration belongs to its own list and a declaration-only correction drops an open time draft', async () => {
  const keruga = 'Keruga, the Macrosage'
  const gyruda = 'Gyruda, Doom of Depths'
  const restriction =
    'Your starting deck contains only cards with mana value 3 or greater and land cards.'
  const sideboard = [
    { name: keruga, quantity: 2 },
    { name: gyruda, quantity: 1 },
  ]
  const info = { updatedAt: Date.now() - 120000, lacksAbility: false }
  const [north, south] = review().players
  const first = {
    ...north,
    list: {
      ...north.list,
      sideboard,
      companion: keruga,
      companionInfo: { ...info, restriction },
    },
  }
  const second = {
    ...south,
    list: { ...south.list, sideboard, companion: gyruda },
  }
  db.query.mockReturnValue({ collecting: true, players: [first, second] })
  await menu()
  await click('Check decklists')
  const seat = (index: number) =>
    document.querySelectorAll('[role="dialog"] section')[index].textContent
  expect(seat(0)).toContain('Declared Companion · ' + keruga)
  expect(seat(0)).toContain('Check the starting deck')
  expect(seat(0)).toContain(restriction)
  expect(seat(0)).toContain('Sideboard 3')
  expect(seat(1)).toContain('Declared Companion · ' + gyruda)
  expect(seat(1)).not.toContain(restriction)
  expect(seat(1)).toContain('Card data is unavailable')
  expect(seat(1)).toContain('Verify the Companion ability')
  await click('Add time extension')
  const corrected = {
    ...second,
    revision: 2,
    list: {
      ...second.list,
      corrected: true,
      companion: keruga,
      companionInfo: { ...info, delayed: true, restriction },
    },
  }
  db.query.mockReturnValue({ collecting: true, players: [first, corrected] })
  await render()
  expect(document.querySelector('form')).toBeNull()
  expect(db.save).not.toHaveBeenCalled()
  expect(seat(1)).toContain('Staff correction')
  expect(seat(1)).toContain('Declared Companion · ' + keruga)
  expect(seat(1)).toContain('Card updates are delayed')
  expect(seat(1)).toContain(restriction)
  expect(seat(1)).not.toContain('Declared Companion · ' + gyruda)
  await click('Add time extension')
  await click('Add extension')
  expect(db.save).toHaveBeenCalledWith({
    matchId: 'match',
    expectedRevision: 0,
    minutes: 5,
    expectedDeckCheck: { ...pairing, revisions: [1, 2] },
  })
  db.query.mockReturnValue({
    collecting: true,
    players: [
      first,
      {
        ...south,
        revision: 3,
        list: { ...south.list, sideboard, corrected: true },
      },
    ],
  })
  await render()
  expect(seat(1)).toContain('Sideboard 3')
  expect(seat(1)).not.toMatch(/Declared Companion|starting deck|delayed/)
})

test('an expired catalog defers a negative ability check and a paper exception never shows a declaration', async () => {
  const [north, south] = review().players
  const show = (updatedAt: number) => {
    db.query.mockReturnValue({
      collecting: true,
      players: [
        { ...north, list: null, exception: 'paper' },
        {
          ...south,
          list: {
            ...south.list,
            sideboard: [{ name: 'Forest', quantity: 1 }],
            companion: 'Forest',
            companionInfo: { updatedAt, lacksAbility: true },
          },
        },
      ],
    })
  }
  show(Date.now() - 120000)
  await menu()
  await click('Check decklists')
  expect(content()).toContain('paper decklist')
  expect(content().match(/Declared Companion/g)).toHaveLength(1)
  expect(content()).toContain('lacks the Companion ability')
  show(0)
  await render()
  expect(content()).toContain('Card updates are delayed')
  expect(content()).toContain('Verify the Companion ability')
  expect(content()).not.toContain('lacks the Companion ability')
})

test('a result retires the open check with an explanation and removes its time form', async () => {
  await menu()
  await click('Check decklists')
  await click('Add time extension')
  const completed = row()
  completed.match.matchStatus = 'completed'
  await render(completed)
  expect(content()).toContain('no longer available')
  expect(content()).not.toMatch(/Forest|Island|extension/)
  expect(document.querySelector('form')).toBeNull()
  await render()
  expect(db.query).toHaveBeenLastCalledWith(expect.anything(), 'skip')
  expect(content()).toContain('no longer available')
})

test('closing a check during the menu exit restores pointer input', async () => {
  // Radix reads a live animation name to decide whether to keep the menu
  // mounted until animationend. jsdom returns a snapshot and runs no CSS.
  const computed = getComputedStyle
  vi.stubGlobal('getComputedStyle', (node: HTMLElement) => {
    const style = computed(node)
    if (node.getAttribute('role') === 'menu') {
      Object.defineProperty(style, 'animationName', {
        get: () =>
          node.style.animationName ||
          (node.dataset.state === 'closed' ? 'exit' : 'enter'),
      })
    }
    return style
  })
  const before = document.body.style.pointerEvents
  await menu()
  await click('Check decklists')
  expect(document.body.style.pointerEvents).toBe('none')
  await click('Close')
  expect(document.querySelector('[role=dialog]')).toBeNull()
  expect(document.body.style.pointerEvents).toBe(before)
})

test('after a later draft the check says why there is no list and still grants time', async () => {
  const { players } = review()
  db.query.mockReturnValue({
    collecting: true,
    outdated: true,
    players: players.map((player) => ({ ...player, list: null })),
  })
  await menu()
  await click('Check decklists')
  expect(content()).toContain('Players have drafted again')
  expect(content()).not.toContain('No decklist submitted')
  await click('Add time extension')
  expect(document.querySelector('form')).not.toBeNull()
})
