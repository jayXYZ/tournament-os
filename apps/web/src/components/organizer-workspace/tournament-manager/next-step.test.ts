import { expect, test } from 'vitest'
import { describeNextStep, withinOnDemandHours } from './next-step'
import { fieldIsSet } from './pairings-board'
import type { PairingsBoard } from './pairings-board'

// Only the slice of the board describeNextStep reads: the step, the
// tournament's lifecycle and sizing, the field tally, and one single-phase
// round so the headline can name it.
function board(
  nextStep: PairingsBoard['nextStep'],
  roundStatus: 'in_progress' | 'completed' = 'completed',
): PairingsBoard {
  return {
    nextStep,
    tournament: {
      _id: 'tournament-a',
      lifecycle: 'in_progress',
      playerCapacity: 8,
      roundDurationMs: undefined,
    },
    field: {
      confirmed: 4,
      active: 4,
      dropped: 0,
      eliminated: 0,
      disqualified: 0,
    },
    liveRound: null,
    phases: [
      {
        phase: {
          _id: 'phase-a',
          phaseName: undefined,
          phaseType: 'swiss',
          phaseOrder: 1,
          phaseCutoff: undefined,
        },
        rounds: [
          {
            _id: 'round-1',
            tournamentPhaseId: 'phase-a',
            roundNumber: 1,
            roundStatus,
          },
        ],
        timeline: { startRoundNumber: 1, plannedRoundCount: 1 },
      },
    ],
  } as unknown as PairingsBoard
}

test('blocked publishing shows the reason instead of the generic hint', () => {
  const reason = '2 players need an opponent or a bye'
  const blocked = describeNextStep(
    board(
      {
        kind: 'publishPairings',
        ready: false,
        reason,
        roundId:
          'round-1' as PairingsBoard['phases'][number]['rounds'][number]['_id'],
      },
      'in_progress',
    ),
  )
  expect(blocked.hint).toBe(reason)
  expect(blocked.body).toBe('unpublished-pairings')

  const ready = describeNextStep(
    board(
      {
        kind: 'publishPairings',
        ready: true,
        reason: null,
        roundId:
          'round-1' as PairingsBoard['phases'][number]['rounds'][number]['_id'],
      },
      'in_progress',
    ),
  )
  expect(ready.hint).toBe(
    'Players cannot see their tables until pairings are published.',
  )
})

test('completing the tournament gets its own body, not between-rounds', () => {
  const description = describeNextStep(
    board({ kind: 'completeTournament', ready: true, reason: null }),
  )
  expect(description.body).toBe('final-round-complete')
  expect(description.headline).toBe('Final round complete')
  expect(description.hint).toBe('Posts final standings and closes the event.')

  const nextRound = describeNextStep(
    board({ kind: 'generateNextRound', ready: true, reason: null }),
  )
  expect(nextRound.body).toBe('between-rounds')
})

test('review mode keeps progression separate from publication', () => {
  const tournament = board({
    kind: 'completeTournament',
    ready: true,
    reason: null,
  })
  tournament.tournament.reviewStandings = true
  expect(describeNextStep(tournament).hint).toContain(
    'Release final standings separately',
  )
  tournament.nextStep = { kind: 'generateNextRound', ready: true, reason: null }
  expect(describeNextStep(tournament).hint).toContain(
    'without releasing standings',
  )
})

test('the action and confirmation say when ending a round posts standings', () => {
  const tournament = board(
    {
      kind: 'completeRound',
      ready: true,
      reason: null,
      roundId:
        'round-1' as PairingsBoard['phases'][number]['rounds'][number]['_id'],
    },
    'in_progress',
  )
  expect(describeNextStep(tournament)).toMatchObject({
    actionLabel: 'End round & post standings',
    reviewLabel: 'Complete round and post standings',
  })
  tournament.tournament.reviewStandings = true
  expect(describeNextStep(tournament)).toMatchObject({
    actionLabel: 'End round',
    reviewLabel: 'Complete round',
  })
})

