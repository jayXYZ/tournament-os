// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { ConvexError } from 'convex/values'
import { getFunctionName } from 'convex/server'
import { expect, test, vi } from 'vitest'
import { FixedTableNotices } from './fixed-table-notices'
import type { Root } from 'react-dom/client'
import type { FunctionReference } from 'convex/server'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import { unmountDialogRoot } from '@/test/unmount-dialog-root'

const state = vi.hoisted(() => ({ board: {}, send: vi.fn() }))
vi.mock('convex/react', () => ({
  useQuery: () => state.board,
  useMutation: (ref: FunctionReference<'mutation'>) => (args: unknown) =>
    state.send(getFunctionName(ref), args),
}))
vi.mock('@tanstack/react-router', () => ({
  useLocation: () => ({ pathname: '/overview' }),
  useSearch: () => ({}),
  useNavigate: () => vi.fn(),
  Link: 'a',
}))
vi.mock('@/components/tournaments', () => ({
  parseRoundSelectionSearch: () => ({}),
  useTournamentRoundNavigation: () => ({}),
}))
vi.mock(import('./round-timer-chip'), async (original) => ({
  ...(await original()),
  RoundTimerChip: () => null,
}))
vi.mock('./attendance', () => ({}))
vi.mock('./live-status-band', () => ({}))
const { TournamentProgressBar } = await import('./tournament-progress-bar')
const { RoundTimerView } = await import('./round-timer-view')

const timedEvent = 'event' as Id<'tournaments'>
// Round 1 under way, with a clock once it has started.
function showTimer(root: Root, startedAt?: number) {
  state.board = {
    tournament: {
      _id: timedEvent,
      name: 'Friday Cup',
      roundTimer: startedAt
        ? {
            kind: 'running',
            startedAt,
            roundId: 'r1',
            durationMs: 60000,
            endsAt: Date.now() + 60000,
          }
        : undefined,
    },
    phases: [
      {
        phase: { _id: 'p1', phaseType: 'swiss' },
        timeline: { startRoundNumber: 1, plannedRoundCount: 3 },
        rounds: [
          {
            _id: 'r1',
            tournamentPhaseId: 'p1',
            roundNumber: 1,
            roundStatus: 'in_progress',
            pairingsPublishedAt: 1,
          },
        ],
      },
    ],
  }
  act(() => root.render(<RoundTimerView tournamentId={timedEvent} />))
}

test('a remote timer reset while reviewing focuses the new timer status', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  state.send.mockClear()
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  try {
    showTimer(root, 1)
    act(() =>
      host
        .querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')!
        .click(),
    )
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull()
    showTimer(root)
    await act(() => vi.advanceTimersByTimeAsync(5))
    expect(document.querySelector('[role="alertdialog"]')).toBeNull()
    expect(document.activeElement?.textContent).toBe('Timer not started')
    expect(state.send).not.toHaveBeenCalled()
  } finally {
    await unmountDialogRoot(root)
    host.remove()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  }
})

test('timer controls name their clock and are replaced with it', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  state.send.mockReset().mockResolvedValue(null)
  const host = document.createElement('div')
  const root = createRoot(host)
  const button = (label: string) =>
    [...host.querySelectorAll('button')].find(
      (node) => node.textContent === label,
    )!
  const press = (label: string) =>
    act(() => {
      button(label).click()
      return Promise.resolve()
    })
  try {
    showTimer(root, 1)
    await press('Pause')
    await press('5 min')
    const clock = { tournamentId: timedEvent, startedAt: 1 }
    expect(state.send.mock.calls).toEqual([
      ['tournaments/timer:pauseTimer', clock],
      ['tournaments/timer:adjustTimer', { ...clock, deltaMs: 300_000 }],
    ])
    // A press held while the next clock starts must not count for it.
    const held = button('5 min')
    showTimer(root, 2)
    expect(button('5 min')).not.toBe(held)
  } finally {
    await act(() => root.unmount())
    vi.unstubAllGlobals()
  }
})

test.each([
  ['generateNextRound', 'publishPairings'],
  ['publishPairings', 'startTimer'],
  ['completeRound', 'completeTournament'],
  ['startTimer', 'startTimer'],
  ['startPlayerMeeting', 'startPlayerMeeting'],
  ['startTournament', 'startTournament'],
])(
  'another staff update during a hold from %s to %s needs a fresh press',
  async (from, to) => {
    vi.useFakeTimers()
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    state.send.mockClear()
    const host = document.createElement('div')
    const root = createRoot(host)
    const render = (kind: string, index: number) => {
      const _id = (
        kind === 'startTournament' ? 'event' + index : 'event'
      ) as Id<'tournaments'>
      state.board = {
        tournament: { _id, lifecycle: 'in_progress' },
        field: { active: 4 },
        phases: [],
        nextStep: {
          kind,
          ready: true,
          reason: null,
          roundId: 'r' + index,
          phaseId: 'p' + index,
        },
        advanceTarget: kind + index,
      }
      act(() =>
        root.render(
          <TournamentProgressBar tournamentId={_id} publicCode="T" />,
        ),
      )
    }
    const press = () =>
      act(() => {
        host
          .querySelector('button')!
          .dispatchEvent(
            new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
          )
      })
    const tick = (ms: number) =>
      act(async () => {
        await vi.advanceTimersByTimeAsync(ms)
      })
    try {
      render(from, 1)
      press()
      await tick(400)
      render(to, 2)
      await tick(450)
      expect(state.send).not.toHaveBeenCalled()
      press()
      await tick(850)
      expect(state.send).toHaveBeenCalledTimes(1)
      expect(state.send).toHaveBeenCalledWith('tournaments/rounds:advance', {
        tournamentId: to === 'startTournament' ? 'event2' : 'event',
        expectedTarget: to + 2,
      })
    } finally {
      await unmountDialogRoot(root)
      vi.useRealTimers()
      vi.unstubAllGlobals()
    }
  },
)

