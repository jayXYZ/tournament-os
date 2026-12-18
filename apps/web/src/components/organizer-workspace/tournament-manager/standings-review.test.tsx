// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { StandingsReview } from './standings-review'
import type { PairingsBoard } from './pairings-board'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import { unmountDialogRoot } from '@/test/unmount-dialog-root'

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
const scrollIntoView = HTMLElement.prototype.scrollIntoView
beforeEach(() => {
  HTMLElement.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})
afterEach(async () => {
  await unmountDialogRoot(root)
  HTMLElement.prototype.scrollIntoView = scrollIntoView
  container.remove()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

test('staff cannot release a replacement through an open confirmation', async () => {
  await render('Alex')
  await act(() => button('Review standings').click())
  const dialog = () => document.querySelector('[role="dialog"]')!
  expect(dialog().textContent).toContain('registered players')
  expect(dialog().textContent).toContain('eligible profiles')
  expect(dialog().textContent).toContain('Unranked profile records')
  expect(dialog().textContent).toContain('Jules')
  expect(dialog().textContent).toContain('3 pts')
  expect(dialog().textContent).toContain('Alex')
  await render('Robin')
  expect(dialog().textContent).toContain('Alex')
  expect(dialog().textContent).not.toContain('Robin')
  expect(dialog().querySelector('[role="alert"]')?.textContent).toContain(
    'Standings changed',
  )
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

test('Escape returns focus to Review standings', async () => {
  await render('Alex')
  const trigger = button('Review standings')
  trigger.focus()
  await act(() => trigger.click())
  expect(document.querySelector('[role="dialog"]')).not.toBeNull()
  await act(() => {
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    )
  })
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(document.querySelector('[role="dialog"]')).toBeNull()
  expect(document.activeElement).toBe(trigger)
})

test('closing after release focuses the status if the trigger is gone', async () => {
  await render('Alex')
  await act(() => button('Review standings').click())
  let finish!: () => void
  const pending = new Promise<void>((resolve) => {
    finish = resolve
  })
  mocks.release.mockReturnValueOnce(pending)
  await act(() => button('Release final standings').click())
  mocks.read.mockReturnValue(null)
  const released = {
    ...board,
    phases: [
      {
        rounds: [
          {
            ...board.phases[0].rounds[0],
            standingsRelease: { final: true, revision: 1 },
          },
        ],
      },
    ],
  } as PairingsBoard
  await act(() =>
    root.render(<StandingsReview roundId={roundId} board={released} />),
  )
  expect(button('Release final standings').disabled).toBe(true)
  expect(document.querySelector('[role="alert"]')).toBeNull()
  await act(async () => {
    finish()
    await pending
  })
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(document.activeElement?.textContent).toBe('Final standings released')
})

test('a loading preview disables release without announcing a change', async () => {
  await render('Alex')
  await act(() => button('Review standings').click())
  mocks.read.mockReturnValue(undefined)
  await act(() =>
    root.render(<StandingsReview roundId={roundId} board={board} />),
  )
  expect(button('Release final standings').disabled).toBe(true)
  expect(document.querySelector('[role="alert"]')).toBeNull()
})

test('an open review explains why a skipped preview cannot be released', async () => {
  await render('Alex')
  await act(() => button('Review standings').click())
  mocks.read.mockReturnValue(undefined)
  const next = {
    ...board.phases[0].rounds[0],
    _id: 'next' as typeof roundId,
    roundNumber: 3,
  }
  const advanced = {
    ...board,
    phases: [{ ...board.phases[0], rounds: [...board.phases[0].rounds, next] }],
  }
  await act(() =>
    root.render(<StandingsReview roundId={roundId} board={advanced} />),
  )
  expect(mocks.read).toHaveBeenLastCalledWith(expect.anything(), 'skip')
  expect(button('Release final standings').disabled).toBe(true)
  expect(document.querySelector('[role="alert"]')?.textContent).toContain(
    'Select round 3',
  )
  const cancelled = {
    ...advanced,
    tournament: { ...board.tournament, lifecycle: 'cancelled' as const },
  }
  await act(() =>
    root.render(<StandingsReview roundId={roundId} board={cancelled} />),
  )
  expect(button('Release final standings').disabled).toBe(true)
  expect(document.querySelector('[role="alert"]')?.textContent).toContain(
    'Cancellation closed publication.',
  )
})

test('a release by another organizer returns focus to the status on close', async () => {
  await render('Alex')
  await act(() => button('Review standings').click())
  mocks.read.mockReturnValue(null)
  await act(() =>
    root.render(<StandingsReview roundId={roundId} board={board} />),
  )
  expect(button('Release final standings').disabled).toBe(true)
  expect(document.querySelector('[role="alert"]')?.textContent).toContain(
    'Standings changed',
  )
  await act(() => button('Close').click())
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(document.activeElement).toBe(
    container.querySelector('[role="status"]'),
  )
})

test('closed, older and unchanged rounds do not offer a release', async () => {
  mocks.read.mockReturnValue(null)
  const cancelled = {
    ...board,
    tournament: { ...board.tournament, lifecycle: 'cancelled' as const },
  }
  await act(() =>
    root.render(<StandingsReview roundId={roundId} board={cancelled} />),
  )
  expect(container.textContent).toContain('Cancellation closed publication.')
  expect(mocks.read).toHaveBeenLastCalledWith(expect.anything(), 'skip')
  await act(() =>
    root.render(
      <StandingsReview roundId={'previous' as typeof roundId} board={board} />,
    ),
  )
  expect(container.textContent).toContain(
    'Select round 2 to check publication.',
  )
  expect(mocks.read).toHaveBeenLastCalledWith(expect.anything(), 'skip')
  await act(() =>
    root.render(<StandingsReview roundId={roundId} board={board} />),
  )
  expect(container.textContent).toContain('No changes to release.')
  expect(container.querySelector('button')).toBeNull()
})
