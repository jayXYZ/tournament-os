// @vitest-environment jsdom
import { act, createRef } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { CurrentMatchCard } from '../player-controller/current-match-card'
import { ReportResultDialog } from '../player-controller/report-result-dialog'
import { EnterResultDialog } from '../organizer-workspace/tournament-manager/pairings/enter-result-dialog'
import { PairingsTable } from '../organizer-workspace/tournament-manager/pairings/pairings-table'
import type { RefObject } from 'react'
import type * as Router from '@tanstack/react-router'
import type { MyActiveMatch } from '@paper-pairings/core'
import type { PairingRow } from '../organizer-workspace/tournament-manager/pairings/pairing-row'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { BestOf } from '@paper-pairings/shared/match-structure'
import { unmountDialogRoot } from '@/test/unmount-dialog-root'

const save = vi.hoisted(() => vi.fn())
const pairings = vi.hoisted(() => vi.fn())
vi.mock(import('@paper-pairings/core'), async (original) => ({
  ...(await original()),
  useReportResult: () => save,
}))
vi.mock('convex/react', async () => {
  const { queriesThrough } = await import('@/test/queries-through')
  const mock = { useMutation: () => save, useQuery: pairings }
  return { ...mock, useQueries: queriesThrough(mock.useQuery) }
})
vi.mock('@tanstack/react-router', async (original) => ({
  ...(await original<typeof Router>()),
  Link: () => null,
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
const intentional = 'Submit intentional draw (0–0–3)'
const matchId = 'match' as Id<'tournamentMatches'>
let root: ReturnType<typeof createRoot>

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  root = createRoot(document.body)
  save.mockReset()
})
afterEach(async () => {
  await unmountDialogRoot(root)
  vi.unstubAllGlobals()
})

function button(name: string) {
  const found = Array.from(document.querySelectorAll('button')).find(
    (node) => (node.getAttribute('aria-label') ?? node.textContent) === name,
  )
  if (!found) throw new Error(`Missing ${name} in ${document.body.textContent}`)
  return found
}

async function click(name: string) {
  await act(() => button(name).click())
}

async function fill(index: number, value: string) {
  const input = document.querySelectorAll('input')[index]
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    'value',
  )?.set
  await act(() => {
    setter?.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

function player(bestOf: BestOf = 3, allowDraws = true, id = matchId) {
  return (
    <ReportResultDialog
      open
      tournamentId={'event' as Id<'tournaments'>}
      registrationId={'reg' as Id<'tournamentRegistrations'>}
      onSubmitted={vi.fn()}
      matchId={id}
      bestOf={bestOf}
      allowDraws={allowDraws}
      opponentName="Lee"
      onOpenChange={vi.fn()}
    />
  )
}

function pairing(saved?: [number, number, number], reported = false) {
  return {
    match: {
      _id: matchId,
      tableNumber: 7,
      matchStatus: saved ? 'completed' : 'upcoming',
      currentResultRevisionId: saved?.join('-'),
      reportedByRegistrationId: reported ? 'Pat' : undefined,
    },
    players: ['Pat', 'Lee'].map((playerName, index) => ({
      playerId: playerName,
      playerName,
      gameWins: saved?.[index],
      gameDraws: saved?.[2],
    })),
  } as PairingRow
}

function staff(saved?: [number, number, number], noShow = false) {
  const row = pairing(saved)
  if (noShow) row.match.currentResultKind = 'no_show'
  return (
    <EnterResultDialog
      open
      row={row}
      bestOf={3}
      allowDraws
      onOpenChange={vi.fn()}
    />
  )
}

for (const surface of ['staff', 'player']) {
  const editor = surface === 'staff' ? staff : player
  const submit = surface === 'staff' ? 'Save result' : 'Submit result'
  test(`${surface} can dismiss, decline, and return to an intentional draw`, async () => {
    await act(() => root.render(editor()))
    await click(intentional)
    expect(document.body.textContent).toContain(
      'Did you agree to draw without playing any games?',
    )
    await act(() => {
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      )
    })
    expect(document.querySelector('[role=alertdialog]')).toBeNull()
    await click(intentional)
    await click('No, we played')
    expect(document.body.textContent).toContain('Games drawn')
    await click(submit)
    expect(document.body.textContent).toContain(
      'Did game one go to time and end in a draw?',
    )
    await click('Back to editing')
    await click('Use intentional draw')
    await click(intentional)
    expect(save).not.toHaveBeenCalled()
    await click('Confirm 0–0–3')
    expect(save).toHaveBeenCalledExactlyOnceWith(
      surface === 'staff'
        ? {
            matchId,
            playerOneRegistrationId: 'Pat',
            playerTwoRegistrationId: 'Lee',
            expectedResultRevisionId: null,
            expectedTable: 7,
            playerOneGameWins: 0,
            playerTwoGameWins: 0,
            gameDraws: 3,
          }
        : { matchId, myGameWins: 0, opponentGameWins: 0, gameDraws: 3 },
    )
  })

  test(`${surface} refuses empty scores and only saves 0–0–1 after review`, async () => {
    await act(() => root.render(editor()))
    await click(intentional)
    await click('No, we played')
    if (surface === 'staff') await fill(2, '0')
    else await click('Fewer games drawn')
    expect(button(submit).disabled).toBe(true)
    if (surface === 'staff') await fill(2, '1')
    else await click('More games drawn')
    await click(submit)
    expect(save).not.toHaveBeenCalled()
    await click('Confirm 0–0–1')
    expect(save).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ gameDraws: 1 }),
    )
  })
}

