// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { PrintedRounds } from './printed-rounds'
import { RoundPrintDialog } from './round-print-dialog'
import type { RoundPrint } from './round-sheet'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import { unmountDialogRoot } from '@/test/unmount-dialog-root'

const mocks = vi.hoisted(() => ({
  read: vi.fn(),
  query: vi.fn(),
  print: vi.fn(),
}))
vi.mock('convex/react', () => ({
  useQuery: mocks.read,
  useConvex: () => ({ query: mocks.query }),
}))

const names = [
  'Alex Young',
  'Adams, Pat',
  'Zoe Adams',
  'Bo',
  'Éva O’Reilly',
  'Bo',
  'Unnamed player',
  'A'.repeat(120) + ' García',
]
function field(count = 8): Extract<RoundPrint, { kind: 'pairings' }> {
  const player = (number: number) => ({
    name: names[number - 1] ?? `Player ${number} Smith`,
    number,
  })
  return {
    kind: 'pairings',
    tournament: 'Winter Open',
    revision: 0,
    phase: 'Swiss',
    round: 'Round 1',
    held: true,
    bestOf: 3,
    tables: Array.from({ length: count }, (_, i) => ({
      table: i + 1,
      one: player(i * 2 + 1),
      two: player(i * 2 + 2),
    })),
    byes: [player(count * 2 + 1)],
    byeLabel: 'Bye',
  }
}

let root: ReturnType<typeof createRoot>
let container: HTMLDivElement
let live: RoundPrint | null
const tournamentId = 'event' as Id<'tournaments'>
const roundId = 'selected' as Id<'tournamentRounds'>

function render(id = roundId) {
  return act(() =>
    root.render(
      <PrintedRounds tournamentId={tournamentId}>
        <RoundPrintDialog
          key={live?.kind ?? 'pairings'}
          tournamentId={tournamentId}
          roundId={id}
          kind={live?.kind ?? 'pairings'}
        />
      </PrintedRounds>,
    ),
  )
}
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')!
const rows = () => Array.from(dialog().querySelectorAll('tbody tr'))
const button = (parent: HTMLElement, label: string) =>
  Array.from(parent.querySelectorAll('button')).find(
    (node) => node.textContent.trim() === label,
  )!
const open = () => act(() => button(container, 'Print').click())
const print = () =>
  act(async () => {
    button(dialog(), 'Print').click()
    await Promise.resolve()
  })
