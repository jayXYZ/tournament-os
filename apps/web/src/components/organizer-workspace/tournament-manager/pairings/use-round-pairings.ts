import { useMemo } from 'react'
import { useQuery } from 'convex/react'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { PairingRow } from './pairing-row'

// A round's pairings under the organizer's names for each player. The names
// need the whole roster, so they have their own subscription and a reported
// result reloads only the round. Both load before anything shows: a pairing
// alone carries only the name other players see.
export function useRoundPairings(
  tournamentId: Id<'tournaments'>,
  roundId: Id<'tournamentRounds'>,
): Array<PairingRow> | undefined {
  const pairings = useQuery(api.tournaments.rounds.listRoundPairings, {
    roundId,
  })
  const labels = useQuery(api.tournaments.rounds.listRoundPlayerLabels, {
    tournamentId,
  })
  return useMemo(() => {
    if (!pairings || !labels) return undefined
    const names = new Map(labels.map((row) => [row.registrationId, row.label]))
    return pairings.map(({ match, players }) => ({
      match,
      players: players.map((player) => ({
        ...player,
        playerName: names.get(player.playerId) ?? player.playerName,
      })),
    }))
  }, [pairings, labels])
}
