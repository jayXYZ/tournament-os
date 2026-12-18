import { useMutation } from 'convex/react'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import { displayPlayerName } from '@paper-pairings/core'
import type { BestOf } from '@paper-pairings/shared/match-structure'
import type { PairingRow } from './pairing-row'
import { ScoreEntryDialog } from '@/components/shared/score-entry-dialog'

export function EnterResultDialog({
  row,
  bestOf,
  allowDraws,
  open,
  onOpenChange,
  onCloseAutoFocus,
}: {
  row: PairingRow
  bestOf: BestOf
  allowDraws: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
  onCloseAutoFocus?: (event: Event) => void
}) {
  const recordMatchResult = useMutation(
    api.tournaments.rounds.recordMatchResult,
  )
  const { match, players } = row
  const one = players.at(0)
  const two = players.at(1)
  if (!open || !one || !two) return null
  const revision = match.currentResultRevisionId ?? null
  const saved =
    match.matchStatus === 'completed'
      ? {
          first: one.gameWins ?? 0,
          second: two.gameWins ?? 0,
          gameDraws: one.gameDraws ?? 0,
        }
      : undefined

  return (
    <ScoreEntryDialog
      key={`${match._id}:${bestOf}:${allowDraws}`}
      bestOf={bestOf}
      allowDraws={allowDraws}
      firstName={displayPlayerName(one.playerName)}
      secondName={displayPlayerName(two.playerName)}
      staff={{
        tableNumber: match.tableNumber,
        saved,
        revision,
        noShow:
          match.currentResultKind === 'no_show'
            ? one.gameWins === 0 && two.gameWins === 0
              ? 'double'
              : 'single'
            : undefined,
      }}
      onOpenChange={onOpenChange}
      onCloseAutoFocus={onCloseAutoFocus}
      save={({ first, second, gameDraws }, note) =>
        recordMatchResult({
          matchId: match._id,
          expectedResultRevisionId: revision,
          expectedTable: match.tableNumber,
          playerOneRegistrationId: one.playerId,
          playerTwoRegistrationId: two.playerId,
          playerOneGameWins: first,
          playerTwoGameWins: second,
          gameDraws,
          ...(note ? { note } : {}),
        })
      }
    />
  )
}