const choose = (index: number) =>
  act(() => dialog().querySelectorAll('input')[index].click())

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('print', mocks.print)
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  live = field()
  mocks.read.mockImplementation((_, args) => {
    if (args === 'skip') return undefined
    if (args.roundId) return live
    return {
      phases: [
        {
          rounds: live
            ? [{ _id: roundId, pairingRevision: live.revision }]
            : [],
        },
      ],
    }
  })
  mocks.query.mockImplementation(() => Promise.resolve(live))
  await render()
})
afterEach(async () => {
  await unmountDialogRoot(root)
  container.remove()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

test('held preview orders the full field by surname and stable number, then prints only the eight slips', async () => {
  await open()
  expect(dialog().textContent).toContain('Post the sheets')
  expect(dialog().textContent).toContain('17 players · 8 tables')
  expect(rows()).toHaveLength(17)
  for (const row of rows()) {
    expect(row.firstElementChild?.matches('th[scope="row"]')).toBe(true)
    expect(row.lastElementChild?.tagName).toBe('TD')
  }
  const players = rows().map((row) => row.firstElementChild?.textContent)
  expect(players.slice(0, 4)).toEqual([
    'Adams, Pat #2',
    'Zoe Adams #3',
    'Bo #4',
    'Bo #6',
  ])
  expect(players.at(-1)).toBe('Alex Young #1')
  expect(players).toContain('Éva O’Reilly #5')
  expect(players).toContain(names[7] + ' #8')
  expect(
    rows().find((row) => row.textContent.includes('#17'))?.lastElementChild
      ?.textContent,
  ).toBe('Bye')
  await choose(1)
  expect(rows().map((row) => row.firstElementChild?.textContent)).toEqual([
    '1',
    '2',
    '3',
    '4',
    '5',
    '6',
    '7',
    '8',
    'Bye',
  ])
  await choose(2)
  expect(rows()).toHaveLength(8)
  const printed: Array<string> = []
  mocks.print.mockImplementation(() => {
    printed.push(
      document.querySelector('[data-round-paper]:not([hidden])')!.textContent,
    )
  })
  await print()
  expect(printed).toHaveLength(1)
  expect(printed[0]).not.toMatch(/Post the sheets|held|#17|Print preview/)
  expect(printed[0].match(/Game wins/g)).toHaveLength(16)
  expect(printed[0].match(/Games drawn/g)).toHaveLength(8)
  expect(printed[0].match(/Judge needed/g)).toHaveLength(8)
  expect(printed[0]).toContain('Round 1 · Best of 3')
  // An asynchronous print dialog must still see the checked copy after
  // window.print() has returned, until printing finishes or is cancelled.
  expect(
    document.querySelector('[data-round-paper]:not([hidden])'),
  ).toBeTruthy()
  await act(() => {
    window.dispatchEvent(new Event('afterprint'))
  })
  expect(document.querySelector('[data-round-paper]:not([hidden])')).toBeNull()
  expect(mocks.query.mock.calls[0][1]).toMatchObject({
    roundId,
    tournamentId,
    kind: 'pairings',
  })
  expect(mocks.query.mock.calls[0][1].requestKey).not.toEqual(
    mocks.read.mock.calls.find(([, args]) => args !== 'skip')![1].requestKey,
  )
  expect(dialog().textContent).toContain('Pairings are held')
})

test('release alone leaves a preview valid, a later edit warns even after closing', async () => {
  await open()
  live = { ...field(), held: false }
  await render()
  expect(dialog().textContent).not.toContain('Post the sheets')
  await print()
  expect(mocks.print).toHaveBeenCalledOnce()
  await act(() => button(dialog(), 'Close').click())
  live = null
  await render()
  expect(container.textContent).toContain('Replace any printed copies')
})

test('a break followed by re-pairing cannot silently replace the preview', async () => {
  await open()
  live = null
  await render()
  live = field(10)
  await render()
  expect(dialog().textContent).toContain('Replace any printed copies')
  expect(button(dialog(), 'Print')).toBeUndefined()
})

test('a fallback round cannot take over an in-flight recheck', async () => {
  await open()
  let resolve!: (data: RoundPrint) => void
  const pending = new Promise<RoundPrint>((done) => {
    resolve = done
  })
  mocks.query.mockReturnValue(pending)
  await print()
  live = null
  await render('fallback' as Id<'tournamentRounds'>)
  await act(async () => {
    resolve(field())
    await pending
  })
  expect(mocks.print).not.toHaveBeenCalled()
  expect(dialog().textContent).toContain('Replace any printed copies')
})

test.each(['rewind', 'access revoked', 'edit'])(
  'fails closed on %s during recheck',
  async (reason) => {
    await open()
    if (reason === 'access revoked')
      mocks.query.mockRejectedValue(new Error('Unauthorized'))
    else mocks.query.mockResolvedValue(reason === 'edit' ? field(7) : null)
    await print()
    expect(mocks.print).not.toHaveBeenCalled()
    expect(dialog().querySelector('[role="alert"]')).toBeTruthy()
    expect(document.querySelector('[data-round-paper]')).toBeNull()
  },
)

test('a tableless walkover has a row and no slip', async () => {
  live = { ...field(0), byeLabel: 'Walkover' }
  await open()
  expect(rows()[0].textContent).toContain('Walkover')
  await choose(2)
  expect(dialog().textContent).toContain('no numbered tables')
  expect(button(dialog(), 'Print').disabled).toBe(true)
})

test('full standings keep stored ranks when rounded percentages tie', async () => {
  live = {
    kind: 'standings',
    tournament: 'Winter Open',
    revision: 0,
    phase: 'Swiss',
    round: 'Round 3',
    rows: Array.from({ length: 130 }, (_, i) => ({
      rank: i + 1,
      player: { name: `Player ${130 - i}`, number: 130 - i },
      matchWins: 2,
      matchLosses: 0,
      matchDraws: 1,
      matchPoints: 7,
      opponentMatchWinPct: 0.6669 - i / 1000000,
      gameWinPct: 0.6,
      opponentGameWinPct: 0.45,
    })),
  }
  await render()
  await open()
  expect(rows()).toHaveLength(130)
  expect(rows()[0].textContent).toContain('Player 130 #130')
  expect(rows()[129].textContent).toContain('Player 1 #1')
  expect(rows()[0].textContent).toContain('66.7%')
  expect(rows()[129].textContent).toContain('66.7%')
  expect(dialog().querySelector('input')).toBeNull()
})

test('the timeline advancing keeps the original round pinned', async () => {
  await open()
  await render('next' as Id<'tournamentRounds'>)
  await print()
  expect(mocks.print).toHaveBeenCalledOnce()
  expect(mocks.query.mock.calls[0][1].roundId).toEqual(roundId)
})

test('warnings survive cancelled prints, historical rounds and switching to standings', async () => {
  const historical = 'historical' as Id<'tournamentRounds'>
  let revision = 0
  mocks.read.mockImplementation((_, args) => {
    if (args === 'skip') return undefined
    if (args.roundId) return live
    return {
      phases: [
        {
          rounds: [
            { _id: roundId, pairingRevision: revision },
            { _id: historical, roundStatus: 'completed', updatedAt: 0 },
          ],
        },
      ],
    }
  })
  async function attempt() {
    await open()
    await print()
    await act(() => {
      window.dispatchEvent(new Event('afterprint'))
    })
    await act(() => button(dialog(), 'Close').click())
  }
  await attempt()
  live = { ...field(), round: 'Round 0', held: false }
  await render(historical)
  await attempt()
  expect(container.querySelector('[role=alert]')).toBeNull()
  revision++
  live = {
    kind: 'standings',
    round: 'Round 0',
    phase: 'Swiss',
    tournament: 'Winter Open',
    revision: 0,
    rows: [
      {
        rank: 1,
        player: { name: 'Zoe Adams', number: 3 },
        matchWins: 1,
        matchLosses: 0,
        matchDraws: 0,
        matchPoints: 3,
        opponentMatchWinPct: 0.33,
        gameWinPct: 1,
        opponentGameWinPct: 0.33,
      },
    ],
  }
  await render(historical)
  expect(container.textContent).toContain('Round 1 pairings changed')
  await attempt()
  live = { ...field(7), revision }
  await render()
  await attempt()
  expect(container.textContent).toContain('Replace any printed copies')
  await act(() => button(container, 'Dismiss').click())
  expect(container.querySelector('[role=alert]')).toBeNull()
  revision++
  await render()
  expect(container.textContent).toContain('Replace any printed copies')
})

test('offline rechecks time out and late replies cannot print', async () => {
  await open()
  vi.useFakeTimers()
  let resolve!: (data: RoundPrint) => void
  mocks.query.mockReturnValue(
    new Promise<RoundPrint>((done) => {
      resolve = done
    }),
  )
  await print()
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10001)
  })
  expect(dialog().textContent).toContain('Could not verify')
  await act(async () => {
    resolve(field())
    await Promise.resolve()
  })
  expect(mocks.print).not.toHaveBeenCalled()
})

