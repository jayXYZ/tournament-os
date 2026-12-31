import { Fragment, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useQuery } from 'convex/react'
import { ClipboardCheck } from 'lucide-react'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { displayPlayerName } from '@paper-pairings/core'
import { EnterResultDialog } from './pairings/enter-result-dialog'
import { TableDetails } from './pairings/table-details'
import { pairingPlayerName, toScoreSlip } from './pairings/pairing-row'
import { PlayerNameButton } from './player/player-dialog'
import type { ReactNode } from 'react'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { BestOf } from '@paper-pairings/shared/match-structure'
import type { PairingRow } from './pairings/pairing-row'
import {
  ScoreSlipPlayers,
  ScoreSlipResult,
  ScoreSlipTable,
  TimeExtensionBadge,
} from '@/components/shared/score-slip'
import { SectionHeader } from '@/components/shared/section-header'
import { Button } from '@/components/ui/button'
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'

type EditResult = (id: Id<'tournamentMatches'>) => void

// A report moves the match between lists. Keep the editor and its draft
// mounted against the full pairing while the round remains open.
export function OverviewLedger({
  roundId,
  roundLabel,
  bestOf,
  allowDraws,
  publicCode,
  children,
}: {
  roundId: Id<'tournamentRounds'>
  roundLabel: string
  bestOf: BestOf
  allowDraws: boolean
  publicCode: string
  children: ReactNode
}) {
  const pairings = useQuery(api.tournaments.rounds.listRoundPairings, {
    roundId,
  })
  const [editing, setEditing] = useState<Id<'tournamentMatches'> | null>(null)
  const active = pairings?.find((row) => row.match._id === editing)

  return (
    <>
      <OutstandingTablesCard
        pairings={pairings}
        roundLabel={roundLabel}
        publicCode={publicCode}
        edit={setEditing}
      />
      <div className="flex flex-col gap-8">
        <PlayerReportedResultsCard pairings={pairings} edit={setEditing} />
        {children}
      </div>
      {active && (
        <EnterResultDialog
          row={active}
          bestOf={bestOf}
          allowDraws={allowDraws}
          open
          onOpenChange={(open) => {
            if (!open) setEditing(null)
          }}
        />
      )}
    </>
  )
}

function OutstandingTablesCard({
  pairings,
  roundLabel,
  publicCode,
  edit,
}: {
  pairings: Array<PairingRow> | undefined
  roundLabel: string
  publicCode: string
  edit: EditResult
}) {
  if (pairings === undefined) {
    return <Skeleton className="h-64" />
  }

  const byes = pairings.filter((row) =>
    row.players.some((player) => player.isBye),
  )
  const tables = pairings.filter(
    (row) => !row.players.some((player) => player.isBye),
  )
  const outstanding = tables.filter(
    (row) => row.match.matchStatus !== 'completed',
  )

  return (
    <section className="flex flex-col gap-4">
      <SectionHeader
        title={
          outstanding.length === 0
            ? 'All tables reported'
            : `Waiting on ${outstanding.length} ${outstanding.length === 1 ? 'table' : 'tables'}`
        }
        description={
          <>
            {roundLabel}, {tables.length}{' '}
            {tables.length === 1 ? 'table' : 'tables'}
            {byes.length > 0
              ? `, ${byes.length} ${byes.length === 1 ? 'bye' : 'byes'}`
              : ''}
            .{' '}
            <Link
              to="/admin/tournaments/$tournamentId/pairings"
              params={{ tournamentId: publicCode }}
              className="underline underline-offset-4 hover:text-foreground"
            >
              All pairings
            </Link>
          </>
        }
      />
      <div className="flex flex-col gap-4">
        {outstanding.length === 0 ? (
          <Empty className="py-8">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <ClipboardCheck />
              </EmptyMedia>
              <EmptyTitle>Every result is in</EmptyTitle>
              <EmptyDescription>
                Complete the round to calculate standings.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <ul className="divide-y divide-border">
            {outstanding.map((row) => (
              <LedgerRow key={row.match._id} row={row} edit={edit} />
            ))}
          </ul>
        )}
        {byes.length > 0 ? (
          <p className="text-xs text-muted-foreground">
            {byes.length === 1 ? 'Bye this round: ' : 'Byes this round: '}
            <span className="font-medium text-foreground">
              {byes.map(({ match, players }, index) => (
                <Fragment key={match._id}>
                  {index > 0 ? ', ' : null}
                  {/* A bye match has one player row, itself flagged isBye
                      (validators.ts), so the player is that row. */}
                  <PlayerNameButton
                    registrationId={players[0].playerId}
                    name={displayPlayerName(players[0].playerName)}
                    className="py-1"
                  />
                </Fragment>
              ))}
            </span>
            . Awarded as a win, no table.
          </p>
        ) : null}
      </div>
    </section>
  )
}