test('the start waits for an on-demand event’s hours', () => {
  const opensAt = Date.parse('2027-03-06T05:00Z')
  const base = board({ kind: 'startTournament', ready: true, reason: null })
  const waiting = {
    ...base,
    tournament: {
      ...base.tournament,
      lifecycle: 'registration' as const,
      timeZone: 'America/New_York',
      confirmedRegistrationCount: 4,
      onDemand: { opensAt, closesAt: opensAt + 86_400_000 - 1 },
    },
  }
  expect(withinOnDemandHours(waiting, opensAt - 1).nextStep).toMatchObject({
    ready: false,
    reason:
      'Can’t start before it opens on Saturday, March 6, 2027 at 12:00 AM EST',
  })
  const phaseId = 'phase-a' as PairingsBoard['phases'][number]['phase']['_id']
  const pods = {
    ...waiting,
    nextStep: {
      kind: 'startDraft' as const,
      ready: true as const,
      reason: null,
      phaseId,
    },
  }
  expect(withinOnDemandHours(pods, opensAt - 1).nextStep.kind).toBe(
    'startDraft',
  )
  expect(withinOnDemandHours(pods, opensAt - 1).nextStep).toMatchObject({
    ready: false,
  })
  expect(withinOnDemandHours(waiting, opensAt)).toBe(waiting)
  expect(withinOnDemandHours(base, 0)).toBe(base)
  const after = opensAt + 86_400_000
  expect(withinOnDemandHours(waiting, after).nextStep).toMatchObject({
    ready: false,
    reason: 'The last start passed before this event filled',
  })
  const full = {
    ...waiting,
    tournament: { ...waiting.tournament, confirmedRegistrationCount: 8 },
  }
  expect(withinOnDemandHours(full, after)).toBe(full)
  const meeting = {
    ...waiting,
    phases: base.phases.map((entry) => ({
      ...entry,
      phase: { ...entry.phase, playerMeetingStatus: 'in_progress' as const },
    })),
  }
  expect(withinOnDemandHours(meeting, after)).toBe(meeting)
})

test('a draft event walks through seating, drafting and deck building', () => {
  const phaseId = 'phase-a' as PairingsBoard['phases'][number]['phase']['_id']
  const drafting = (
    nextStep: PairingsBoard['nextStep'],
    draftStatus?: 'drafting' | 'building',
    draftStarted = draftStatus !== undefined,
  ) => {
    const base = board(nextStep)
    return describeNextStep({
      ...base,
      tournament: {
        ...base.tournament,
        format: 'draft',
        lifecycle: 'registration',
        playerCapacity: 16,
        draftStarted: draftStarted || undefined,
      },
      field: { ...base.field, active: 14, confirmed: 14 },
      phases: [
        {
          ...base.phases[0],
          rounds: [],
          phase: { ...base.phases[0].phase, draftStatus },
        },
      ],
    })
  }
  const ready = { ready: true, reason: null }
  expect(drafting({ kind: 'startDraft', phaseId, ...ready })).toMatchObject({
    actionLabel: 'Seat the draft',
    hint: 'Seats 14 players at random in 2 pods (8, 6) and closes registration.',
    body: 'registration',
  })
  expect(
    drafting({ kind: 'startDeckBuilding', phaseId, ...ready }, 'drafting'),
  ).toMatchObject({
    headline: 'Drafting',
    actionLabel: 'Start deck building',
    hint: 'Starts a 25:00 clock. Do this when every pod has finished drafting.',
    body: 'draft',
  })
  expect(
    drafting({ kind: 'startTournament', ...ready }, 'building'),
  ).toMatchObject({ headline: 'Deck building', body: 'draft' })
  // After a rewind the seats remain but nobody is building.
  expect(
    drafting({ kind: 'startTournament', ...ready }, undefined, true),
  ).toMatchObject({ headline: 'Ready to pair round 1', body: 'draft' })
})

test('the field counts who is still in from the first draft, not round one', () => {
  expect(fieldIsSet({ lifecycle: 'registration' })).toBe(false)
  expect(fieldIsSet({ lifecycle: 'registration', draftStarted: true })).toBe(
    true,
  )
  expect(fieldIsSet({ lifecycle: 'in_progress' })).toBe(true)
  expect(fieldIsSet({ lifecycle: 'cancelled', draftStarted: true })).toBe(false)
})
