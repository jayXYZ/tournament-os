// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { getFunctionName } from 'convex/server'
import { ConvexError } from 'convex/values'
import { toast } from 'sonner'
import { PairingsPublicationCard } from '../settings/pairings-publication-card'
import { PairingsTable } from './pairings-table'
import { ReminderOffset, TableClock, TableDetails } from './table-details'
import { TableStatusDialog } from './table-status-dialog'
import type {
  Doc,
  Id,
} from '@paper-pairings/backend/convex/_generated/dataModel'
import type { ReactNode } from 'react'
import type { RoundTimerState } from '@paper-pairings/shared/timer-utils'
import type { PairingRow } from './pairing-row'
import { unmountDialogRoot } from '@/test/unmount-dialog-root'

const db = vi.hoisted(() => ({
  rows: [] as Array<PairingRow>,
  labels: [] as Array<{ registrationId: string; label: string }> | undefined,
  board: undefined as { nextStartingTable: number } | undefined,
  save: vi.fn().mockResolvedValue('match'),
}))
vi.mock('convex/react', async () => {
  const { queriesThrough } = await import('@/test/queries-through')
  const mock = {
    useQuery: (query: Parameters<typeof getFunctionName>[0]) =>
      getFunctionName(query) === 'tournaments/rounds:getPairingsBoard'
        ? db.board
        : getFunctionName(query) === 'tournaments/rounds:listRoundPlayerLabels'
          ? db.labels
          : db.rows,
    useMutation: () => db.save,
  }
  return { ...mock, useQueries: queriesThrough(mock.useQuery) }
})
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const tournamentId = 'event' as PairingRow['match']['tournamentId']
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
  await unmountDialogRoot(root)
  vi.useRealTimers()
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

function renderTables(timer: RoundTimerState | null, round = roundId) {
  return act(() =>
    root.render(
      <TableClock value={timer}>
        <PairingsTable
          tournamentId={tournamentId}
          roundId={round}
          matchSlices={1}
          bestOf={3}
          allowDraws
          canEditPairings={false}
          canEnterResults
          isPublishedLiveRound
        />
      </TableClock>,
    ),
  )
}