test('passing through 1–1 drops the suggestion and preserves manual draws', async () => {
  await act(() => root.render(player()))
  await click('More game wins for You')
  await click('More game wins for Lee')
  expect(document.body.textContent).toContain('1–1–1')
  await click('More game wins for You')
  expect(document.body.textContent).toContain('2–1–0')
  await click('Fewer game wins for You')
  await click('More games drawn')
  await click('More game wins for You')
  await click('Submit result')
  expect(save).toHaveBeenCalledExactlyOnceWith({
    matchId,
    myGameWins: 2,
    opponentGameWins: 1,
    gameDraws: 2,
  })
})

test('staff can save a split explicitly and keep a correction note', async () => {
  await act(() => root.render(staff()))
  await fill(0, '1')
  await fill(1, '1')
  expect(document.body.textContent).toContain('1–1–1')
  await fill(2, '0')
  await fill(3, '  No third game  ')
  await click('Save result')
  expect(document.body.textContent).toContain('split two games')
  expect(save).not.toHaveBeenCalled()
  await click('Confirm 1–1–0')
  expect(save).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ gameDraws: 0, note: 'No third game' }),
  )
})

test('a newer saved revision replaces an open prompt without inferring intent', async () => {
  await act(() => root.render(staff([0, 0, 3])))
  await click('Save result')
  expect(document.body.textContent).toContain('Confirm the drawn match')
  expect(document.body.textContent).not.toContain('without playing')
  await act(() => root.render(staff([1, 1, 0])))
  expect(document.querySelector('[role=alertdialog]')).toBeNull()
  expect(document.body.textContent).toContain('1–1–0')
  expect(button('Save result').disabled).toBe(true)
  await vi.waitFor(() =>
    expect(document.activeElement).toBe(button('Load saved score')),
  )
  await click('Load saved score')
  expect(document.querySelectorAll('input')[2].value).toBe('0')
  await fill(2, '1')
  await click('Save result')
  await click('Confirm 1–1–1')
  expect(save).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      expectedResultRevisionId: '1-1-0',
      gameDraws: 1,
    }),
  )
})

test('a match change clears review, best-of-five has no suggestion and elimination needs a winner', async () => {
  await act(() => root.render(player(1)))
  await click(intentional)
  await act(() =>
    root.render(player(1, true, 'next' as Id<'tournamentMatches'>)),
  )
  expect(document.querySelector('[role=alertdialog]')).toBeNull()
  await click('More game wins for Lee')
  expect(button('More game wins for You').disabled).toBe(true)
  await act(() => root.render(player(5)))
  await click('More game wins for Lee')
  await click('More game wins for You')
  expect(document.body.textContent).toContain('1–1–0')
  await act(() => root.render(player(3, false)))
  expect(document.body.textContent).not.toContain('intentional')
  expect(button('Submit result').disabled).toBe(true)
  await click('More game wins for Lee')
  expect(button('Submit result').disabled).toBe(false)
  await click('More game wins for You')
  expect(button('Submit result').disabled).toBe(true)
  expect(save).not.toHaveBeenCalled()
})

test('declining does not carry the initial one into an ordinary win', async () => {
  await act(() => root.render(player()))
  await click(intentional)
  await click('No, we played')
  await click('More game wins for You')
  expect(document.body.textContent).toContain('1–0–0')
  await click('More game wins for Lee')
  await click('Submit result')
  expect(document.querySelector('[role=alertdialog]')).not.toBeNull()
  await click('More game wins for You')
  expect(document.querySelector('[role=alertdialog]')).toBeNull()
  expect(document.body.textContent).toContain('2–1–0')
  expect(save).not.toHaveBeenCalled()
})

