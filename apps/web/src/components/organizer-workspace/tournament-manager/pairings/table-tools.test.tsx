// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { OverviewLedger } from '../overview-ledger'
import { PairingsTable } from './pairings-table'
import { TableClock } from './table-details'
import { TableStatusDialog } from './table-status-dialog'
import type { ReactNode } from 'react'
import type { RoundTimerState } from '@paper-pairings/shared/timer-utils'
import type { PairingRow } from './pairing-row'

const db = vi.hoisted(() => ({
  rows: [] as Array<PairingRow>,
  save: vi.fn().mockResolvedValue('match'),
}))
vi.mock('convex/react', () => ({
  useQuery: () => db.rows,
  useMutation: () => db.save,
}))
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const roundId = 'round' as PairingRow['match']['tournamentRoundId']
function pairing(number: number) {
  return {
    match: {
      _id: `match-${number}`,
      tournamentRoundId: roundId,
      matchStatus: 'upcoming',
      tableNumber: number,
    },
    players: [
      { playerName: `North ${number}` },
      { playerName: `South ${number}` },
    ],
  } as PairingRow
}

let root: ReturnType<typeof createRoot>
let container: HTMLDivElement

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  db.save.mockClear()
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

function input(element: HTMLInputElement, value: string) {
  return act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(element, value)
    element.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

function renderTables(timer: RoundTimerState | null) {
  const props = { roundId, bestOf: 3 as const, allowDraws: true }
  return act(() =>
    root.render(
      <TableClock value={timer}>
        <PairingsTable
          {...props}
          canEditPairings={false}
          canEnterResults
          isPublishedLiveRound
        />
        <OverviewLedger {...props} publicCode="EVENT1" roundLabel="Round 1">
          {null}
        </OverviewLedger>
      </TableClock>,
    ),
  )
}

test('search covers the whole round and preserves page and filter across live updates', async () => {
  db.rows = Array.from({ length: 30 }, (_, i) => pairing(i + 1))
  await renderTables(null)
  const table = container.querySelector('tbody')!
  const search =
    container.querySelector<HTMLInputElement>('input[type=search]')!
  expect(search.getAttribute('aria-label')).toMatch(/players.*table/)
  expect(table.textContent).not.toContain('North 27')
  for (const query of ['27', 'Table 27', '#27', 'sOUTH 27']) {
    await input(search, query)
    expect(table.rows).toHaveLength(1)
    expect(table.textContent).toContain('North 27')
    expect(table.textContent).toContain('South 27')
    expect(table.textContent).toContain('Unreported')
  }
  await input(search, '2')
  expect(table.rows).toHaveLength(1)
  await input(search, 'north')
  await act(() =>
    Array.from(container.querySelectorAll('button'))
      .find((button) => button.textContent === 'Next')!
      .click(),
  )
  const changed = pairing(27)
  changed.match.matchStatus = 'completed'
  changed.players[0].gameWins = 2
  changed.players[1].gameWins = 1
  db.rows = db.rows.map((row, index) => (index === 26 ? changed : row))
  await renderTables(null)
  expect(search.value).toBe('north')
  expect(table.textContent).toContain('North 27 wins 2–1')
  expect(table.rows).toHaveLength(5)
})

test('Pairings and Overview show the same live extension, pause, overtime credit, restart and removal on an empty table', async () => {
  const row = pairing(7)
  row.match.tableEmpty = true
  row.match.timeExtension = {
    extensionMs: 300000,
    overtimeCreditMs: 120000,
    setAt: 1,
    setByUserId: 'staff' as NonNullable<
      PairingRow['match']['timeExtension']
    >['setByUserId'],
  }
  db.rows = [row]
  const base = { roundId, startedAt: 0, durationMs: 60000 }
  const endsAt = new Date(2030, 1, 1, 15, 40).getTime()
  const local = (ms: number) =>
    new Intl.DateTimeFormat(undefined, {
      hour: 'numeric',
      minute: '2-digit',
    }).format(ms)
  async function check(timer: RoundTimerState | null, label: string) {
    await renderTables(timer)
    for (const element of [
      container.querySelector('tbody')!,
      container.querySelector('li')!,
    ]) {
      expect(element.textContent).toContain('Empty · result missing')
      expect(element.textContent).toContain('+5 min')
      expect(element.textContent).toContain(label)
    }
  }
  await check(null, 'waiting for round timer')
  await check(
    { ...base, kind: 'running', endsAt },
    `ends ${local(endsAt + 420000)}`,
  )
  await check(
    { ...base, kind: 'paused', remainingMs: -120000 },
    'paused · 5:00 left',
  )
  await check(
    { ...base, kind: 'paused', remainingMs: -480000 },
    'paused · +1:00 overtime',
  )
  row.match.timeExtension.overtimeCreditMs = 0
  db.rows = [row]
  await check(
    { ...base, kind: 'running', endsAt },
    `ends ${local(endsAt + 300000)}`,
  )
  delete row.match.timeExtension
  db.rows = [row]
  await renderTables(null)
  expect(container.textContent).not.toContain('+5 min')
  expect(container.textContent).toContain('Waiting on 1 table')
  expect(
    container.querySelector('[aria-label="Enter result for table 7"]'),
  ).toBeTruthy()
})

test('an open form never flips its action or submits a stale revision', async () => {
  const row = pairing(9)
  const close = vi.fn()
  const render = (current: PairingRow) =>
    act(() =>
      root.render(
        <TableStatusDialog
          row={current}
          onClose={close}
          onCloseAutoFocus={vi.fn()}
        />,
      ),
    )
  await render(row)
  const field = document.querySelector<HTMLInputElement>('[role=dialog] input')!
  await input(field, '  Check slip  ')
  const submit = document.querySelector<HTMLButtonElement>(
    '[role=dialog] button[type=submit]',
  )!
  const other = pairing(9)
  other.match.tableEmpty = true
  other.match.tableStatusRevision = 1
  await render(other)
  expect(submit.textContent).toBe('Mark table empty')
  expect(submit.disabled).toBe(true)
  expect(field.value).toBe('  Check slip  ')
  expect(document.querySelector('[role=alert]')).toBeTruthy()
  await act(() => submit.click())
  expect(db.save).not.toHaveBeenCalled()
  await act(() => root.render(null))
  await render(other)
  await input(
    document.querySelector<HTMLInputElement>('[role=dialog] input')!,
    '  Resumed  ',
  )
  await act(() =>
    document
      .querySelector<HTMLButtonElement>('[role=dialog] button[type=submit]')!
      .click(),
  )
  expect(db.save).toHaveBeenCalledWith({
    matchId: 'match-9',
    roundId,
    empty: false,
    expectedRevision: 1,
    note: 'Resumed',
  })
  expect(close).toHaveBeenCalledOnce()
})