test('staff see and search the organizer label once both reads load', async () => {
  const match = pairing(1)
  match.players[0].playerId = 'reg-1' as Id<'tournamentRegistrations'>
  db.rows = [match, pairing(2)]
  db.labels = undefined
  await renderTables(null)
  expect(container.textContent).not.toContain('North 1')
  db.labels = [{ registrationId: 'reg-1', label: 'Jane Doe (Nightfall)' }]
  await renderTables(null)
  const table = container.querySelector('tbody')!
  expect(table.textContent).toContain('Jane Doe (Nightfall)')
  expect(table.textContent).toContain('South 1')
  expect(container.textContent).not.toContain('North 1')
  await input(container.querySelector('input[type=search]')!, 'jane')
  expect(table.textContent).toContain('Jane Doe (Nightfall)')
  expect(table.textContent).not.toContain('North 2')
  db.labels = []
})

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
  expect(table.textContent).toContain('North 12')
  await input(search, '#2')
  expect(table.rows).toHaveLength(1)
  await input(search, 'north')
  await act(() =>
    Array.from(container.querySelectorAll('button'))
      .find((node) => node.textContent === 'Next')!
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

test('bare numbers also find numeric names while explicit table searches stay precise', async () => {
  const guest = pairing(3)
  guest.players[0].playerName = '007'
  db.rows = [guest, pairing(7)]
  await renderTables(null)
  const table = container.querySelector('tbody')!
  const search =
    container.querySelector<HTMLInputElement>('input[type=search]')!
  await input(search, '007')
  expect(table.rows).toHaveLength(2)
  expect(table.textContent).toContain('007')
  for (const query of ['#007', 'Table 007']) {
    await input(search, query)
    expect(table.rows).toHaveLength(1)
    expect(table.textContent).toContain('North 7')
  }
})

test('Pairings shows the live extension, pause, overtime credit, restart and removal on an empty table', async () => {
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
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  vi.setSystemTime(endsAt + 419000)
  const local = (ms: number) =>
    new Intl.DateTimeFormat(undefined, {
      hour: 'numeric',
      minute: '2-digit',
    }).format(ms)
  async function check(timer: RoundTimerState | null, label: string) {
    await renderTables(timer)
    const table = container.querySelector('tbody')!
    expect(
      table.getElementsByClassName('print:hidden')[0].textContent,
    ).toContain('Empty · result missing')
    expect(table.textContent).toContain('+5 min')
    expect(table.textContent).toContain(label)
  }
  await check(null, 'waiting for round timer')
  await check(
    { ...base, kind: 'running', endsAt },
    `ends ${local(endsAt + 420000)}`,
  )
  await act(() => vi.advanceTimersByTimeAsync(2100))
  const table = container.querySelector('tbody')!
  expect(table.textContent).toContain(
    `overtime · deadline ${local(endsAt + 420000)}`,
  )
  expect(table.textContent).toContain('Unreported')
  await check(
    { ...base, kind: 'paused', remainingMs: -120000 },
    'paused · 5:00 left',
  )
  await check(
    { ...base, kind: 'paused', remainingMs: -480000 },
    'paused · +1:00 overtime',
  )
  row.match.timeExtension.overtimeCreditMs = 0
  vi.setSystemTime(endsAt)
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
})

function completed(number: number) {
  const row = pairing(number)
  row.match.matchStatus = 'completed'
  row.players[0].gameWins = 2
  row.players[1].gameWins = 0
  return row
}

test('the outstanding filter lists only tables the round is waiting on', async () => {
  const bye = completed(0)
  delete bye.match.tableNumber
  bye.players = [{ ...bye.players[0], playerName: 'Lone Bye', isBye: true }]
  db.rows = [completed(1), pairing(2), pairing(3), bye]
  await renderTables(null)
  const table = container.querySelector('tbody')!
  expect(table.rows).toHaveLength(4)
  const filter = button('Waiting on 2 tables')
  expect(filter.getAttribute('aria-pressed')).toBe('false')
  await act(() => filter.click())
  expect(filter.getAttribute('aria-pressed')).toBe('true')
  expect(table.rows).toHaveLength(2)
  expect(table.textContent).not.toContain('North 1')
  expect(table.textContent).not.toContain('Lone Bye')

  db.rows = [completed(1), completed(2), pairing(3), bye]
  await renderTables(null)
  expect(filter.textContent).toBe('Waiting on 1 table')
  expect(table.rows).toHaveLength(1)
  db.rows = [completed(1), completed(2), completed(3), bye]
  await renderTables(null)
  expect(table.textContent).toBe('Every result is in.')

  // The next round opens with every table showing.
  db.rows = [pairing(1), completed(2)]
  await renderTables(null, 'next' as typeof roundId)
  expect(table.rows).toHaveLength(2)
  await held(1)
  expect(container.textContent).not.toContain('Waiting on')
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

test('reminder preview follows the adjusted live clock only', async () => {
  const row = pairing(1)
  const endsAt = new Date(2030, 1, 1, 15, 0).getTime()
  const timer = {
    roundId,
    startedAt: 0,
    kind: 'running' as const,
    durationMs: 60000,
    endsAt,
  }
  const local = (minutes: number) =>
    new Intl.DateTimeFormat(undefined, {
      hour: 'numeric',
      minute: '2-digit',
    }).format(endsAt + minutes * 60000)
  const show = () =>
    act(() =>
      root.render(
        <ReminderOffset value={2}>
          <TableClock value={timer}>
            <TableDetails match={row.match} />
          </TableClock>
        </ReminderOffset>,
      ),
    )
  await show()
  expect(container.textContent).toContain('Reminder · ' + local(2))
  row.match.timeExtension = {
    extensionMs: 300000,
    overtimeCreditMs: 0,
    setAt: 1,
    setByUserId: 'staff' as NonNullable<
      PairingRow['match']['timeExtension']
    >['setByUserId'],
  }
  await show()
  expect(container.textContent).toContain('Reminder · ' + local(7))
  row.match.tableEmpty = true
  await show()
  expect(container.textContent).not.toContain('Reminder')
})

function button(label: string) {
  return Array.from(document.querySelectorAll('button')).find(
    (node) => node.textContent.trim() === label,
  )!
}

test('staff save the next starting number and cannot change it after cancellation', async () => {
  const render = (lifecycle: string, startingTable?: number) =>
    act(() =>
      root.render(
        <PairingsPublicationCard
          tournament={
            {
              _id: 'event',
              lifecycle,
              startingTable,
              autoPublishPairings: false,
            } as Doc<'tournaments'>
          }
        />,
      ),
    )
  await render('in_progress')
  const number = container.querySelector<HTMLInputElement>('#starting-table')!
  expect(number.value).toBe('1')
  await input(number, '0')
  expect(button('Save starting table').disabled).toBe(true)
  await input(number, '101')
  await act(() => button('Save starting table').click())
  expect(db.save).toHaveBeenCalledExactlyOnceWith({
    tournamentId: 'event',
    table: 101,
    expectedTable: null,
  })
  await render('cancelled', 101)
  expect(
    container.querySelector<HTMLInputElement>('#starting-table')!.disabled,
  ).toBe(true)
})

test('a convention event shows its automatic table and can return to it', async () => {
  const render = (startingTable?: number, conventionId = 'convention') =>
    act(() =>
      root.render(
        <PairingsPublicationCard
          tournament={
            {
              _id: 'event',
              publicCode: 'ABC123',
              conventionId: conventionId || undefined,
              lifecycle: 'upcoming',
              registration: 'open',
              startingTable,
              autoPublishPairings: false,
            } as Doc<'tournaments'>
          }
        />,
      ),
    )
  const number = () =>
    container.querySelector<HTMLInputElement>('#starting-table')!
  db.board = { nextStartingTable: 51 }
  // Attaching while Settings is open must not leave the standalone default.
  await render(undefined, '')
  expect(number().value).toBe('1')
  await render()
  expect(number().value).toBe('')
  expect(number().placeholder).toBe('Auto (51)')
  expect(button('Save starting table').disabled).toBe(true)
  await input(number(), '1')
  await act(() => button('Save starting table').click())
  expect(db.save).toHaveBeenLastCalledWith({
    tournamentId: 'event',
    table: 1,
    expectedTable: null,
  })
  await render(1)
  await input(number(), '')
  await act(() => button('Save starting table').click())
  expect(db.save).toHaveBeenLastCalledWith({
    tournamentId: 'event',
    table: null,
    expectedTable: 1,
  })
  await render(5, '')
  await input(number(), '1')
  await act(() => button('Save starting table').click())
  expect(db.save).toHaveBeenLastCalledWith({
    tournamentId: 'event',
    table: null,
    expectedTable: 5,
  })
})

function held(revision: number, swiss = true) {
  return act(() =>
    root.render(
      <PairingsTable
        tournamentId={tournamentId}
        roundId={roundId}
        matchSlices={1}
        bestOf={3}
        allowDraws={swiss}
        canEditPairings={swiss}
        canEnterResults
        isPublishedLiveRound={false}
        heldRevision={revision}
      />,
    ),
  )
}

test('review both tables across filters and swap a held bracket without editing seats', async () => {
  db.rows = [pairing(101), pairing(222)]
  await held(4, false)
  await input(container.querySelector('input')!, '#101')
  expect(container.textContent).not.toContain('North 222')
  await act(() => button('Change table').click())
  const dialog = document.querySelector('[role=dialog]')!
  const [from, to] = dialog.querySelectorAll('input')
  await input(from, '101')
  await input(to, '222')
  expect(dialog.textContent).toContain('North 101 vs South 101')
  expect(dialog.textContent).toContain('North 222 vs South 222')
  await act(() => button('Swap tables').click())
  expect(db.save).toHaveBeenCalledExactlyOnceWith({
    roundId,
    matchId: 'match-101',
    from: 101,
    to: 222,
    expectedOccupant: 'match-222',
    expectedRevision: 4,
  })
  expect(toast.success).toHaveBeenCalledWith(
    expect.stringContaining('Swapped'),
    expect.objectContaining({
      description: expect.stringContaining('Replace printed'),
    }),
  )
  await renderTables(null)
  expect(container.textContent).toContain('Released tables are locked')
  expect(button('Change table')).toBeUndefined()
})

test('held moves show award and fixed refusals and cannot silently retarget a stale form', async () => {
  const scored = pairing(2)
  scored.match.matchStatus = 'completed'
  db.rows = [pairing(1), scored]
  await held(0)
  await act(() => button('Change table').click())
  const dialog = document.querySelector('[role=dialog]')!
  const [from, to] = dialog.querySelectorAll('input')
  await input(from, '1')
  await input(to, '2')
  expect(dialog.textContent).toContain('result or award')
  expect(button('Swap tables').disabled).toBe(true)
  await input(to, '55')
  expect(dialog.textContent).toContain('Free in this round')
  db.save.mockRejectedValueOnce(
    new ConvexError('Table 1 is fixed. Review the request in Registrations.'),
  )
  await act(() => button('Move match').click())
  expect(db.save).toHaveBeenCalledExactlyOnceWith({
    roundId,
    matchId: 'match-1',
    from: 1,
    to: 55,
    expectedRevision: 0,
    expectedOccupant: null,
  })
  expect(dialog.querySelector('[role=alert]')?.textContent).toContain('fixed')
  await input(to, '57')
  await held(1)
  expect(dialog.textContent).toContain('Pairings changed')
  expect(button('Move match').disabled).toBe(true)
})
