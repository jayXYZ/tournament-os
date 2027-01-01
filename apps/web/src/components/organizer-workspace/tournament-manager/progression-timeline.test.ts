import { describe, expect, test } from 'vitest'
import {
  advanceAction,
  betweenRoundTarget,
  describeAdvanceTarget,
  phaseOpening,
  phaseSlots,
} from './progression-timeline'
import type { AdvanceStep, PhaseBoard, Round } from './progression-timeline'
import type { PairingsBoard } from './pairings-board'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'

// Pure projection fixtures supply only the board fields these functions (and
// describeNextStep, which advanceAction reads) interpret.
const swissId = 'phase-swiss' as Id<'tournamentPhases'>
const topId = 'phase-top' as Id<'tournamentPhases'>

function round(
  roundNumber: number,
  roundStatus: Round['roundStatus'],
  tournamentPhaseId: Id<'tournamentPhases'> = swissId,
): Round {
  return {
    _id: `round-${roundNumber}` as Id<'tournamentRounds'>,
    tournamentPhaseId,
    roundNumber,
    roundName: `Round ${roundNumber}`,
    roundStatus,
  } as Round
}

function phase(
  timeline: PhaseBoard['timeline'],
  rounds: Array<Round> = [],
  _id: Id<'tournamentPhases'> = swissId,
): PhaseBoard {
  return {
    phase: {
      _id,
      phaseName: undefined,
      phaseType: 'swiss',
      phaseOrder: 1,
      phaseCutoff: undefined,
    },
    rounds,
    timeline,
  } as unknown as PhaseBoard
}

function board(
  nextStep: PairingsBoard['nextStep'],
  phases: Array<PhaseBoard> = [],
  overrides: Partial<Pick<PairingsBoard, 'liveRound'>> & {
    lifecycle?: PairingsBoard['tournament']['lifecycle']
  } = {},
): PairingsBoard {
  return {
    nextStep,
    tournament: {
      _id: 'tournament-a',
      lifecycle: overrides.lifecycle ?? 'in_progress',
      playerCapacity: 16,
      roundDurationMs: undefined,
    },
    field: {
      confirmed: 15,
      active: 15,
      dropped: 0,
      eliminated: 0,
      disqualified: 0,
    },
    liveRound: overrides.liveRound ?? null,
    phases,
  } as unknown as PairingsBoard
}

describe('phaseSlots', () => {
  test('fixed phases keep generated rounds and use server numbering for remaining slots', () => {
    const played = round(4, 'completed')
    const current = round(5, 'in_progress')
    expect(
      phaseSlots(
        phase({ startRoundNumber: 4, plannedRoundCount: 4 }, [played, current]),
      ),
    ).toEqual([
      { kind: 'round', round: played },
      { kind: 'round', round: current },
      { kind: 'planned', roundNumber: 6 },
      { kind: 'planned', roundNumber: 7 },
    ])
  })

  test('a fully played fixed phase shows no extra slot', () => {
    const last = round(4, 'completed')
    expect(
      phaseSlots(phase({ startRoundNumber: 4, plannedRoundCount: 1 }, [last])),
    ).toEqual([{ kind: 'round', round: last }])
  })

  test('dynamic phases show one unresolved node after their rounds', () => {
    const first = round(4, 'completed')
    expect(
      phaseSlots(
        phase({ startRoundNumber: 4, plannedRoundCount: null }, [first]),
      ),
    ).toEqual([{ kind: 'round', round: first }, { kind: 'unknown' }])
    expect(
      phaseSlots(phase({ startRoundNumber: null, plannedRoundCount: null })),
    ).toEqual([{ kind: 'unknown' }])
  })

  test('unresolved earlier phases leave later planned round numbers unknown', () => {
    expect(
      phaseSlots(phase({ startRoundNumber: null, plannedRoundCount: 2 })),
    ).toEqual([
      { kind: 'planned', roundNumber: null },
      { kind: 'planned', roundNumber: null },
    ])
  })
})

