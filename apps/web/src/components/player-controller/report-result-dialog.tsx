import { useReportResult } from '@paper-pairings/core'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { BestOf } from '@paper-pairings/shared/match-structure'
import { ScoreEntryDialog } from '@/components/shared/score-entry-dialog'

export function ReportResultDialog({
  matchId,
  bestOf,
  allowDraws,
  opponentName,
  open,
  onOpenChange,
}: {
  matchId: Id<'tournamentMatches'>
  bestOf: BestOf
  allowDraws: boolean
  opponentName: string
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const reportResult = useReportResult()
  if (!open) return null
  return (
    <ScoreEntryDialog
      key={`${matchId}:${bestOf}:${allowDraws}`}
      bestOf={bestOf}
      allowDraws={allowDraws}
      firstName="You"
      secondName={opponentName}
      onOpenChange={onOpenChange}
      save={({ first, second, gameDraws }) =>
        reportResult({
          matchId,
          myGameWins: first,
          opponentGameWins: second,
          gameDraws,
        })
      }
    />
  )
}
