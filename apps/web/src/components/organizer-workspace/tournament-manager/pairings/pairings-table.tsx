import { useEffect, useMemo, useRef, useState } from 'react'
import { Hourglass, Swords, X } from 'lucide-react'

import { displayPlayerName } from '@paper-pairings/core'
import {
  FavoriteMark,
  FavoritesFilter,
  NoFavorites,
  RoundFavoritesProvider,
  useRoundFavorites,
} from '../favorites'
import { waitingOnTables } from '../progression-timeline'
import { ChangeTableDialog } from './change-table-dialog'
import { ManageMatchMenu } from './manage-match-menu'
import { MatchResultCell } from './match-result-cell'
import { TableDetails } from './table-details'
import { pairingPlayerName, toScoreSlip } from './pairing-row'
import { useRoundPairings } from './use-round-pairings'
import type { ManagedMatch } from './manage-match-menu'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { BestOf } from '@paper-pairings/shared/match-structure'
import type { PairingRow } from './pairing-row'
import type { DataTableColumnDef } from '@/components/ui/data-table'
import {
  ScoreSlipPlayers,
  ScoreSlipTable,
} from '@/components/shared/score-slip'
import { TableEmptyState } from '@/components/shared/table-empty-state'
import { TableLoadingSkeleton } from '@/components/shared/table-loading-skeleton'
import { Button } from '@/components/ui/button'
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
  isPublishedLiveRound: boolean,
  onManage: (managed: ManagedMatch | null) => void,
): Array<DataTableColumnDef<PairingRow>> {
  return [
    {
      id: 'table',
      accessorFn: (row) => row.match.tableNumber ?? Number.POSITIVE_INFINITY,
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title="Table" />
      ),
      meta: { className: 'sm:w-20' },
      cell: ({ row }) => <ScoreSlipTable row={toScoreSlip(row.original)} />,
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
      meta: { className: 'w-full whitespace-normal wrap-anywhere' },
      enableSorting: false,
      filterFn: (row, columnId, value: string) => {
        const query = value.trim().toLowerCase()
        const table = /^(?:table\s*)?#?(\d+)$/.exec(query)
        // #7 and Table 7 are precise. Bare digits also search player names.
        if (table && row.original.match.tableNumber === Number(table[1]))
          return true
        if (table && query !== table[1]) return false
        return row.getValue<string>(columnId).toLowerCase().includes(query)
      },
      cell: ({ row }) => (
        <>
          <ScoreSlipPlayers
            row={toScoreSlip(row.original)}
            beforeName={(index) => (
              <FavoriteMark seat={row.original.players[index]?.playerId} />
            )}
            renderName={pairingPlayerName(row.original)}
          />
          <TableDetails match={row.original.match} />
        </>
      ),
    },
    {
      id: 'result',
      header: () => <span className="max-sm:sr-only">Result</span>,
      meta: {
        className:
          'max-sm:col-start-2 max-sm:row-start-2 max-sm:h-auto max-sm:whitespace-normal max-sm:wrap-anywhere',
      },
      enableSorting: false,
      cell: ({ row }) => <MatchResultCell row={row.original} />,
    },
    {
      id: 'actions',
      header: 'Manage',
      enableSorting: false,
      meta: { className: 'text-right max-sm:col-start-3 max-sm:row-start-1' },
      cell: ({ row }) => (
        <ManageMatchMenu
          row={row.original}
          bestOf={bestOf}
          allowDraws={allowDraws}
          canEditPairings={canEditPairings}
          canEnterResults={canEnterResults}
          isPublishedLiveRound={isPublishedLiveRound}
          onManage={onManage}
        />
      ),
    },
  ]
}

function isOutstanding({ match, players }: PairingRow) {
  return (
    match.matchStatus !== 'completed' && !players.some((player) => player.isBye)
  )
}