test('long rows are carried whole to another page with its own heading', async () => {
  const height = vi
    .spyOn(HTMLElement.prototype, 'offsetHeight', 'get')
    .mockReturnValue(300)
  try {
    await open()
    await print()
    const pages = Array.from(
      document.querySelectorAll('[data-round-paper] section'),
    )
    expect(pages).toHaveLength(9)
    for (const page of pages) {
      expect(page.querySelector('thead')?.textContent).toContain('Winter Open')
      expect(page.querySelectorAll('tbody tr').length).toBeLessThanOrEqual(2)
    }
  } finally {
    height.mockRestore()
  }
})

test('an empty round cannot send a blank page to the printer', async () => {
  live = { ...field(0), byes: [] }
  await open()
  for (const i of [0, 1, 2]) {
    await choose(i)
    expect(dialog().textContent).toMatch(/no pairings|no numbered tables/)
    expect(button(dialog(), 'Print').disabled).toBe(true)
    await print()
  }
  expect(mocks.query).not.toHaveBeenCalled()
  expect(mocks.print).not.toHaveBeenCalled()
})

test.each([true, false])(
  'sparse table numbers survive every sheet format (held %s)',
  async (held) => {
    const sheet = field(2)
    sheet.held = held
    sheet.tables[1].table = 37
    live = sheet
    await open()
    expect(
      rows().find((row) => row.textContent.includes('#3'))?.lastElementChild
        ?.textContent,
    ).toBe('37')
    await choose(1)
    expect(rows()[1].firstElementChild?.textContent).toBe('37')
    await choose(2)
    expect(rows()[1].textContent).toContain('Table 37')
    expect(rows()[1].textContent).toContain('#3')
    expect(dialog().textContent).not.toMatch(/fixed|accessible|reservation/i)
  },
)

test('a held swap retires the slip preview even when table numbers and count stay the same', async () => {
  await open()
  await choose(2)
  const sheet = field()
  const [one, two] = sheet.tables
  sheet.tables[0] = { ...two, table: 1 }
  sheet.tables[1] = { ...one, table: 2 }
  live = { ...sheet, revision: 1 }
  await render()
  expect(dialog().textContent).toContain('Replace any printed copies')
  expect(button(dialog(), 'Print')).toBeUndefined()
  await act(() => button(dialog(), 'Close').click())
  await open()
  await choose(2)
  expect(rows()[0].textContent).toContain('#3')
  expect(rows()[1].textContent).toContain('#1')
})
