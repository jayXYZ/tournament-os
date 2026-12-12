import { useMemo } from 'react'
import { useQuery } from 'convex/react'
import { Swords } from 'lucide-react'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { displayPlayerName } from '@paper-pairings/core'
import { ManageMatchMenu } from './manage-match-menu'
import { MatchResultCell } from './match-result-cell'
import { toScoreSlip } from './pairing-row'
import type { ColumnDef } from '@tanstack/react-table'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { BestOf } from '@paper-pairings/shared/match-structure'
import type { PairingRow } from './pairing-row'
import {
  ScoreSlipPlayers,
  ScoreSlipTable,
} from '@/components/shared/score-slip'
import { TableEmptyState } from '@/components/shared/table-empty-state'
import { TableLoadingSkeleton } from '@/components/shared/table-loading-skeleton'
import { DataTable, DataTableColumnHeader } from '@/components/ui/data-table'
import {
  DataTableToolbar,
  columnSearch,
} from '@/components/ui/data-table-toolbar'

// Built per render because the manage cell needs the round's phase match
// structure and draw rule to bound result entry, and whether the round's
// pairings are still organizer-editable, its results still enterable, and its
// matches open to time extensions.
function buildPairingColumns(
  bestOf: BestOf,
  allowDraws: boolean,
  canEditPairings: boolean,
  canEnterResults: boolean,
  canExtendTime: boolean,
): Array<ColumnDef<PairingRow>> {
  return [
    {
      id: 'table',
      accessorFn: (row) => row.match.tableNumber ?? Number.POSITIVE_INFINITY,
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title="Table" />
      ),
      meta: { className: 'w-20' },
      cell: ({ row }) => (
        <ScoreSlipTable
          row={toScoreSlip(row.original)}
          timeExtensionMs={row.original.match.timeExtension?.extensionMs}
        />
      ),
    },
    {
      id: 'players',
      accessorFn: (row) =>
        row.players
          .map((player) => displayPlayerName(player.playerName))
          .join(' '),
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title="Players" />
      ),
      // Greedy column absorbs name-length variance so the columns after it stay
      // put as pairings change across pages.
      meta: { className: 'w-full' },
      enableSorting: false,
      cell: ({ row }) => <ScoreSlipPlayers row={toScoreSlip(row.original)} />,
    },
    {
      id: 'result',
      header: 'Result',
      enableSorting: false,
      cell: ({ row }) => <MatchResultCell row={row.original} />,
    },
    {
      id: 'actions',
      header: 'Manage',
      enableSorting: false,
      meta: { className: 'text-right' },
      cell: ({ row }) => (
        <ManageMatchMenu
          row={row.original}
          bestOf={bestOf}
          allowDraws={allowDraws}
          canEditPairings={canEditPairings}
          canEnterResults={canEnterResults}
          canExtendTime={canExtendTime}
        />
      ),
    },
  ]
}

export function PairingsTable({
  roundId,
  bestOf,
  allowDraws,
  canEditPairings,
  canEnterResults,
  canExtendTime,
}: {
  roundId: Id<'tournamentRounds'>
  bestOf: BestOf
  allowDraws: boolean
  canEditPairings: boolean
  canEnterResults: boolean
  canExtendTime: boolean
}) {
  const pairings = useQuery(api.tournaments.rounds.listRoundPairings, {
    roundId,
  })
  const columns = useMemo(
    () =>
      buildPairingColumns(
        bestOf,
        allowDraws,
        canEditPairings,
        canEnterResults,
        canExtendTime,
      ),
    [bestOf, allowDraws, canEditPairings, canEnterResults, canExtendTime],
  )

  if (pairings === undefined) {
    return <TableLoadingSkeleton />
  }

  if (pairings.length === 0) {
    return (
      <TableEmptyState
        icon={Swords}
        title="No matches in this round"
        description="Pairings for this round will appear here once they are generated."
      />
    )
  }

  return (
    <DataTable
      columns={columns}
      data={pairings}
      getRowId={(row) => row.match._id}
      className="min-w-[640px]"
      noResultsLabel="No matches match your search."
      toolbar={(table) => (
        <DataTableToolbar
          search={columnSearch(table.getColumn('players'), 'Search players')}
        />
      )}
    />
  )
}
