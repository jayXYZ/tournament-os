import { createContext, useCallback, useContext, useState } from 'react'
import { useQuery } from 'convex/react'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import type { ReactNode } from 'react'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { RoundPrint } from './round-sheet'
import { Button } from '@/components/ui/button'

type Copy = Pick<RoundPrint, 'kind' | 'round' | 'revision'> & {
  roundId: Id<'tournamentRounds'>
}
const TrackPrint = createContext<((copy: Copy) => void) | null>(null)

export function useTrackPrint() {
  const track = useContext(TrackPrint)
  if (!track) throw new Error('Printing requires the tournament workspace')
  return track
}

// Keep only version markers for the lifetime of this event's workspace.
// The browser cannot distinguish printing from cancelling. A subsequent
// attempt must never acknowledge a warning on the operator's behalf.
export function PrintedRounds({
  tournamentId,
  children,
}: {
  tournamentId: Id<'tournaments'>
  children: ReactNode
}) {
  const [copies, setCopies] = useState<Record<string, Copy>>({})
  const board = useQuery(
    api.tournaments.rounds.getPairingsBoard,
    Object.keys(copies).length ? { tournamentId } : 'skip',
  )
  const rounds = new Map(
    board?.phases.flatMap((p) => p.rounds.map((r) => [r._id, r] as const)),
  )
  const changed = Object.entries(copies).filter(([, copy]) => {
    const round = rounds.get(copy.roundId)
    if (!round) return !!board
    return copy.kind === 'standings'
      ? round.roundStatus !== 'completed' || round.updatedAt !== copy.revision
      : (round.pairingRevision ?? 0) !== copy.revision
  })

  const track = useCallback((copy: Copy) => {
    const key = `${copy.roundId}:${copy.kind}:${copy.revision}`
    setCopies((prev) => ({ ...prev, [key]: copy }))
  }, [])
  return (
    <TrackPrint.Provider value={track}>
      {changed.length > 0 && (
        <div className="flex items-center justify-between gap-3 rounded-md border p-3">
          <p role="alert" className="text-sm">
            {Array.from(
              new Set(changed.map(([, c]) => `${c.round} ${c.kind}`)),
            ).join(', ')}{' '}
            changed. Replace any printed copies before posting.
          </p>
          <Button
            variant="outline"
            onClick={() =>
              setCopies((prev) => {
                const next = { ...prev }
                for (const [key] of changed) delete next[key]
                return next
              })
            }
          >
            Dismiss
          </Button>
        </div>
      )}
      {children}
    </TrackPrint.Provider>
  )
}