test('one-shot activation reviews the current target, restores focus and rejects a stale board', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  state.send.mockClear()
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const tournamentId = 'event' as Id<'tournaments'>
  const render = (advanceTarget: string, ready = true) => {
    state.board = {
      tournament: {
        _id: tournamentId,
        name: 'Friday Cup',
        lifecycle: 'in_progress',
      },
      field: { active: 4 },
      phases: [],
      nextStep: {
        kind: 'publishPairings',
        ready,
        reason: null,
        roundId: 'r1',
      },
      advanceTarget,
    }
    act(() =>
      root.render(
        <TournamentProgressBar tournamentId={tournamentId} publicCode="T" />,
      ),
    )
  }
  const dialog = () => document.querySelector('[role="alertdialog"]')
  const settle = async () =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(5)
    })
  try {
    render('original')
    const trigger = host.querySelector('button')!
    act(() => trigger.click())
    expect(dialog()?.textContent).toContain('Publish pairings?')
    expect(dialog()?.textContent).toContain('Friday Cup · Round 1')
    expect(state.send).not.toHaveBeenCalled()
    const cancel = dialog()!.querySelector('button')!
    expect(document.activeElement).toBe(cancel)
    act(() => cancel.click())
    await settle()
    expect(document.activeElement).toBe(trigger)

    act(() => trigger.click())
    render('original', false)
    await settle()
    expect(dialog()).toBeNull()
    expect(document.activeElement).toBe(host.querySelector('[role="status"]'))
    expect(document.activeElement?.textContent).toContain('The board changed')
    render('original')

    act(() => trigger.click())
    render('changed')
    await settle()
    expect(dialog()).toBeNull()
    expect(state.send).not.toHaveBeenCalled()
    for (const type of ['keydown', 'keyup']) {
      act(() => {
        trigger.dispatchEvent(
          new KeyboardEvent(type, { key: ' ', bubbles: true }),
        )
      })
    }
    expect(state.send).not.toHaveBeenCalled()
    await act(() => dialog()!.querySelectorAll('button')[1].click())
    expect(state.send).toHaveBeenCalledExactlyOnceWith(
      'tournaments/rounds:advance',
      { tournamentId, expectedTarget: 'changed' },
    )
  } finally {
    await unmountDialogRoot(root)
    host.remove()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  }
})

test('a refused draw stays visible when staff switch to Registrations', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  const tournamentId = 'event' as Id<'tournaments'>
  state.board = {
    tournament: {
      _id: tournamentId,
      name: 'Open',
      lifecycle: 'in_progress',
    },
    nextStartingTable: 101,
    field: { active: 4 },
    phases: [],
    nextStep: { kind: 'generateNextRound', ready: true, reason: null },
    advanceTarget: 'draw',
  }
  state.send.mockRejectedValueOnce(
    new ConvexError('Check #abcd1234 in Registrations.'),
  )
  try {
    await act(() =>
      root.render(
        <FixedTableNotices>
          <TournamentProgressBar tournamentId={tournamentId} publicCode="T" />
        </FixedTableNotices>,
      ),
    )
    await act(() => host.querySelector('button')!.click())
    expect(document.querySelector('[role=alertdialog]')?.textContent).toContain(
      'Starting table 101',
    )
    await act(() =>
      document
        .querySelector('[role=alertdialog]')!
        .querySelectorAll('button')[1]
        .click(),
    )
    await act(() =>
      root.render(<FixedTableNotices>Registrations</FixedTableNotices>),
    )
    expect(host.querySelector('[role=alert]')?.textContent).toContain(
      '#abcd1234',
    )
    await act(() => host.querySelector('button')!.click())
    expect(host.querySelector('[role=alert]')).toBeNull()
  } finally {
    await unmountDialogRoot(root)
    host.remove()
    vi.unstubAllGlobals()
  }
})

test('the player meeting review names the table seating starts from', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  const tournamentId = 'event' as Id<'tournaments'>
  state.board = {
    tournament: {
      _id: tournamentId,
      name: 'Open',
      lifecycle: 'registration',
    },
    nextStartingTable: 101,
    field: { active: 4 },
    phases: [],
    nextStep: {
      kind: 'startPlayerMeeting',
      ready: true,
      reason: null,
      phaseId: 'phase' as Id<'tournamentPhases'>,
    },
    advanceTarget: 'meeting',
  }
  try {
    await act(() =>
      root.render(
        <TournamentProgressBar tournamentId={tournamentId} publicCode="T" />,
      ),
    )
    await act(() => host.querySelector('button')!.click())
    expect(document.querySelector('[role=alertdialog]')?.textContent).toContain(
      'Starting table 101',
    )
  } finally {
    await unmountDialogRoot(root)
    host.remove()
    vi.unstubAllGlobals()
  }
})
