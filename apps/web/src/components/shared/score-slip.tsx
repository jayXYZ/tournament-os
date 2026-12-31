import { TimerReset } from 'lucide-react'
import {
  displayPlayerName,
  formatGameScoreline,
  matchResultKindLabel,
} from '@paper-pairings/core'
import { formatTimeExtension } from '@paper-pairings/shared/timer-utils'
import type { ReactNode } from 'react'
import type { FunctionReturnType } from 'convex/server'
import type { api } from '@paper-pairings/backend/convex/_generated/api'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'

// The score slip is the one piece of paper every organizer already knows:
// a table number, two names, and a result box that is empty until someone
// writes in it. These pieces are that slip's vocabulary, shared by the
// organizer's Pairings table and overview ledger and the public event page's
// matches, so a match reads the same everywhere.
//
// The slip's shape is the public match projection (getPublicMatches): only
// what anyone may see of a match. Organizer rows convert into it
// (pairing-row.ts toScoreSlip), so nothing organizer-only can reach the
// slip's rendering by accident.
export type ScoreSlip = NonNullable<
  FunctionReturnType<typeof api.tournaments.publicResults.getPublicMatches>
>['matches'][number]

export function ScoreSlipTable({ row }: { row: ScoreSlip }) {
  return (
    <span className="font-mono text-sm font-medium tabular-nums">
      {row.tableNumber ?? <span className="text-muted-foreground">Bye</span>}
    </span>
  )
}

// The marker on a match staff gave extra time, written on the slip beside the
// table number the way a judge pencils "+5" on the paper one.
export function TimeExtensionBadge({ extensionMs }: { extensionMs: number }) {
  const label = formatTimeExtension(extensionMs)
  return (
    <Badge variant="outline" className="whitespace-nowrap tabular-nums">
      <TimerReset data-icon="inline-start" />
      <span className="sr-only">Time extension</span>
      {label}
    </Badge>
  )
}

export function ScoreSlipPlayers({
  row,
  layout = 'stacked',
  beforeName,
  renderName,
}: {
  row: ScoreSlip
  layout?: 'stacked' | 'inline'
  beforeName?: (index: number) => ReactNode
  // Lets a surface that knows who each seat is make the names interactive
  // (the organizer's player dialog), by position in `row.players`. The slip
  // itself carries no player identity — it is the public projection — so the
  // caller maps the index back to its own row.
  renderName?: (name: string, index: number) => ReactNode
}) {
  const isBye = row.players.some((player) => player.isBye)
  const nameAt = (index: number) => {
    const name = displayPlayerName(row.players.at(index)?.name)
    return renderName ? renderName(name, index) : name
  }

  if (layout === 'inline') {
    return (
      <span className="font-medium text-foreground">
        {nameAt(0)}
        {isBye ? (
          <span className="font-normal text-muted-foreground">
            {' '}
            has the bye
          </span>
        ) : (
          <>
            <span className="font-normal text-muted-foreground"> vs </span>
            {nameAt(1)}
          </>
        )}
      </span>
    )
  }

  return (
    <>
      <p className="font-medium text-foreground">
        {beforeName?.(0)}
        {nameAt(0)}
        {isBye ? null : (
          <span className="font-normal text-muted-foreground"> vs.</span>
        )}
      </p>
      {isBye ? (
        <Badge variant="secondary" className="mt-1">
          Bye
        </Badge>
      ) : (
        <p className="font-medium text-foreground">
          {beforeName?.(1)}
          {nameAt(1)}
        </p>
      )}
    </>
  )
}

// The result box. Empty and dashed until a result exists; then the scoreline
// with its provenance, because the scoreline alone cannot say whether a
// result was played, awarded, or reported by a player.
// `pendingLabel` names the empty box: "Awaiting" while the round is live,
// something else where no result will come (a cancelled event).
export function ScoreSlipResult({
  row,
  className,
  pendingLabel = 'Awaiting',
  renderName,
}: {
  row: ScoreSlip
  className?: string
  pendingLabel?: string
  // As on ScoreSlipPlayers, for a row that names the winner only here.
  renderName?: (name: string, index: number) => ReactNode
}) {
  const playerOne = row.players.at(0)
  const playerTwo = row.players.at(1)
  if (row.matchStatus !== 'completed') {
    // Expose the full status on navigation without a live announcement per row.
    return (
      <span
        role="status"
        aria-live="off"
        aria-label={
          pendingLabel === 'Awaiting' ? 'Awaiting result' : pendingLabel
        }
        className={cn(
          'inline-flex h-6 min-w-14 items-center justify-center rounded-sm border border-dashed border-muted-foreground/50 px-1.5 text-xs text-muted-foreground',
          className,
        )}
      >
        <span aria-hidden>{pendingLabel}</span>
      </span>
    )
  }

  const playerOneWins = playerOne?.gameWins ?? 0
  const playerTwoWins = playerOne?.isBye
    ? (playerOne.gameLosses ?? 0)
    : (playerTwo?.gameWins ?? 0)
  const gameDraws = playerOne?.gameDraws ?? 0
  const kindLabel = matchResultKindLabel(row.resultKind)

  let summary: ReactNode
  if (
    row.resultKind === 'no_show' &&
    playerOneWins === 0 &&
    playerTwoWins === 0
  ) {
    summary = 'Double loss'
  } else if (playerOneWins === playerTwoWins) {
    summary = `Draw ${formatGameScoreline(playerOneWins, playerTwoWins, gameDraws)}`
  } else {
    const playerOneWon = playerOneWins > playerTwoWins
    const winner = playerOneWon ? 0 : 1
    const winnerName = displayPlayerName(row.players.at(winner)?.name)
    const winnerWins = playerOneWon ? playerOneWins : playerTwoWins
    const loserWins = playerOneWon ? playerTwoWins : playerOneWins
    const outcome = ` wins ${formatGameScoreline(winnerWins, loserWins, gameDraws)}`
    summary = renderName ? (
      <>
        {renderName(winnerName, winner)}
        {outcome}
      </>
    ) : (
      winnerName + outcome
    )
  }

  return (
    <div className={cn('flex flex-wrap items-center gap-2', className)}>
      <span className="font-medium tabular-nums">{summary}</span>
      {kindLabel !== null ? (
        <Badge variant="secondary">{kindLabel}</Badge>
      ) : null}
      {row.playerReported ? (
        <Badge variant="outline">Player-reported</Badge>
      ) : null}
    </div>
  )
}
