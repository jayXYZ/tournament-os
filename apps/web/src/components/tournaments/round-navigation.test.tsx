import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import { useTournamentRoundNavigation } from './round-navigation'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { TournamentRoundNavigationPhase } from './round-navigation'

const phase = (
  phaseOrder: number,
  fields: Partial<TournamentRoundNavigationPhase['phase']>,
  rounds: TournamentRoundNavigationPhase['rounds'] = [],
): TournamentRoundNavigationPhase => ({
  phase: {
    _id: `phase-${phaseOrder}` as Id<'tournamentPhases'>,
    bestOf: 3,
    phaseName: `Phase ${phaseOrder}`,
    phaseOrder,
    phaseStatus: 'upcoming',
    phaseTotalRounds: 1,
    phaseType: 'swiss',
    ...fields,
  },
  rounds,
})
const played = phase(
  1,
  { phaseStatus: 'completed', draftStatus: 'completed' },
  [
    {
      _id: 'round-1' as Id<'tournamentRounds'>,
      roundName: 'Round 1',
      roundNumber: 1,
      roundStatus: 'completed',
      matchSlices: 1,
    },
  ],
)

function Shown(props: {
  phases: Array<TournamentRoundNavigationPhase>
  ended: boolean
}) {
  const { activePhase, openingSelected, selectedRound } =
    useTournamentRoundNavigation(props.phases, 'all', {}, props.ended)
  return `${activePhase?.phase.phaseName}, ${openingSelected ?? selectedRound?.roundName}`
}

test.each([
  [
    'a later draft',
    [played, phase(2, { draftStatus: 'drafting' })],
    false,
    'Phase 2, draft',
  ],
  [
    'a later draft on an ended event',
    [played, phase(2, { draftStatus: 'drafting' })],
    true,
    'Phase 1, Round 1',
  ],
  [
    'a draft whose first round was rewound',
    [phase(1, { draftStatus: 'completed' })],
    false,
    'Phase 1, draft',
  ],
  [
    'an ended event with nothing but its draft',
    [phase(1, { draftStatus: 'drafting' })],
    true,
    'Phase 1, draft',
  ],
])('%s opens on the right seating or round', (_, phases, ended, expected) => {
  expect(renderToStaticMarkup(<Shown phases={phases} ended={ended} />)).toBe(
    expected,
  )
})
