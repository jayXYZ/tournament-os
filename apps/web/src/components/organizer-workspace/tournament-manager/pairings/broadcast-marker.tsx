import { createContext, useContext } from 'react'
import { useMutation } from 'convex/react'
import { Video } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import { mutationErrorMessage } from '@paper-pairings/core'
import type { FunctionReturnType } from 'convex/server'
import type { PairingRow } from './pairing-row'
import { Badge } from '@/components/ui/badge'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'

export const CoverageMarker =
  createContext<FunctionReturnType<typeof api.tournaments.broadcast.marker>>(
    null,
  )

export function CoverageBadge({ row }: { row: PairingRow }) {
  const marker = useContext(CoverageMarker)
  if (!marker || marker.marked !== row.match._id) return null
  return (
    <Badge variant="outline" className="mt-1 print:hidden">
      <Video data-icon="inline-start" />
      Coverage candidate
    </Badge>
  )
}

export function CoverageAction({ row }: { row: PairingRow }) {
  const marker = useContext(CoverageMarker)
  const mark = useMutation(api.tournaments.broadcast.markCandidate)
  const { match, players } = row
  const table = match.tableNumber
  if (
    !marker ||
    marker.roundId !== match.tournamentRoundId ||
    table === undefined ||
    match.matchStatus !== 'upcoming' ||
    match.tableEmpty ||
    players.length !== 2 ||
    players.some((player) => player.isBye)
  )
    return null
  const marked = marker.marked === match._id
  const {
    sourceId,
    candidateRevision,
    roundId,
    pairingRevision,
    rewindRevision,
  } = marker
  async function save() {
    try {
      await mark({
        tournamentId: match.tournamentId,
        sourceId,
        candidateRevision,
        selection: {
          roundId,
          pairingRevision,
          rewindRevision,
          matchId: match._id,
          table: table!,
        },
      })
      toast.success('Table ' + table + ' marked for coverage.', {
        description: 'Review it in Broadcast.',
      })
    } catch (error) {
      toast.error(mutationErrorMessage(error, 'Could not mark this pairing.'))
    }
  }
  return (
    <DropdownMenuItem disabled={marked} onSelect={() => void save()}>
      <Video />
      {marked ? 'Marked for coverage' : 'Mark for coverage'}
    </DropdownMenuItem>
  )
}
