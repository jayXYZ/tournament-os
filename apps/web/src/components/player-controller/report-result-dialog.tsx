import { useReportResult } from '@paper-pairings/core/player-writes'
import type { ReactNode } from 'react'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { BestOf } from '@paper-pairings/shared/match-structure'
import { ScoreEntryDialog } from '@/components/shared/score-entry-dialog'

export function ReportResultDialog({
  tournamentId,
  registrationId,
  matchId,
  bestOf,
  allowDraws,
  opponentName,
  open,
  onOpenChange,
  onCloseAutoFocus,
  onSubmitted,
  children,
}: {
  tournamentId: Id<'tournaments'>
  registrationId: Id<'tournamentRegistrations'>
  matchId: Id<'tournamentMatches'>
  bestOf: BestOf
  allowDraws: boolean
  opponentName: string
  open: boolean
  onCloseAutoFocus?: (event: Event) => void
  onOpenChange: (open: boolean) => void
  onSubmitted: () => void
  children?: ReactNode
}) {
  const reportResult = useReportResult({ tournamentId, registrationId })
  if (!open) return null
  return (
    <ScoreEntryDialog
      key={`${matchId}:${bestOf}:${allowDraws}`}
      bestOf={bestOf}
      allowDraws={allowDraws}
      firstName="You"
      secondName={opponentName}
      onOpenChange={onOpenChange}
      onCloseAutoFocus={onCloseAutoFocus}
      save={async ({ first, second, gameDraws }) => {
        await reportResult({
          matchId,
          myGameWins: first,
          opponentGameWins: second,
          gameDraws,
        })
        onSubmitted()
      }}
    >
      {children}
    </ScoreEntryDialog>
  )
}
