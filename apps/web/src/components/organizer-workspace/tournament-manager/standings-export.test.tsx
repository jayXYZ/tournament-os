// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { StandingsExport } from './standings-export'
import { standingsFile } from './standings-csv'
import type { Snapshot } from './standings-csv'
import type { PairingsBoard } from './pairings-board'
import { unmountDialogRoot } from '@/test/unmount-dialog-root'

const query = vi.hoisted(() => vi.fn())
vi.mock('convex/react', () => ({ useConvex: () => ({ query }) }))
const board = {
  tournament: { _id: 'event', lifecycle: 'completed', reviewStandings: true },
  phases: [
    {
      phase: {
        phaseOrder: 1,
        phaseStatus: 'completed',
        phaseCurrentRound: 'second',
      },
      rounds: [
        {
          _id: 'first',
          roundNumber: 1,
          roundStatus: 'completed',
          pairingsPublishedAt: 1,
          standingsRelease: { revision: 1, final: false },
        },
        {
          _id: 'second',
          roundNumber: 2,
          roundStatus: 'completed',
          pairingsPublishedAt: 2,
        },
      ],
    },
  ],
} as unknown as PairingsBoard
const preview: Snapshot = {
  event: 'Cup',
  phase: 'Swiss',
  round: 1,
  scope: 'round',
  token: 'original',
  count: 1,
}
const file = {
  ...preview,
  rows: [
    {
      rank: 1,
      player: 'Twin #1',
      matchWins: 1,
      matchDraws: 0,
      matchLosses: 0,
      matchPoints: 3,
      gameWinPct: 0.625,
      opponentMatchWinPct: 1 / 3,
      opponentGameWinPct: 1,
    },
  ],
}

test('spreadsheet text is neutralized after controls, filenames are bounded, records are complete', () => {
  const { csv, name } = standingsFile({
    ...file,
    event: '\t\u200b+../../Cup, "A"',
    phase: '\r\n-1',
    rows: [{ ...file.rows[0], player: ' \u0001=1+1 #1' }],
  })
  expect(name).toBe('cup-a-1-round-1-round.csv')
  expect(csv).toBe(
    'event,phase,round,scope,rank,player,match_wins,match_losses,match_draws,match_points,omw_pct,gw_pct,ogw_pct\r\n' +
      `"'\t\u200b+../../Cup, ""A""","'\r\n-1",1,"round",1,"' \u0001=1+1 #1",1,0,0,3,33.3333,62.5000,100.0000\r\n`,
  )
  expect(standingsFile({ ...file, event: '雪', phase: '...' }).name).toBe(
    'event-phase-round-1-round.csv',
  )
  expect(
    standingsFile({ ...file, event: 'X'.repeat(200) }).name.length,
  ).toBeLessThan(100)
  expect(() => standingsFile({ ...file, count: 2 })).toThrow('Incomplete')
  expect(() => standingsFile({ ...preview, count: 0, rows: [] })).toThrow(
    'Incomplete',
  )
})

test('detects compatibility formulas behind invisible characters without rewriting names', () => {
  const names = [
    '\ufe0f＝1',
    '\u2800＋1',
    '\u3164－1',
    '\u200b＠name',
    '=\u03381',
    '\u200b=\u03381',
    '＝\u03381',
    '\ufe66\u03381',
    '\u207c\u03381',
  ]
  const { csv, name } = standingsFile({
    ...file,
    event: 'São Paulo',
    phase: 'Étoile',
    count: names.length,
    rows: names.map((player, index) => ({
      ...file.rows[0],
      rank: index + 1,
      player,
    })),
  })
  expect(name).toBe('sao-paulo-etoile-round-1-round.csv')
  for (const player of names) expect(csv).toContain(`"'${player}"`)
})

let root: ReturnType<typeof createRoot>
let container: HTMLDivElement
const clickDownload = vi.fn()
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(
    clickDownload,
  )
  vi.stubGlobal('URL', {
    ...URL,
    createObjectURL: () => 'blob:test',
    revokeObjectURL: vi.fn(),
  })
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})
afterEach(async () => {
  await unmountDialogRoot(root)
  container.remove()
  vi.restoreAllMocks()
  vi.resetAllMocks()
  vi.unstubAllGlobals()
})

function click(label: string) {
  return act(async () => {
    Array.from(document.querySelectorAll('button'))
      .find((b) => b.textContent === label)!
      .click()
    await Promise.resolve()
  })
}
async function open(index = 0) {
  await act(() =>
    root.render(
      <StandingsExport
        board={board}
        roundId={board.phases[0].rounds[index]._id}
      />,
    ),
  )
  await click('Export CSV')
}

test('the selected held round and its phase cannot be exported, nor can an unapproved final', async () => {
  await open(1)
  expect(query).not.toHaveBeenCalled()
  const select = document.querySelector('select')!
  expect(select.selectedIndex).toBe(1)
  expect(Array.from(select.options, (o) => o.disabled)).toEqual([
    false,
    true,
    true,
    true,
  ])
  expect(select.options[3].textContent).toContain(
    'Final standings not released',
  )
  expect(document.body.textContent).not.toContain('Download CSV')
})

test('stale, failed and incomplete reads never save a file, retry verifies a new preview', async () => {
  query
    .mockResolvedValueOnce(preview)
    .mockResolvedValueOnce(null)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(preview)
    .mockResolvedValueOnce({ ...file, rows: [] })
    .mockResolvedValueOnce({ ...preview, token: 'new' })
    .mockResolvedValueOnce({ ...file, token: 'new' })
  await open()
  await click('Download CSV')
  expect(document.body.textContent).toContain('Standings changed')
  await click('Retry preview')
  expect(document.body.textContent).toContain('Could not verify')
  await click('Retry preview')
  await click('Download CSV')
  expect(clickDownload).not.toHaveBeenCalled()
  await click('Retry preview')
  await click('Download CSV')
  expect(query.mock.calls.at(-1)?.[1]).toMatchObject({
    roundId: 'first',
    expectedToken: 'new',
  })
  expect(clickDownload).toHaveBeenCalledTimes(1)
})

test('closing while rechecking access abandons the download', async () => {
  let resolve!: (value: Snapshot) => void
  const pending = new Promise<Snapshot>((done) => {
    resolve = done
  })
  query.mockResolvedValueOnce(preview).mockReturnValueOnce(pending)
  await open()
  await click('Download CSV')
  await click('Close')
  await act(async () => {
    resolve(file)
    await pending
  })
  expect(clickDownload).not.toHaveBeenCalled()
})
