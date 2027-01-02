// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { getFunctionName } from 'convex/server'
import { afterEach, expect, test, vi } from 'vitest'
import { DraftSeatingCard } from '../draft-seating-card'
import { PairingsTable } from '../pairings/pairings-table'
import { PlayerDialogProvider } from './player-dialog'
import type { FunctionReference } from 'convex/server'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'

// Every name opens its own player's dialog: both seats of a pairing, a bye,
// and every draft seat.

const opened = vi.hoisted((): Array<unknown> => [])

vi.mock('convex/react', async () => {
  const { queriesThrough } = await import('@/test/queries-through')
  const mock = {
    useMutation: () => vi.fn(),
    useQuery: (query: FunctionReference<'query'>, args: unknown) => {
      const seat = (n: number, name: string) => ({
        _id: `seat-${n}`,
        registrationId: `seated-${n}`,
        playerName: name,
        podNumber: 1,
        seatNumber: n,
        registrationStatus: n === 1 ? 'active' : 'dropped',
      })
      switch (getFunctionName(query)) {
        case 'tournaments/registrations:getRegistrationDetail':
          opened.push((args as { registrationId: string }).registrationId)
          return undefined
        case 'tournaments/rounds:listRoundPairings':
          return [
            {
              match: { _id: 'bye-1', matchStatus: 'completed' },
              players: [{ playerId: 'bye-one', playerName: 'Bo', isBye: true }],
            },
            {
              match: { _id: 'bye-2', matchStatus: 'completed' },
              players: [{ playerId: 'bye-two', playerName: 'Cy', isBye: true }],
            },
            {
              match: {
                _id: 'match-1',
                matchStatus: 'completed',
                tableNumber: 1,
                reportedByRegistrationId: 'reporter',
              },
              players: [
                { playerId: 'reporter', playerName: 'Di', gameWins: 0 },
                { playerId: 'winner', playerName: 'Ed', gameWins: 2 },
              ],
            },
          ]
        // Bo has a name only staff see. It still opens Bo's own dialog.
        case 'tournaments/rounds:listRoundPlayerLabels':
          return [{ registrationId: 'bye-one', label: 'Bo Ray (Bo)' }]
        case 'tournaments/registrations:roundFavorites':
          return []
        case 'tournaments/draft:listDraftSeats':
          return { seats: [seat(1, 'Flo'), seat(2, 'Gus')] }
      }
      throw new Error(`Unexpected query ${getFunctionName(query)}`)
    },
  }
  return { ...mock, useQueries: queriesThrough(mock.useQuery) }
})
vi.mock('@tanstack/react-router', () => ({ Link: 'a' }))

let host: HTMLDivElement
let root: ReturnType<typeof createRoot>

async function mount(children: React.ReactNode) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  await act(() =>
    root.render(<PlayerDialogProvider>{children}</PlayerDialogProvider>),
  )
}

afterEach(async () => {
  await act(() => root.unmount())
  host.remove()
  opened.length = 0
  vi.unstubAllGlobals()
})

async function open(name: string) {
  const button = Array.from(
    host.querySelectorAll<HTMLButtonElement>('button[aria-haspopup="dialog"]'),
  ).find((node) => node.textContent === name)
  if (!button) throw new Error(`${name} is not a way into their dialog`)
  await act(() => button.click())
  return opened.at(-1)
}

test('byes and both seats of a pairing open their own dialog', async () => {
  await mount(
    <PairingsTable
      tournamentId={'tournament-1' as Id<'tournaments'>}
      roundId={'round-1' as Id<'tournamentRounds'>}
      matchSlices={1}
      bestOf={3}
      allowDraws
      canEditPairings={false}
      canEnterResults
      isPublishedLiveRound
    />,
  )
  expect(await open('Bo Ray (Bo)')).toBe('bye-one')
  expect(await open('Cy')).toBe('bye-two')
  expect(await open('Di')).toBe('reporter')
  expect(host.textContent).toContain('Ed wins 2–0')
  expect(await open('Ed')).toBe('winner')
})

test('draft seats open their own dialog, including a player who left', async () => {
  await mount(
    <DraftSeatingCard
      phase={{
        _id: 'phase-1' as Id<'tournamentPhases'>,
        phaseStatus: 'upcoming',
        draftStatus: 'drafting',
      }}
      ended={false}
      undoesStart={false}
      onDemand={false}
      revision={1}
    />,
  )
  expect(await open('Flo')).toBe('seated-1')
  expect(await open('Gus')).toBe('seated-2')
})
