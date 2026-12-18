// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { StandingsReview } from './standings-review'
import type { PairingsBoard } from './pairings-board'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'

const mocks = vi.hoisted(() => ({ read: vi.fn(), release: vi.fn() }))
vi.mock('convex/react', () => ({
  useQuery: mocks.read,
  useMutation: () => mocks.release,
}))

const roundId = 'round' as Id<'tournamentRounds'>
const board = {
  phases: [
    { rounds: [{ _id: roundId, roundNumber: 2, roundStatus: 'completed' }] },
  ],
  tournament: { lifecycle: 'completed', standingsAudience: 'registered' },
} as unknown as PairingsBoard
let root: ReturnType<typeof createRoot>
let container: HTMLDivElement
function render(token: string) {
  mocks.read.mockReturnValue({
    token,
    final: true,
    roundNumber: 2,
    unranked: [
      {
        name: 'Jules',
        matchWins: 1,
        matchLosses: 1,
        matchDraws: 0,
        matchPoints: 3,
      },
    ],
    rows: [
      {
        name: token,
        rank: 1,
        matchWins: 2,
        matchLosses: 0,
        matchDraws: 0,
        matchPoints: 6,
        registrationStatus: 'active',
        playoffStatus: 'champion',
      },
    ],
  })
  return act(() =>
    root.render(<StandingsReview roundId={roundId} board={board} />),
  )
}
function button(label: string) {
  return Array.from(document.querySelectorAll('button')).find(
    (node) => node.textContent === label,
  )!
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

test('staff cannot release a replacement through an open confirmation', async () => {
  await render('Alex')
  await act(() => button('Review standings').click())
  const dialog = () => document.querySelector('[role="dialog"]')!
  expect(dialog().textContent).toContain('registered players')
  expect(dialog().textContent).toContain('Unranked profile records')
  expect(dialog().textContent).toContain('Jules')
  expect(dialog().textContent).toContain('3 pts')
  expect(dialog().textContent).toContain('Alex')
  await render('Robin')
  expect(dialog().textContent).toContain('Alex')
  expect(dialog().textContent).not.toContain('Robin')
  expect(button('Release final standings').disabled).toBe(true)
  await act(() => button('Close').click())
  await act(() => button('Review standings').click())
  expect(dialog().textContent).toContain('Robin')
  await act(async () => {
    button('Release final standings').click()
    await Promise.resolve()
  })
  expect(mocks.release).toHaveBeenCalledExactlyOnceWith({
    roundId,
    expectedToken: 'Robin',
  })
})
