import { useMemo } from 'react'
import { useQuery } from 'convex/react'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { displayPlayerName } from '@paper-pairings/core'
import { PlayerNameButton } from './player/player-dialog'
import type { FunctionReturnType } from 'convex/server'
import type { DataTableColumnDef } from '@/components/ui/data-table'
import type {
  Doc,
  Id,
} from '@paper-pairings/backend/convex/_generated/dataModel'
import { SectionHeader } from '@/components/shared/section-header'
import { TableLoadingSkeleton } from '@/components/shared/table-loading-skeleton'
import { Badge } from '@/components/ui/badge'
import { DataTable } from '@/components/ui/data-table'
import {
  DataTableToolbar,
  columnSearch,
} from '@/components/ui/data-table-toolbar'
import { cn } from '@/lib/utils'

type MeetingSeating = FunctionReturnType<
  typeof api.tournaments.playerMeeting.listPlayerMeetingSeats
>
type MeetingTable = {
  tableNumber: number
  seats: MeetingSeating['seats']
}

const columns: Array<DataTableColumnDef<MeetingTable>> = [
  {
    accessorKey: 'tableNumber',
    header: 'Table',
    enableSorting: false,
    meta: { className: 'w-20 font-medium tabular-nums' },
  },
  {
    id: 'players',
    accessorFn: ({ seats }) =>
      seats.map((seat) => displayPlayerName(seat.playerName)).join('\n'),
    header: 'Players',
    enableSorting: false,
    filterFn: 'includesString',
    cell: ({ row }) => <SeatedPlayers seats={row.original.seats} />,
  },
]

// The alphabetical seating snapshot for a phase's player meeting. Seats are
// immutable once the meeting starts; drops made in the Registrations view
// strike through here live so the organizer can call attendance from this
// list.
export function PlayerMeetingCard({
  phaseId,
  meetingStatus,
}: {
  phaseId: Id<'tournamentPhases'>
  meetingStatus: NonNullable<Doc<'tournamentPhases'>['playerMeetingStatus']>
}) {
  const seating = useQuery(
    api.tournaments.playerMeeting.listPlayerMeetingSeats,
    { phaseId },
  )

  const tables = useMemo(() => {
    const byNumber = new Map<number, MeetingTable>()
    for (const seat of seating?.seats ?? []) {
      const { tableNumber } = seat
      const table = byNumber.get(tableNumber)
      if (table) table.seats.push(seat)
      else byNumber.set(tableNumber, { tableNumber, seats: [seat] })
    }
    return [...byNumber.values()]
  }, [seating])

  return (
    <section className="flex flex-col gap-4">
      <SectionHeader
        title={
          <span className="inline-flex items-center gap-2">
            Player meeting
            {meetingStatus === 'in_progress' ? (
              <Badge>In progress</Badge>
            ) : (
              // A "superseded" snapshot (its phase's first round was rewound)
              // still reads "Completed" here: the meeting itself did finish.
              <Badge variant="secondary">Completed</Badge>
            )}
          </span>
        }
        description="Players seated alphabetically for attendance and announcements. Drop no-shows from the Registrations view; dropped players are struck through here."
      />
      <div>
        {seating === undefined ? (
          <TableLoadingSkeleton />
        ) : (
          <DataTable
            columns={columns}
            data={tables}
            getRowId={(table) => String(table.tableNumber)}
            className="min-w-[420px]"
            // Staff read this list aloud, so turn pages as seldom as possible.
            pageSize={100}
            pagesStartAtTop
            noResultsLabel="No players match your search."
            toolbar={(table) => (
              <DataTableToolbar
                search={columnSearch(
                  table.getColumn('players'),
                  'Search players',
                )}
              />
            )}
          />
        )}
      </div>
    </section>
  )
}

function SeatedPlayers({ seats }: Pick<MeetingTable, 'seats'>) {
  return (
    <>
      {seats.map((seat) => (
        <p
          key={seat._id}
          className={cn(
            'font-medium text-foreground',
            seat.registrationStatus !== 'active' &&
              'text-muted-foreground line-through',
          )}
        >
          <PlayerNameButton
            registrationId={seat.registrationId}
            name={displayPlayerName(seat.playerName)}
            // A struck-through seat keeps its strike on the
            // name, which a button would otherwise drop.
            className={
              seat.registrationStatus !== 'active' ? 'line-through' : undefined
            }
          />
          {seat.registrationStatus !== 'active' ? (
            // Raw status, matching the Registrations view badge:
            // a pre-play organizer drop cancels the entry
            // ("Cancelled"), while in-play exits read "Dropped"
            // / "Eliminated" / "Disqualified". The server
            // always sends a defined label here — "removed" for
            // a since-deleted registration, "unknown" for a
            // malformed one — see effectiveRegistrationStatus.
            <Badge variant="outline" className="ml-2 capitalize no-underline">
              {seat.registrationStatus}
            </Badge>
          ) : null}
        </p>
      ))}
    </>
  )
}