test('a player report preserves the staff draft and requires explicit review before correction', async () => {
  await act(() => root.render(staff()))
  await fill(0, '2')
  await fill(1, '1')
  await fill(3, 'Score slip')
  await act(() => root.render(staff([2, 0, 0])))
  expect(document.body.textContent).toContain('The saved score is 2–0–0')
  expect(document.body.textContent).toContain('2–1–0')
  expect(button('Save result').disabled).toBe(true)
  await click('Keep my edits')
  expect(save).not.toHaveBeenCalled()
  await click('Save result')
  expect(save).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      expectedResultRevisionId: '2-0-0',
      playerOneGameWins: 2,
      playerTwoGameWins: 1,
      gameDraws: 0,
      note: 'Score slip',
    }),
  )
})

async function renderTable(rows: Array<PairingRow>) {
  // One mock answers every query. The favorites and the name list read
  // these rows as entries that match no player.
  pairings.mockReturnValue(rows)
  await act(() =>
    root.render(
      <PairingsTable
        tournamentId={'event' as Id<'tournaments'>}
        roundId={'round' as Id<'tournamentRounds'>}
        matchSlices={1}
        bestOf={3}
        allowDraws
        canEditPairings={false}
        canEnterResults
        isPublishedLiveRound
      />,
    ),
  )
}

async function openMenu(table: number) {
  await act(() => {
    button(`Manage table ${table}`).dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        bubbles: true,
        cancelable: true,
      }),
    )
  })
}

async function openResult(table: number) {
  await openMenu(table)
  await act(() =>
    Array.from(document.querySelectorAll<HTMLElement>('[role=menuitem]'))
      .find((node) => node.textContent === 'Enter result')!
      .click(),
  )
}

// Tables 1 to `count`, with results in at the given tables.
function round(count: number, settled: Array<number> = []) {
  return Array.from({ length: count }, (_, i) => {
    const row = pairing(settled.includes(i + 1) ? [2, 0, 0] : undefined)
    row.match._id = `match-${i + 1}` as Id<'tournamentMatches'>
    row.match.tableNumber = i + 1
    return row
  })
}

test('the outstanding filter keeps a table until its open result is settled', async () => {
  const manage = () =>
    document.querySelector('[aria-label="Manage table 7"]') !== null

  await renderTable([pairing()])
  await click('Waiting on 1 table')
  await openResult(7)
  await fill(1, '2')
  await fill(2, '1')
  await fill(4, 'Paper slip')
  await renderTable([pairing([2, 0, 0], true)])
  expect(document.body.textContent).toContain('The saved score is 2–0–0')
  expect(button('Save result').disabled).toBe(true)
  await click('Keep my edits')
  await click('Save result')
  expect(save).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      expectedResultRevisionId: '2-0-0',
      playerOneGameWins: 2,
      playerTwoGameWins: 1,
      note: 'Paper slip',
    }),
  )
  await vi.waitFor(() => expect(manage()).toBe(false))
  expect(document.body.textContent).toContain('Every result is in.')
  await vi.waitFor(() =>
    expect(document.activeElement).toBe(button('Waiting on 0 tables')),
  )
})

test('a result on an earlier page leaves the open entry in place', async () => {
  await renderTable(round(30))
  await click('Waiting on 30 tables')
  await click('Next')
  await openResult(26)
  await fill(1, '2')
  await renderTable(round(30, [3]))
  expect(document.querySelector('[role=dialog]')?.textContent).toContain(
    'table 26',
  )
  await fill(2, '1')
  await click('Save result')
  expect(save).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      matchId: 'match-26',
      playerOneGameWins: 2,
      playerTwoGameWins: 1,
    }),
  )
  // Closing it lets the list catch up, which moves table 26 back a page.
  await vi.waitFor(() =>
    expect(document.querySelector('[role=dialog]')).toBeNull(),
  )
  expect(document.querySelector('[aria-label="Manage table 26"]')).toBeNull()
  await vi.waitFor(() =>
    expect(document.activeElement).toBe(button('Waiting on 29 tables')),
  )
  expect(
    document.querySelector('[aria-label="Manage table 27"]'),
  ).not.toBeNull()
})

