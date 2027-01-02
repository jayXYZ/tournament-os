// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import type { Root } from 'react-dom/client'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'

const query = vi.hoisted(() => vi.fn())
vi.mock('convex/react', async () => {
  const { queriesThrough } = await import('@/test/queries-through')
  return { useQuery: query, useQueries: queriesThrough(query) }
})

const { useQueryParts } = await import('./use-query-parts')
const { useRoundPairings } =
  await import('@/components/organizer-workspace/tournament-manager/pairings/use-round-pairings')

const answers = new Map<string, unknown>()
let latest: unknown
function Parts({ round, slices }: { round: string; slices: number }) {
  const roundId = round as Id<'tournamentRounds'>
  latest = useQueryParts(
    api.tournaments.rounds.listRoundPairings,
    Array.from({ length: slices }, (_, slice) => ({ roundId, slice })),
    roundId,
  )
  return null
}
function Pairings() {
  latest = useRoundPairings(
    'event' as Id<'tournaments'>,
    'one' as Id<'tournamentRounds'>,
    2,
  )
  return null
}

let root: Root
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  answers.clear()
  query.mockImplementation((_query, { roundId, slice }) =>
    answers.get(roundId === undefined ? 'labels' : `${roundId} ${slice}`),
  )
  root = createRoot(document.createElement('div'))
})
afterEach(() => {
  act(() => root.unmount())
  vi.unstubAllGlobals()
})
function parts(round: string, slices: number) {
  act(() => root.render(<Parts round={round} slices={slices} />))
  return latest
}

test('waits for every part, then holds the last full answer for the same thing', () => {
  answers.set('one 0', ['a'])
  expect(parts('one', 2)).toBeUndefined()
  answers.set('one 1', ['b'])
  expect(parts('one', 2)).toEqual([['a'], ['b']])
  expect(parts('one', 3)).toEqual([['a'], ['b']])
  answers.set('one 2', ['c'])
  expect(parts('one', 3)).toEqual([['a'], ['b'], ['c']])
  expect(parts('two', 1)).toBeUndefined()
})

test('a part that fails throws, as a whole query would', () => {
  answers.set('one 0', new Error('Refused'))
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  expect(() => parts('one', 1)).toThrow('Refused')
  logged.mockRestore()
})

test("a round's slices read as one list in table order, under staff names", () => {
  const pairing = (tableNumber: number | undefined, playerId: string) => ({
    match: { _id: `match-${playerId}`, tableNumber },
    players: [{ playerId, playerName: 'Listed' }],
  })
  answers.set('one 0', [pairing(1, 'ada'), pairing(3, 'cal')])
  answers.set('labels', [{ registrationId: 'dee', label: 'Dee Desk' }])
  act(() => root.render(<Pairings />))
  expect(latest).toBeUndefined()
  answers.set('one 1', [pairing(undefined, 'bye'), pairing(2, 'dee')])
  act(() => root.render(<Pairings />))
  expect(latest).toMatchObject([
    { players: [{ playerId: 'bye' }] },
    { players: [{ playerId: 'ada', playerName: 'Listed' }] },
    { players: [{ playerId: 'dee', playerName: 'Dee Desk' }] },
    { players: [{ playerId: 'cal' }] },
  ])
})
