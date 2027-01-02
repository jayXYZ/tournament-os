import { useMemo } from 'react'
import { Trophy } from 'lucide-react'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import {
  displayPlayerName,
  formatPercent,
  formatRecord,
  standingStatusLabel,
} from '@paper-pairings/core'
import { STANDINGS_PER_CHUNK } from '@paper-pairings/shared/standings'
import {
  FavoriteMark,
  FavoritesFilter,
  NoFavorites,
  RoundFavoritesProvider,
  useRoundFavorites,
} from './favorites'
import { PlayerNameButton } from './player/player-dialog'
import { RoundPicker } from './round-picker'
import { StandingsExport } from './standings-export'
import { StandingsReview } from './standings-review'
import { RoundPrintDialog } from './printing/round-print-dialog'
import type { FunctionReturnType } from 'convex/server'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { RoundSelection } from '@/components/tournaments'
import type {
  DataTableColumnDef,
  DataTableRow,
} from '@/components/ui/data-table'
import { StandingsRows } from '@/components/shared/standings-rows'
import { TableEmptyState } from '@/components/shared/table-empty-state'
import { TableLoadingSkeleton } from '@/components/shared/table-loading-skeleton'
import { useTournamentRoundNavigation } from '@/components/tournaments'
import { useQueryParts } from '@/hooks/use-query-parts'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { DataTable, DataTableColumnHeader } from '@/components/ui/data-table'
import {
  DataTableToolbar,
  columnSearch,
} from '@/components/ui/data-table-toolbar'
import { usePairingsBoard } from '@/components/organizer-workspace/tournament-manager/use-pairings-board'

type StandingRow = FunctionReturnType<
  typeof api.tournaments.rounds.listRoundStandings
>[number]

export function StandingsView({
  tournamentId,
  publicCode,
  roundSelection,
  onRoundSelectionChange,
}: {
  tournamentId: Id<'tournaments'>
  publicCode: string
  roundSelection: RoundSelection
  onRoundSelectionChange: (selection: RoundSelection) => void
}) {
  const board = usePairingsBoard(publicCode)

  const tournament = board?.tournament
  const phases = board?.phases ?? []
  const navigation = useTournamentRoundNavigation(
    phases,
    'completed',
    roundSelection,
  )
  // Pairings can select a phase with no completed round.
  // Keep the previous phase's sheet available without changing the selection.
  const exportRound =
    navigation.selectedRound ??
    phases
      .flatMap(({ rounds }) => rounds)
      .filter((round) => round.roundStatus === 'completed')
      .at(-1)

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-end gap-2 empty:hidden">
        {board && (
          <RoundPicker
            board={board}
            navigation={navigation}
            onSelect={onRoundSelectionChange}
          />
        )}
        {board && tournament?.reviewStandings && navigation.selectedRound && (
          <StandingsReview
            key={navigation.selectedRound._id}
            board={board}
            roundId={navigation.selectedRound._id}
          />
        )}
        {board && tournament && (
          <StandingsExport
            key={tournamentId}
            board={board}
            roundId={exportRound?._id}
          />
        )}
        <RoundPrintDialog
          tournamentId={tournamentId}
          kind="standings"
          roundId={
            navigation.selectedRound?.pairingsPublishedAt !== undefined
              ? navigation.selectedRound._id
              : undefined
          }
        />
      </div>
      {board && tournament?.reviewStandings && navigation.selectedRound && (
        <p className="text-sm text-muted-foreground">
          This table and its printout show staff results. Check the release
          before posting copies.
        </p>
      )}
      {board === undefined ? (
        <TableLoadingSkeleton />
      ) : !navigation.selectedRound ? (
        <TableEmptyState
          icon={Trophy}
          title="No standings yet"
          description="Standings are generated when a round is completed. Finish a round to see the leaderboard here."
        />
      ) : (
        <StandingsTable round={navigation.selectedRound} />
      )}
    </section>
  )
}