function LedgerRow({ row, edit }: { row: PairingRow; edit: EditResult }) {
  const slip = toScoreSlip(row)
  return (
    <li className="flex items-center gap-4 py-2.5">
      <span className="w-8 shrink-0 text-right">
        <ScoreSlipTable row={slip} />
      </span>
      <div className="min-w-0 flex-1 text-sm wrap-anywhere">
        <ScoreSlipPlayers
          row={slip}
          layout="inline"
          renderName={pairingPlayerName(row)}
        />
        <TableDetails match={row.match} />
      </div>
      <ScoreSlipResult
        row={slip}
        className="hidden sm:inline-flex"
        pendingLabel="Unreported"
      />
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-label={`Enter result for table ${row.match.tableNumber}`}
        onClick={() => edit(row.match._id)}
      >
        Enter result
      </Button>
    </li>
  )
}

function PlayerReportedResultsCard({
  pairings,
  edit,
}: {
  pairings: Array<PairingRow> | undefined
  edit: EditResult
}) {
  const reports = (pairings ?? []).filter(
    (row) =>
      row.match.matchStatus === 'completed' &&
      row.match.reportedByRegistrationId !== undefined,
  )
  if (reports.length === 0) {
    return null
  }

  return (
    <section className="flex flex-col gap-4">
      <SectionHeader
        title="Player-reported results"
        description="Reports count immediately. You can correct a result while the round is open."
      />
      <div>
        <ul className="divide-y divide-border">
          {reports.map((row) => (
            <PlayerReportedRow key={row.match._id} row={row} edit={edit} />
          ))}
        </ul>
      </div>
    </section>
  )
}

function PlayerReportedRow({
  row,
  edit,
}: {
  row: PairingRow
  edit: EditResult
}) {
  const reporter = row.players.find(
    (player) => player.playerId === row.match.reportedByRegistrationId,
  )
  return (
    <li className="flex flex-col gap-1.5 py-2.5 text-sm">
      <div className="flex items-center gap-3">
        <span className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="size-1.5 shrink-0 rounded-full bg-round-pairings"
          />
          <span className="text-muted-foreground">Table</span>
          <ScoreSlipTable row={toScoreSlip(row)} />
        </span>
        {row.match.timeExtension ? (
          <TimeExtensionBadge
            extensionMs={row.match.timeExtension.extensionMs}
          />
        ) : null}
        <span className="ml-auto">
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label={`Edit result for table ${row.match.tableNumber}`}
            onClick={() => edit(row.match._id)}
          >
            Edit result
          </Button>
        </span>
      </div>
      <ScoreSlipResult
        row={toScoreSlip(row)}
        renderName={pairingPlayerName(row)}
      />
      <p className="text-xs text-muted-foreground">
        Reported by{' '}
        {reporter ? (
          <PlayerNameButton
            registrationId={reporter.playerId}
            name={displayPlayerName(reporter.playerName)}
            className="py-1"
          />
        ) : (
          displayPlayerName(undefined)
        )}
        .
      </p>
    </li>
  )
}