test('a table that settles after staff leave its menu does not take focus', async () => {
  await renderTable(round(3))
  await click('Waiting on 3 tables')
  await openMenu(2)
  await act(() => {
    document.activeElement!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    )
  })
  await vi.waitFor(() =>
    expect(document.activeElement).toBe(button('Manage table 2')),
  )
  act(() => (document.activeElement as HTMLElement).blur())
  await renderTable(round(3, [2]))
  expect(document.querySelector('[aria-label="Manage table 2"]')).toBeNull()
  expect(document.activeElement).toBe(document.body)
})

test('correction explains that a no-show drop stands even if the award arrived while editing', async () => {
  await act(() => root.render(staff()))
  await act(() => root.render(staff([0, 2, 0], true)))
  expect(document.body.textContent).toContain(
    'Current result is a no-show. A correction does not reinstate dropped players.',
  )
  await click('Keep my edits')
  expect(document.body.textContent).toContain('does not reinstate')
  await act(() => root.render(staff([0, 0, 0], true)))
  expect(document.body.textContent).toContain(
    'Current result is Double loss. A correction does not reinstate dropped players.',
  )
  expect(save).not.toHaveBeenCalled()
})

test('a held move blocks the score draft for the old slip', async () => {
  await act(() => root.render(staff()))
  await fill(0, '2')
  const row = pairing()
  row.match.tableNumber = 104
  await act(() =>
    root.render(
      <EnterResultDialog
        open
        row={row}
        bestOf={3}
        allowDraws
        onOpenChange={vi.fn()}
      />,
    ),
  )
  expect(document.body.textContent).toContain('This match moved')
  expect(button('Save result').disabled).toBe(true)
  expect(save).not.toHaveBeenCalled()
})

function renderMatch(
  id: string,
  panel: RefObject<HTMLElement | null>,
  token?: string,
) {
  const currentMatch = {
    kind: 'match',
    tournament: { lifecycle: 'in_progress' },
    myRegistrationId: 'me',
    myRegistrationStatus: 'active',
    round: { roundName: 'Round 1' },
    match: { _id: id, matchStatus: 'upcoming', tableNumber: 2, bestOf: 3 },
    me: { isBye: false },
    opponent: {
      name: 'Lee',
      decklist: token ? { matchId: id, token } : undefined,
    },
  } as MyActiveMatch
  return act(() =>
    root.render(
      <section ref={panel} tabIndex={-1} aria-label="Current match">
        <CurrentMatchCard
          fallbackFocusRef={panel}
          live
          tournamentId={'event' as Id<'tournaments'>}
          currentMatch={currentMatch}
        />
      </section>,
    ),
  )
}

test('a retired reader closes without losing the score or following a new pairing', async () => {
  const panel = createRef<HTMLElement>()
  pairings.mockReturnValueOnce({
    name: 'Lee',
    maindeck: [{ name: 'Island', quantity: 60 }],
    sideboard: [],
  })
  await renderMatch(matchId, panel, 'first')
  await click('Report result')
  await click('More game wins for You')
  const score = document.querySelector('[role=dialog]')!
  const trigger = Array.from(score.querySelectorAll('button')).find(
    (node) => node.textContent.trim() === 'View opponent’s decklist',
  )!
  await act(() => trigger.click())
  expect(document.body.textContent).toContain('Island')
  await renderMatch(matchId, panel)
  expect(document.body.textContent).not.toContain('Island')
  expect(document.querySelector('[role=dialog]')).toBe(score)
  expect(button('Fewer game wins for You').disabled).toBe(false)
  await renderMatch('next', panel, 'second')
  expect(document.querySelector('[role=dialog]')).toBeNull()
  await click('Report result')
  expect(button('Fewer game wins for You').disabled).toBe(true)
  expect(save).not.toHaveBeenCalled()
})

test.each(['submission', 'replacement'])(
  'report focus falls back to Current match after %s',
  async (change) => {
    const panel = createRef<HTMLElement>()
    await renderMatch(matchId, panel)
    await click('Report result')
    await click('More game wins for You')
    await click('More game wins for You')
    if (change === 'submission') {
      await click('Submit result')
      expect(save).toHaveBeenCalledExactlyOnceWith({
        matchId,
        myGameWins: 2,
        opponentGameWins: 0,
        gameDraws: 0,
      })
      expect(button('Result submitted').disabled).toBe(true)
    } else {
      await renderMatch('next', panel)
      expect(save).not.toHaveBeenCalled()
      expect(button('Report result').disabled).toBe(false)
    }
    expect(document.querySelector('[role=dialog]')).toBeNull()
    await vi.waitFor(() => expect(document.activeElement).toBe(panel.current))
  },
)