const standingColumns: Array<DataTableColumnDef<StandingRow>> = [
  {
    id: 'rank',
    accessorFn: (row) => row.standing.rank,
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="Rank" />
    ),
    meta: { className: 'w-16' },
    cell: ({ row }) => (
      <span className="font-medium tabular-nums">
        {row.original.standing.rank}
      </span>
    ),
  },
  {
    id: 'player',
    accessorFn: (row) => displayPlayerName(row.playerName),
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="Player" />
    ),
    // Greedy column absorbs name-length variance so the stat columns stay put.
    meta: { className: 'w-full' },
    cell: ({ row }) => {
      const statusLabel = standingStatusLabel({
        registrationStatus: row.original.registrationStatus,
        playoffStatus: row.original.standing.playoffStatus,
        eliminatedInRoundNumber:
          row.original.standing.eliminatedInRoundNumber ?? null,
      })
      return (
        <p className="font-medium text-foreground">
          <FavoriteMark seat={row.original.standing.playerId} />
          <PlayerNameButton
            registrationId={row.original.standing.playerId}
            name={displayPlayerName(row.original.playerName)}
          />
          {statusLabel ? (
            <span className="ml-2 text-xs font-normal text-muted-foreground">
              {statusLabel}
            </span>
          ) : null}
        </p>
      )
    },
  },
  {
    id: 'points',
    accessorFn: (row) => row.standing.matchPoints,
    header: ({ column }) => (
      <DataTableColumnHeader
        column={column}
        title="Points"
        className="ml-auto"
      />
    ),
    meta: { className: 'text-right' },
    cell: ({ row }) => (
      <span className="font-medium tabular-nums">
        {row.original.standing.matchPoints}
      </span>
    ),
  },
  {
    id: 'record',
    enableSorting: false,
    header: 'Record',
    meta: { className: 'text-right' },
    cell: ({ row }) => {
      const { standing } = row.original
      return (
        <span className="tabular-nums">
          {formatRecord(
            standing.matchWins,
            standing.matchLosses,
            standing.matchDraws,
          )}
        </span>
      )
    },
  },
  ...(
    [
      { id: 'omw', title: 'OMW%', key: 'opponentMatchWinPct' },
      { id: 'gw', title: 'GW%', key: 'gameWinPct' },
      { id: 'ogw', title: 'OGW%', key: 'opponentGameWinPct' },
    ] as const
  ).map(({ id, title, key }): DataTableColumnDef<StandingRow> => ({
    id,
    accessorFn: (row) => row.standing[key],
    header: ({ column }) => (
      <DataTableColumnHeader
        column={column}
        title={title}
        className="ml-auto"
      />
    ),
    meta: { className: 'text-right' },
    cell: ({ row }) => (
      <span className="tabular-nums text-muted-foreground">
        {formatPercent(row.original.standing[key])}
      </span>
    ),
  })),
]

// TanStack's filtered model keeps the original rank order before sorting
// and paging. Read it live, independently of the pinned release preview.
function FavoriteRanks({
  rows,
  hasPlacements,
}: {
  rows: Array<DataTableRow<StandingRow>>
  hasPlacements: boolean
}) {
  return (
    <StandingsRows
      emptyMessage={
        hasPlacements
          ? 'No favorites match this view. Close Browse ranks to change your filters.'
          : undefined
      }
      rows={rows.map(
        ({ original: { standing, playerName, registrationStatus } }) => ({
          ...standing,
          name: playerName ?? null,
          registrationStatus,
          eliminatedInRoundNumber: standing.eliminatedInRoundNumber ?? null,
        }),
      )}
    />
  )
}

function StandingsTable({
  round: { _id: roundId, standingsCount = 0 },
}: {
  round: { _id: Id<'tournamentRounds'>; standingsCount?: number }
}) {
  const chunks = Math.max(1, Math.ceil(standingsCount / STANDINGS_PER_CHUNK))
  const loaded = useQueryParts(
    api.tournaments.rounds.listRoundStandings,
    Array.from({ length: chunks }, (_, chunk) => ({ roundId, chunk })),
    roundId,
  )
  const standings = useMemo(() => loaded?.flat(), [loaded])

  const favorites = useRoundFavorites(roundId)
  const rows = useMemo(
    () =>
      favorites.only
        ? standings?.filter((row) => favorites.seats.has(row.standing.playerId))
        : standings,
    [standings, favorites.only, favorites.seats],
  )

  if (standings === undefined || rows === undefined) {
    return <TableLoadingSkeleton />
  }

  // Keep the toolbar and rank dialog mounted when a live update removes
  // every placement. The shared list transfers focus to its empty message.
  const hasPlacements = standings.length > 0

  return (
    <RoundFavoritesProvider value={favorites.seats}>
      <DataTable
        columns={standingColumns}
        getRowId={(row) => row.standing.playerId}
        data={rows}
        className="min-w-[640px]"
        noResultsLabel={
          !hasPlacements ? (
            'No players hold a placement.'
          ) : favorites.only ? (
            favorites.loading ? (
              'Loading favorites…'
            ) : (
              <NoFavorites />
            )
          ) : (
            'No players match your search.'
          )
        }
        toolbar={(table) => (
          <DataTableToolbar
            search={columnSearch(table.getColumn('player'), 'Search players')}
          >
            <FavoritesFilter
              active={favorites.only}
              onChange={(next) => {
                table.setPageIndex(0)
                favorites.setOnly(next)
              }}
            />
            {favorites.only && (
              <Dialog>
                <DialogTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={favorites.loading}
                    data-sentry-block
                    data-sentry-element="Control"
                  >
                    Browse ranks
                  </Button>
                </DialogTrigger>
                <DialogContent
                  data-sentry-block
                  data-sentry-element="Control"
                  className="max-h-[90dvh] grid-cols-1 grid-rows-[auto_minmax(0,1fr)] sm:max-w-2xl print:hidden"
                >
                  <DialogHeader>
                    <DialogTitle>My favorites by rank</DialogTitle>
                    <DialogDescription>
                      Staff standings for matching favorites across all pages.
                      Ranks are from the full field and may be unpublished.
                    </DialogDescription>
                  </DialogHeader>
                  <div className="-m-1 scroll-py-1 overflow-y-auto p-1">
                    <FavoriteRanks
                      hasPlacements={hasPlacements}
                      rows={table.getFilteredRowModel().rows}
                    />
                  </div>
                </DialogContent>
              </Dialog>
            )}
          </DataTableToolbar>
        )}
      />
    </RoundFavoritesProvider>
  )
}
