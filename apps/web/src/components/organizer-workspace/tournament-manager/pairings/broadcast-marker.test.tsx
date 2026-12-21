// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { CoverageBadge, CoverageMarker } from './broadcast-marker'
import { ManageMatchMenu } from './manage-match-menu'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { PairingRow } from './pairing-row'
import { unmountDialogRoot } from '@/test/unmount-dialog-root'

const save = vi.hoisted(() => vi.fn())
vi.mock('convex/react', () => ({ useMutation: () => save }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const roundId = 'round' as Id<'tournamentRounds'>
const matchId = 'match' as Id<'tournamentMatches'>
const sourceId = 'source' as Id<'broadcastSources'>
const row = {
  match: {
    _id: matchId,
    tournamentId: 'event',
    tournamentRoundId: roundId,
    tableNumber: 12,
    matchStatus: 'upcoming',
  },
  players: [
    { playerName: 'A', isBye: false },
    { playerName: 'B', isBye: false },
  ],
} as PairingRow
const marker = {
  sourceId,
  roundId,
  candidateRevision: 7,
  pairingRevision: 3,
  rewindRevision: 0,
  marked: null as typeof matchId | null,
}
let node: HTMLDivElement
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
  node = document.createElement('div')
  document.body.append(node)
  root = createRoot(node)
  save.mockReset().mockResolvedValue({ candidateRevision: 8 })
})

afterEach(async () => {
  await unmountDialogRoot(root)
  node.remove()
  vi.unstubAllGlobals()
})

async function open(value: typeof marker | null, pair = row) {
  await act(() =>
    root.render(
      <CoverageMarker value={value}>
        <CoverageBadge row={pair} />
        <ManageMatchMenu
          row={pair}
          bestOf={3}
          allowDraws
          canEnterResults
          canEditPairings
          isPublishedLiveRound={false}
        />
      </CoverageMarker>,
    ),
  )
  await act(() => {
    node.querySelector('button')!.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        bubbles: true,
        cancelable: true,
      }),
    )
  })
}

test('a held table saves only the reviewed pairing and source versions', async () => {
  await open(marker)
  const item = Array.from(
    document.querySelectorAll<HTMLElement>('[role=menuitem]'),
  ).find((el) => el.textContent === 'Mark for coverage')!
  await act(() => item.click())
  expect(save).toHaveBeenCalledExactlyOnceWith({
    tournamentId: 'event',
    sourceId,
    candidateRevision: 7,
    selection: {
      table: 12,
      matchId,
      roundId,
      pairingRevision: 3,
      rewindRevision: 0,
    },
  })
})

test('the reviewed match is visibly marked and cannot be submitted twice', async () => {
  await open({ ...marker, marked: matchId })
  expect(node.textContent).toContain('Coverage candidate')
  expect(
    node
      .querySelector('[data-slot="badge"]')
      ?.classList.contains('print:hidden'),
  ).toBe(true)
  const marked = Array.from(
    document.querySelectorAll<HTMLElement>('[role=menuitem]'),
  ).find((el) => el.textContent === 'Marked for coverage')!
  expect(marked.getAttribute('aria-disabled')).toBe('true')
  await act(() => marked.click())
  expect(save).not.toHaveBeenCalled()
})

test.each(['disabled', 'bye', 'ghost'])(
  'coverage is absent for a %s row',
  async (reason) => {
    const pair = structuredClone(row)
    if (reason === 'bye') pair.players[0].isBye = true
    if (reason === 'ghost') pair.match.tableEmpty = true
    await open(reason === 'disabled' ? null : marker, pair)
    expect(document.body.textContent).not.toContain('Mark for coverage')
  },
)
