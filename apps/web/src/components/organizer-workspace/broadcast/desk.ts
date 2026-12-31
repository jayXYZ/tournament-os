import type { FunctionReturnType } from 'convex/server'
import type { api } from '@paper-pairings/backend/convex/_generated/api'

type Showing = Pick<
  FunctionReturnType<typeof api.broadcasts.setup.list>[number],
  'manualEvent' | 'tournament'
>
export type Desk = FunctionReturnType<typeof api.broadcasts.desk.get>
export type Table = Desk['tables'][number]
export type Match = NonNullable<Table['match']>
export type Player = Match['players'][number]

export function showingEvent({ manualEvent, tournament }: Showing) {
  const name = tournament?.name ?? manualEvent?.name
  if (name) return `Showing ${name}`
  return manualEvent
    ? 'Showing a match or details typed in'
    : 'Not showing an event'
}

// Typed text wins over the event's, and an empty one hides it, as on the
// overlay.
export const shownText = (typed: string | undefined, live: string | null) =>
  typed === undefined ? live : typed || null

export function playerLabel(player: Player) {
  return shownText(player.display.name, player.live.name) ?? 'Hidden name'
}

export function withLifeChange(
  desk: Desk,
  args: {
    featureTableId: Table['featureTableId']
    assignmentRevision: number
    gameNumber: number
    registrationId: Player['registrationId']
    change: number
  },
): Desk {
  return {
    ...desk,
    tables: desk.tables.map((table) =>
      table.match &&
      table.featureTableId === args.featureTableId &&
      table.assignmentRevision === args.assignmentRevision &&
      table.match.gameNumber === args.gameNumber
        ? {
            ...table,
            match: {
              ...table.match,
              players: table.match.players.map((player) =>
                player.registrationId === args.registrationId
                  ? { ...player, life: player.life + args.change }
                  : player,
              ),
            },
          }
        : table,
    ),
  }
}