describe('betweenRoundTarget', () => {
  const generate = {
    kind: 'generateNextRound',
    ready: true,
    reason: null,
  } as const

  test('the confirmation names the cut and its first round like the timeline', () => {
    const swiss = phase({ startRoundNumber: 1, plannedRoundCount: 1 }, [
      round(1, 'completed'),
    ])
    swiss.phase.phaseCutoff = { kind: 'top_X_players', playerCount: 8 }
    const cut = phase({ startRoundNumber: 2, plannedRoundCount: 3 }, [], topId)
    cut.phase.phaseType = 'single_elimination'
    const phases = [swiss, cut]
    expect(describeAdvanceTarget(board(generate, phases), generate)).toBe(
      'Top 8, round 1',
    )
    const meeting = {
      kind: 'startPlayerMeeting',
      ready: true,
      reason: null,
      phaseId: topId,
    } as const
    expect(describeAdvanceTarget(board(meeting, phases), meeting)).toBe('Top 8')
  })

  test('targets the next slot within the current phase', () => {
    const phases = [
      phase({ startRoundNumber: 1, plannedRoundCount: 3 }, [
        round(1, 'completed'),
      ]),
    ]
    expect(betweenRoundTarget(board(generate, phases))).toEqual({
      phaseId: swissId,
      slotIndex: 1,
    })
  })

  test('crosses into the next phase, including an unresolved dynamic one', () => {
    const swiss = phase({ startRoundNumber: 1, plannedRoundCount: 1 }, [
      round(1, 'completed'),
    ])
    expect(
      betweenRoundTarget(
        board(generate, [
          swiss,
          phase({ startRoundNumber: 2, plannedRoundCount: 3 }, [], topId),
        ]),
      ),
    ).toEqual({ phaseId: topId, slotIndex: 0 })
    expect(
      betweenRoundTarget(
        board(generate, [
          swiss,
          phase({ startRoundNumber: 2, plannedRoundCount: null }, [], topId),
        ]),
      ),
    ).toEqual({ phaseId: topId, slotIndex: 0 })
  })

  test('searches from the latest phase with rounds, not earlier open slots', () => {
    const phases = [
      phase({ startRoundNumber: 1, plannedRoundCount: 3 }, [
        round(1, 'completed'),
      ]),
      phase(
        { startRoundNumber: 4, plannedRoundCount: 2 },
        [round(4, 'completed', topId)],
        topId,
      ),
    ]
    expect(betweenRoundTarget(board(generate, phases))).toEqual({
      phaseId: topId,
      slotIndex: 1,
    })
  })

  test('starts from the first phase before any round exists', () => {
    const phases = [
      phase({ startRoundNumber: 1, plannedRoundCount: 3 }),
      phase({ startRoundNumber: 4, plannedRoundCount: 2 }, [], topId),
    ]
    expect(betweenRoundTarget(board(generate, phases))).toEqual({
      phaseId: swissId,
      slotIndex: 0,
    })
  })

  test('has no target once every planned slot is a round', () => {
    const phases = [
      phase({ startRoundNumber: 1, plannedRoundCount: 1 }, [
        round(1, 'completed'),
      ]),
    ]
    expect(betweenRoundTarget(board(generate, phases))).toBeNull()
  })

  test('only applies while the event is in progress and waiting on a round', () => {
    const phases = [
      phase({ startRoundNumber: 1, plannedRoundCount: 3 }, [
        round(1, 'completed'),
      ]),
    ]
    expect(
      betweenRoundTarget(board(generate, phases, { lifecycle: 'completed' })),
    ).toBeNull()
    expect(
      betweenRoundTarget(
        board(
          { kind: 'completeTournament', ready: true, reason: null },
          phases,
        ),
      ),
    ).toBeNull()
    expect(
      betweenRoundTarget(board({ kind: 'tournamentCompleted' }, phases)),
    ).toBeNull()
  })
})

