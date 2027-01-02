// @vitest-environment jsdom

import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test, vi } from 'vitest'
import { STANDINGS_PER_CHUNK } from '@paper-pairings/shared/standings'
import { StandingsView } from './standings-view'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import { StandingsRows } from '@/components/shared/standings-rows'

const query = vi.hoisted(() => vi.fn())
vi.mock('convex/react', async () => {
  const { queriesThrough } = await import('@/test/queries-through')
  const mock = { useQuery: query }
  return { ...mock, useQueries: queriesThrough(mock.useQuery) }
})
vi.mock('./printing/round-print-dialog', () => ({
  RoundPrintDialog: () => null,
}))

test.each([
  ['eliminated', 'Eliminated'],
  ['cut', 'Missed cut'],
] as const)(
  'organizer and player standings distinguish %s from placement',
  (playoffStatus, label) => {
    const standing = {
      rank: 6,
      matchPoints: 3,
      matchWins: 1,
      matchLosses: 0,
      matchDraws: 0,
      opponentMatchWinPct: 0.5,
      gameWinPct: 1,
      opponentGameWinPct: 0.5,
      playoffStatus,
    }
    const registrationStatus = 'eliminated'
    query
      .mockReturnValueOnce({
        phases: [
          {
            phase: { phaseOrder: 2 },
            timeline: { startRoundNumber: 1, plannedRoundCount: 1 },
            rounds: [{ _id: 'opening', roundStatus: 'completed' }],
          },
        ],
      })
      .mockReturnValueOnce([
        { standing, playerName: 'Ada', registrationStatus },
      ])
    const container = document.createElement('div')
    container.innerHTML = renderToStaticMarkup(
      <StandingsView
        onRoundSelectionChange={vi.fn()}
        publicCode="T"
        tournamentId={'event' as Id<'tournaments'>}
        roundSelection={{}}
      />,
    )
    const cells = container.querySelectorAll('tbody td')
    expect(cells[0].textContent).toBe('6')
    expect(cells[1].textContent).toBe('Ada' + label)

    container.innerHTML = renderToStaticMarkup(
      <StandingsRows
        rows={[
          {
            ...standing,
            registrationStatus,
            name: 'Ada',
            eliminatedInRoundNumber: null,
            isMe: true,
          },
        ]}
      />,
    )
    const spans = Array.from(
      container.querySelectorAll('span'),
      (span) => span.textContent,
    )
    expect(spans).toContain('6')
    expect(spans).toContain(label)
  },
)

test('a large field loads its standings a chunk at a time', () => {
  const standing = (rank: number) => ({
    standing: {
      playerId: `player-${rank}`,
      rank,
      matchPoints: 3,
      matchWins: 1,
      matchLosses: 0,
      matchDraws: 0,
      opponentMatchWinPct: 0.5,
      gameWinPct: 1,
      opponentGameWinPct: 0.5,
      playoffStatus: 'not_started',
    },
    playerName: `Player ${rank}`,
    registrationStatus: 'active',
  })
  const asked: Array<unknown> = []
  query.mockImplementation((_query, args) => {
    if (args === 'skip') return undefined
    if (!('roundId' in args) || !('chunk' in args))
      return 'roundId' in args
        ? undefined
        : {
            phases: [
              {
                phase: { phaseOrder: 1 },
                timeline: { startRoundNumber: 1, plannedRoundCount: 1 },
                rounds: [
                  {
                    _id: 'opening',
                    roundStatus: 'completed',
                    standingsCount: STANDINGS_PER_CHUNK + 1,
                  },
                ],
              },
            ],
          }
    asked.push(args)
    return [standing(args.chunk * STANDINGS_PER_CHUNK + 1)]
  })
  const markup = renderToStaticMarkup(
    <StandingsView
      onRoundSelectionChange={vi.fn()}
      tournamentId={'event' as Id<'tournaments'>}
      publicCode="T"
      roundSelection={{}}
    />,
  )
  query.mockReset()
  expect(asked).toEqual([
    { roundId: 'opening', chunk: 0 },
    { roundId: 'opening', chunk: 1 },
  ])
  expect(markup).toContain('Player 1<')
  expect(markup).toContain(`Player ${STANDINGS_PER_CHUNK + 1}`)
})

test('an open quarterfinal selected in Pairings still offers the completed Swiss export', () => {
  query.mockReturnValueOnce({
    tournament: {
      _id: 'event',
      lifecycle: 'in_progress',
      reviewStandings: true,
    },
    phases: [
      {
        phase: {
          phaseOrder: 1,
          phaseStatus: 'completed',
          phaseCurrentRound: 'swiss',
        },
        timeline: { startRoundNumber: 1, plannedRoundCount: 1 },
        rounds: [
          {
            _id: 'swiss',
            roundNumber: 1,
            roundStatus: 'completed',
            pairingsPublishedAt: 1,
            standingsRelease: { revision: 1, final: false },
          },
        ],
      },
      {
        phase: {
          phaseOrder: 2,
          phaseStatus: 'in_progress',
          phaseCurrentRound: 'quarter',
        },
        timeline: { startRoundNumber: 2, plannedRoundCount: 1 },
        rounds: [
          { _id: 'quarter', roundNumber: 2, roundStatus: 'in_progress' },
        ],
      },
    ],
  })
  const markup = renderToStaticMarkup(
    <StandingsView
      onRoundSelectionChange={vi.fn()}
      publicCode="T"
      tournamentId={'event' as Id<'tournaments'>}
      roundSelection={{ phase: 2, round: 2 }}
    />,
  )
  expect(markup).toContain('Export CSV')
  expect(markup).toContain('No standings yet')
})