export function PairingsTable({
  tournamentId,
  roundId,
  matchSlices,
  heldRevision,
  bestOf,
  allowDraws,
  canEditPairings,
  canEnterResults,
  isPublishedLiveRound,
}: {
  tournamentId: Id<'tournaments'>
  roundId: Id<'tournamentRounds'>
  matchSlices: number
  heldRevision?: number
  bestOf: BestOf
  allowDraws: boolean
  canEditPairings: boolean
  canEnterResults: boolean
  isPublishedLiveRound: boolean
}) {
  const pairings = useRoundPairings(tournamentId, roundId, matchSlices)
  // Holds the round rather than a flag, so the next round opens unfiltered.
  const [outstandingIn, setOutstandingIn] = useState<typeof roundId | null>(
    null,
  )
  const outstandingOnly = isPublishedLiveRound && outstandingIn === roundId
  const [managing, setManaging] = useState<ManagedMatch | null>(null)
  const columns = useMemo(
    () =>
      buildPairingColumns(
        bestOf,
        allowDraws,
        canEditPairings,
        canEnterResults,
        isPublishedLiveRound,
        setManaging,
      ),
    [
      bestOf,
      allowDraws,
      canEditPairings,
      canEnterResults,
      isPublishedLiveRound,
    ],
  )

  const favorites = useRoundFavorites(roundId)

  const matching = useMemo(
    () =>
      pairings?.filter(
        (row) =>
          (!favorites.only ||
            row.players.some((player) =>
              favorites.seats.has(player.playerId),
            )) &&
          (!outstandingOnly || isOutstanding(row)),
      ),
    [pairings, favorites.only, favorites.seats, outstandingOnly],
  )
  const outstanding = useMemo(
    () => pairings?.filter(isOutstanding).length ?? 0,
    [pairings],
  )
  // A match's dialogs live in its row, and results keep arriving while staff
  // use them. Hold the list as it was when they opened: dropping any settled
  // table could take the row away or move it to another page.
  const [held, setHeld] = useState<{
    matchId: Id<'tournamentMatches'>
    listed: Set<Id<'tournamentMatches'>>
  } | null>(null)
  if (managing?.matchId !== held?.matchId)
    setHeld(
      managing && {
        matchId: managing.matchId,
        listed: new Set(matching?.map((row) => row.match._id)),
      },
    )
  const rows = useMemo(
    () =>
      held
        ? pairings?.filter((row) => held.listed.has(row.match._id))
        : matching,
    [pairings, matching, held],
  )
  // Once the list catches up, the table's row can be gone or on another page,
  // along with the button focus returns to. Leave focus alone if staff have
  // already moved elsewhere, and keep their place in the list.
  const outstandingFilter = useRef<HTMLButtonElement>(null)
  const lastTrigger = useRef<HTMLButtonElement | null>(null)
  useEffect(() => {
    const closed = managing ? null : lastTrigger.current
    lastTrigger.current = managing?.trigger ?? null
    if (
      closed &&
      !closed.isConnected &&
      document.activeElement === document.body
    )
      outstandingFilter.current?.focus({ preventScroll: true })
  }, [managing])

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

  // On narrow screens the result sits below the players so the table
  // number and the Manage button both stay in reach.
  return (
    <RoundFavoritesProvider value={favorites.seats}>
      <DataTable
        columns={columns}
        data={rows ?? pairings}
        getRowId={(row) => row.match._id}
        className="sm:min-w-[640px] max-sm:[&_tr]:grid max-sm:[&_tr]:grid-cols-[5rem_minmax(0,1fr)_4.5rem] max-sm:[&_td[colspan]]:col-span-full max-sm:[&_th]:flex max-sm:[&_th]:items-center max-sm:[&_th:last-child]:justify-end max-sm:[&_td]:h-auto"
        noResultsLabel={
          favorites.only ? (
            favorites.loading ? (
              'Loading favorites…'
            ) : (
              <NoFavorites />
            )
          ) : outstanding === 0 && outstandingOnly ? (
            'Every result is in.'
          ) : (
            'No matches match your search.'
          )
        }
        toolbar={(table) => (
          <DataTableToolbar
            actions={
              heldRevision !== undefined ? (
                <ChangeTableDialog
                  key={roundId}
                  roundId={roundId}
                  revision={heldRevision}
                  pairings={pairings}
                />
              ) : isPublishedLiveRound ? (
                <span className="text-xs text-muted-foreground">
                  Released tables are locked
                </span>
              ) : null
            }
            search={columnSearch(
              table.getColumn('players'),
              'Search players or table number',
            )}
          >
            {isPublishedLiveRound ? (
              <Button
                ref={outstandingFilter}
                type="button"
                variant={outstandingOnly ? 'default' : 'outline'}
                aria-pressed={outstandingOnly}
                title={
                  outstandingOnly
                    ? 'Show every table'
                    : 'Show only tables without a result'
                }
                onClick={() => {
                  table.setPageIndex(0)
                  setOutstandingIn(outstandingOnly ? null : roundId)
                }}
              >
                <Hourglass aria-hidden data-icon="inline-start" />
                {waitingOnTables(outstanding)}
                {outstandingOnly && <X aria-hidden data-icon="inline-end" />}
              </Button>
            ) : null}
            <FavoritesFilter
              active={favorites.only}
              onChange={(next) => {
                table.setPageIndex(0)
                favorites.setOnly(next)
              }}
            />
          </DataTableToolbar>
        )}
      />
    </RoundFavoritesProvider>
  )
}
