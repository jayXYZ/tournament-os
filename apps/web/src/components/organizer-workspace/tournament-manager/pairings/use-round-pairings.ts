import { useMemo } from 'react'
import { useQuery } from 'convex/react'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { PairingRow } from './pairing-row'
import { useQueryParts } from '@/hooks/use-query-parts'
import { inTableOrder } from '@/lib/table-order'

// A round's pairings under the organizer's names for each player. The names
// need the whole roster, so they have their own subscription and a reported
// result reloads only the slice its table is in. Both load before anything
// shows: a pairing alone carries only the name other players see.
export function useRoundPairings(
  tournamentId: Id<'tournaments'>,
  roundId: Id<'tournamentRounds'>,
  slices: number,
): Array<PairingRow> | undefined {
  const loaded = useQueryParts(
    api.tournaments.rounds.listRoundPairings,
    Array.from({ length: slices }, (_, slice) => ({ roundId, slice })),
    roundId,
  )
  const labels = useQuery(api.tournaments.rounds.listRoundPlayerLabels, {
    tournamentId,
  })
  return useMemo(() => {
    if (!loaded || !labels) return undefined
    const names = new Map(labels.map((row) => [row.registrationId, row.label]))
    const pairings = inTableOrder(loaded.flat(), ({ match }) => match)
    return pairings.map(({ match, players }) => ({
      match,
      players: players.map((player) => ({
        ...player,
        playerName: names.get(player.playerId) ?? player.playerName,
      })),
    }))
  }, [loaded, labels])
}