describe('advanceAction', () => {
  const phases = [
    phase({ startRoundNumber: 1, plannedRoundCount: 3 }, [
      round(1, 'completed'),
      round(2, 'in_progress'),
    ]),
  ]
  const roundTwo = 'round-2' as Id<'tournamentRounds'>

  function step(kind: AdvanceStep['kind'], ready: boolean): AdvanceStep {
    return {
      kind,
      ready,
      reason: ready ? null : 'Blocked for a reason',
      phaseId: swissId,
      roundId: roundTwo,
    }
  }

  test.each([
    [
      'publishTournament',
      'Publish & open registration',
      'Registration opened',
      true,
    ],
    ['startPlayerMeeting', 'Start player meeting', 'Meeting started', true],
    ['startTournament', 'Generate pairings', 'Pairings generated', true],
    ['publishPairings', 'Publish pairings', 'Pairings published', true],
    ['startTimer', 'Start round timer', 'Timer started', false],
    ['completeRound', 'End round & post standings', 'Round completed', true],
    ['generateNextRound', 'Generate pairings', 'Pairings generated', true],
    ['completeTournament', 'Complete tournament', 'Tournament completed', true],
  ] as const)(
    'a ready %s names its action',
    (kind, label, successLabel, resetsRoundSelection) => {
      const ready = step(kind, true)
      expect(advanceAction(board(ready, phases))).toEqual({
        kind: 'advance',
        step: ready,
        label,
        successLabel,
        title: undefined,
        resetsRoundSelection,
      })
    },
  )

  test.each(['startTournament', 'generateNextRound'] as const)(
    '%s shows when generation will also publish',
    (kind) => {
      const current = board(step(kind, true), phases)
      current.tournament.autoPublishPairings = true
      expect(advanceAction(current)).toMatchObject({
        label: 'Generate & publish pairings',
        successLabel: 'Pairings published',
      })
    },
  )

  test('a blocked step shows its reason on its face and the hint as its title', () => {
    const blocked = step('generateNextRound', false)
    expect(advanceAction(board(blocked, phases))).toMatchObject({
      label: 'Blocked for a reason',
      title: 'Blocked for a reason',
    })
  })

  test('a blocked round completion names the tables it is waiting on', () => {
    const waiting = (resultsIn: number, activeTableCount: number) =>
      advanceAction(
        board(step('completeRound', false), phases, {
          liveRound: {
            roundId: roundTwo,
            roundNumber: 2,
            tableCount: 15,
            activeTableCount,
            resultsIn,
          },
        }),
      )
    expect(waiting(9, 5)).toMatchObject({
      label: 'Waiting on 6 tables',
      title: '9 of 15 results in, 5 tables still playing.',
    })
    expect(waiting(14, 1)).toMatchObject({
      label: 'Waiting on 1 table',
      title: '14 of 15 results in, 1 table still playing.',
    })
  })

  test('a blocked step without a reason falls back to its verb', () => {
    const blocked = { ...step('publishTournament', false), reason: null }
    expect(advanceAction(board(blocked, phases))).toMatchObject({
      label: 'Publish & open registration',
      title: undefined,
    })
  })

  test.each(['tournamentCompleted', 'tournamentCancelled'] as const)(
    '%s has no action left',
    (kind) => {
      expect(advanceAction(board({ kind }, phases))).toEqual({
        kind,
      })
    },
  )
})

describe('phaseOpening', () => {
  const opening = (
    format: string,
    fields: Partial<PhaseBoard['phase']> = {},
  ) => {
    const base = board({ kind: 'startTimer', ready: true, reason: null })
    const target = phase({ startRoundNumber: 1, plannedRoundCount: 3 }).phase
    return phaseOpening(
      { ...base, tournament: { ...base.tournament, format } } as PairingsBoard,
      { ...target, ...fields },
    )
  }
  test.each([
    ['standard', {}, null],
    ['standard', { playerMeeting: true }, ['Meeting', 'pending']],
    [
      'standard',
      { playerMeeting: true, playerMeetingStatus: 'superseded' },
      ['Meeting', 'done'],
    ],
    ['draft', {}, ['Draft', 'pending']],
    ['draft', { playerMeeting: true }, ['Draft', 'pending']],
    ['draft', { draftStatus: 'building' }, ['Draft', 'live']],
    ['draft', { draftStatus: 'completed' }, ['Draft', 'done']],
    ['draft', { phaseOrder: 2, keepDecks: true }, null],
  ] as const)('%s with %o opens with %o', (format, fields, expected) => {
    const result = opening(format, fields)
    expect(result && [result.label, result.state]).toEqual(expected)
  })
  test.each([
    ['building', 'Ended'],
    ['completed', 'Completed'],
  ] as const)(
    'a %s draft on a finished event reads %s',
    (draftStatus, status) => {
      const base = board({ kind: 'tournamentCompleted' })
      const target = phase({ startRoundNumber: 1, plannedRoundCount: 3 }).phase
      expect(
        phaseOpening(
          {
            ...base,
            tournament: {
              ...base.tournament,
              format: 'draft',
              lifecycle: 'completed',
            },
          },
          { ...target, draftStatus },
        ),
      ).toMatchObject({ state: 'done', status })
    },
  )
})
