import { formatVenue, normalizeCity } from '@paper-pairings/shared'
import * as React from 'react'
import { Link, useHydrated, useNavigate } from '@tanstack/react-router'
import {
  ArrowDownUp,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  Swords,
  Ticket,
  UserRound,
} from 'lucide-react'
import {
  entryLimit,
  onDemandHours,
  onDemandRegistration,
  onDemandStartLabel,
  registrationOpening,
  registrationStatus,
  startsWithin,
  unstartedOnDemandHours,
} from '@paper-pairings/shared/event-start'
import { tournamentFormats } from '@paper-pairings/shared/tournament-creation-utils'
import {
  TournamentLifecycleBadge,
  TournamentStatusBadge,
  formatTournamentDateShort,
  tournamentLifecycleFilterOptions,
} from './tournament-display'
import {
  eventFilters,
  searchFromColumnFilters,
} from './tournament-table-search'
import { useTournamentTableSearch } from './use-tournament-table-search'
import './tournament-table.css'
import type { ColumnFiltersState } from '@tanstack/react-table'
import type { TournamentTableSearchParams } from './tournament-table-search'
import type { Doc } from '@paper-pairings/backend/convex/_generated/dataModel'
import type {
  DataTableColumn,
  DataTableColumnDef,
  DataTableInstance,
  DataTableRow,
  DateRangeFilterValue,
} from '@/components/ui/data-table'
import type {
  DataTableFilterDef,
  DataTableFilterOption,
} from '@/components/ui/data-table-toolbar'

import type { EventPaging } from './event-paging'
import { Input } from '@/components/ui/input'
import { formatConventionDateRange } from '@/components/conventions/convention-display'
import { LoadMoreButton } from '@/components/shared/load-more-button'
import { SectionHeader } from '@/components/shared/section-header'
import { TableEmptyState } from '@/components/shared/table-empty-state'
import { TableLoadingSkeleton } from '@/components/shared/table-loading-skeleton'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DataTable,
  DataTableColumnHeader,
  oneOfFilter,
} from '@/components/ui/data-table'
import {
  DataTableToolbar,
  columnSearch,
} from '@/components/ui/data-table-toolbar'
import { cn } from '@/lib/utils'

export type TournamentTableVariant = 'public' | 'registered' | 'manage'

// The display fields shared by public, registered and organizer listings.
export type TournamentTableTournament = Pick<
  Doc<'tournaments'>,
  | '_id'
  | 'name'
  | 'publicCode'
  | 'format'
  | 'lifecycle'
  | 'registration'
  | 'registrationOpensAt'
  | 'startDate'
  | 'onDemand'
  | 'timeZone'
  | 'venue'
  | 'playerCapacity'
  | 'isTestEvent'
  | 'conventionId'
> &
  Partial<
    Pick<
      Doc<'tournaments'>,
      'inviteOnly' | 'automaticWaitlist' | 'registrationRequiresApproval'
    >
  > & { queueBusy?: boolean }

export type TournamentTableItem = {
  key: string
  organizationName?: string | null
  // Only a player's own events can have an unreviewed or suspended organizer.
  organizerReviewed?: boolean
  suspended?: boolean
  registeredCount?: number
  // The viewer's own entry, where the list knows it.
  registration?: Pick<
    Doc<'tournamentRegistrations'>,
    'entryStatus' | 'awaitingReview'
  >
  tournament: TournamentTableTournament
  // The Series the event is a session of, in lists that group by it.
  series?: { publicCode: string; name: string }
}

type PublicTournament = Omit<
  TournamentTableItem,
  'key' | 'tournament' | 'registration'
> &
  TournamentTableTournament

// A public list's items: the pages loaded so far and the on-demand events,
// which can also be on one of them.
export function publicItems(
  ...lists: Array<Array<PublicTournament>>
): Array<TournamentTableItem> {
  const byId = new Map(lists.flat().map((row) => [row._id, row]))
  return [...byId.values()].map((row) => ({
    key: row._id,
    organizationName: row.organizationName,
    registeredCount: row.registeredCount,
    series: row.series,
    tournament: row,
  }))
}

// A convention listed in the same table as tournaments. Its child events
// (tournaments whose conventionId matches) nest beneath it as a collapsible
// group; tournaments with no listed parent stay at the top level.
export type TournamentTableConvention = {
  key: string
  organizationName?: string | null
  organizerReviewed?: boolean
  suspended?: boolean
  registeredCount?: number
  convention: Pick<
    Doc<'conventions'>,
    | '_id'
    | 'name'
    | 'publicCode'
    | 'lifecycle'
    | 'startDate'
    | 'endDate'
    | 'timeZone'
    | 'venue'
    | 'playerCapacity'
    | 'isTestEvent'
  > &
    Partial<Pick<Doc<'conventions'>, 'registrationRequiresApproval'>>
  // When badges with places left are on sale. Only the main schedule asks.
  sales?: Array<{ opensAt?: number; closesAt: number }>
}

type EventFields = TournamentTableItem & {
  // On demand, and open.
  startsAnyTime?: boolean
  // What a public list offers at its clock.
  action?: PublicAction
}
type TournamentRow = { kind: 'tournament' } & EventFields
// Several sessions of one Series. The row carries the details of the one a
// player would want next, and they all twirl down beneath it.
type SeriesRow = {
  kind: 'series'
  series: NonNullable<TournamentTableItem['series']>
  sessions: Array<TournamentRow>
} & EventFields
type EventRow = TournamentRow | SeriesRow
type ConventionRow = {
  kind: 'convention'
  events: Array<EventRow>
  // What a public list offers at its clock.
  action?: PublicAction
} & TournamentTableConvention
type TournamentTableRow = EventRow | ConventionRow

export function TournamentTable({
  items,
  conventions,
  variant,
  title = sectionTitle[variant],
  search,
  onSearchChange,
  paging,
  now = 0,
  hasUnloadedItems = false,
}: {
  items: Array<TournamentTableItem> | undefined
  // A child is listed on its own until its parent is in the result set.
  conventions?: Array<TournamentTableConvention>
  variant: TournamentTableVariant
  // Heads the table's section where the page does not already name it;
  // `sectionTitle` has each variant's default.
  title?: string
  // Toolbar state kept by the caller, in practice the route's search params
  // (see tournament-table-search.ts), so filters survive reload and the
  // back button. Pass both or neither; without them the table keeps the
  // state itself.
  search?: TournamentTableSearchParams
  onSearchChange?: (next: TournamentTableSearchParams) => void
  // Until the first answer arrives the table is only a skeleton, which keeps
  // its toolbar and headers out of server-rendered pages. After that,
  // server-paged searches keep the toolbar mounted across empty and loading
  // windows, including while a debounced search has focus.
  paging?: EventPaging
  // The public list's clock: on-demand events that are open go first, a
  // series is shown by its next session, and an action waits for its opening.
  now?: number
  // Set while `items` is the loaded prefix of a paginated list with pages
  // still to come. The toolbar filters on the client, so it is withheld
  // until the list is whole rather than report "no matches" over rows not
  // yet loaded. The filters it would hold are set aside with it: a list can
  // go from whole back to partial (its open last page grew), and must not
  // stay narrowed by a chip no longer on screen.
  hasUnloadedItems?: boolean
}) {
  const navigate = useNavigate()
  const grouped = conventions !== undefined
  // The manage list opens narrowed to the events still in play; widening
  // the Status chip reaches completed and cancelled ones, which the admin
  // view fetches only then. The other variants already arrive scoped by
  // the server and start unfiltered.
  const { columnFilters: heldFilters, onColumnFiltersChange } =
    useTournamentTableSearch({ search, onSearchChange, variant })
  const columnFilters = hasUnloadedItems ? noColumnFilters : heldFilters
  const rows = React.useMemo(
    () =>
      items && variant === 'public'
        ? buildPublicRows(items, conventions ?? [], columnFilters, now)
        : items && buildRows(items, conventions ?? [], variant),
    [items, conventions, columnFilters, variant, now],
  )
  const hasParents = !!rows?.some(({ kind }) => kind !== 'tournament')
  const columns = React.useMemo(
    () => buildTournamentColumns(variant, grouped),
    [variant, grouped],
  )

  const answered =
    paging?.status !== 'LoadingFirstPage' ||
    !!items?.length ||
    !!conventions?.length
  const [everAnswered, setEverAnswered] = React.useState(answered)
  if (answered && !everAnswered) setEverAnswered(true)

  if (rows === undefined || !(answered || everAnswered)) {
    return (
      <TournamentSection title={title} description={loadingCopy[variant]}>
        <TableLoadingSkeleton rows={variant === 'registered' ? 2 : 3} />
      </TournamentSection>
    )
  }

  if (!items?.length && !conventions?.length && !paging) {
    return <TournamentTableEmpty variant={variant} title={title} />
  }

  const isManage = variant === 'manage'
  const partial = paging && paging.status !== 'Exhausted'
  function emptyMessage() {
    if (paging?.status === 'LoadingFirstPage') return 'Searching events…'
    if (partial) return 'No matches in the pages loaded so far.'
    if (
      isManage &&
      !search?.status &&
      columnFilters.every((filter) => filter.id === 'status')
    ) {
      return 'No active events. Clear Status to see completed and cancelled events.'
    }
    if (!columnFilters.length) {
      if (isManage) return 'No tournaments or conventions yet.'
      if (variant === 'registered')
        return 'You are not registered for any ongoing or upcoming events.'
      return 'No events scheduled.'
    }
    return grouped
      ? 'No events match these filters.'
      : 'No tournaments match these filters.'
  }
  return (
    <TournamentSection title={title}>
      {partial && rows.length > 0 ? (
        <p className="text-sm text-muted-foreground">
          Only loaded events are sorted. More events may appear between these
          dates.
        </p>
      ) : null}
      <DataTable
        manualPagination={!!paging}
        columns={columns}
        data={rows}
        getRowId={(row) => row.key}
        getSubRows={(row) =>
          row.kind === 'convention'
            ? row.events
            : row.kind === 'series'
              ? row.sessions
              : undefined
        }
        startsCollapsed={(row) => row.kind === 'series'}
        size="lg"
        className={cn(
          'event-table',
          !isManage && 'event-table-with-organizer',
          hasParents && 'event-table-nested',
        )}
        noResultsLabel={emptyMessage()}
        columnFilters={columnFilters}
        onColumnFiltersChange={onColumnFiltersChange}
        onRowClick={
          isManage
            ? (row) =>
                navigate(
                  row.kind === 'convention'
                    ? {
                        to: '/admin/conventions/$conventionId',
                        params: {
                          conventionId: row.convention.publicCode,
                        },
                      }
                    : {
                        to: '/admin/tournaments/$tournamentId',
                        params: {
                          tournamentId: row.tournament.publicCode,
                        },
                      },
                )
            : undefined
        }
        toolbar={(table) => {
          if (hasUnloadedItems) {
            return <EventSort table={table} manage={isManage} />
          }
          // Status only means something where more than one lifecycle can
          // appear: the public schedule only holds events that haven't
          // started. Start date waits under "More filters" since most visits
          // never narrow by it.
          const filters: Array<DataTableFilterDef> = []
          if (variant !== 'public') {
            filters.push({
              id: 'status',
              label: 'Status',
              options:
                variant === 'registered'
                  ? tournamentLifecycleFilterOptions.filter(
                      (option) =>
                        option.value === 'upcoming' ||
                        option.value === 'in_progress',
                    )
                  : tournamentLifecycleFilterOptions,
              column: table.getColumn('status'),
            })
          }
          filters.push(
            {
              id: 'format',
              label: 'Format',
              options: formatFilterOptions,
              column: table.getColumn('format'),
            },
            {
              id: 'startDate',
              kind: 'dateRange',
              label: 'Start date (your time)',
              secondary: true,
              column: table.getColumn('startDate'),
            },
          )
          return (
            <DataTableToolbar
              compactFilterCount={
                table.state.columnFilters.filter(
                  ({ id }) => id !== 'tournament',
                ).length
              }
              actions={<EventSort table={table} manage={isManage} />}
              search={columnSearch(
                table.getColumn('tournament'),
                grouped ? 'Search events' : 'Search tournaments',
              )}
              filters={filters}
            >
              <Input
                className="w-full @sm/events:w-40"
                type="search"
                maxLength={120}
                aria-label="Filter by city"
                placeholder="City (exact match)"
                {...cityInput(table.getColumn('city'))}
              />
            </DataTableToolbar>
          )
        }}
      />
      {paging ? (
        <LoadMoreButton
          status={paging.status}
          onLoadMore={paging.loadMore}
          label={
            variant === 'registered'
              ? 'Load more tournaments'
              : 'Load more events'
          }
          loadingLabel="Loading more events…"
        />
      ) : null}
    </TournamentSection>
  )
}

// One shared empty state, so the table's filter memo is not invalidated by a
// fresh literal on every render it spends without its toolbar.
const noColumnFilters: ColumnFiltersState = []

// A convention has no format. Format searches return matching tournaments.
const formatFilterOptions: Array<DataTableFilterOption> = tournamentFormats.map(
  (format) => ({
    value: format,
    label: format.charAt(0).toUpperCase() + format.slice(1),
  }),
)

// Conventions and standalone tournaments share the top level, merged in the
// order the table presents across all loaded pages and lifecycles. A player's
// own list and an organizer's show each session: one is every seat they hold,
// the other every event they run.
function buildRows(
  items: Array<TournamentTableItem>,
  conventions: Array<TournamentTableConvention>,
  variant: TournamentTableVariant,
): Array<TournamentTableRow> {
  return nestRows(
    items,
    conventions,
    (events) => events.map((item) => ({ kind: 'tournament', ...item })),
    variant === 'manage'
      ? (left, right) => compareStored(right, left)
      : compareStarts,
  )
}

// A public list shows a series once, by its next session. The filters apply to
// sessions before they are grouped, so a row never stands for one they hide.
function buildPublicRows(
  items: Array<TournamentTableItem>,
  conventions: Array<TournamentTableConvention>,
  filters: ColumnFiltersState,
  now: number,
): Array<TournamentTableRow> {
  const { datesAndName, formats } = eventFilters(
    searchFromColumnFilters(filters, 'public'),
    'public',
  )
  const q = datesAndName.q?.toLowerCase() ?? ''
  const city = normalizeCity(datesAndName.city ?? '')
  return nestRows(
    items.filter(
      ({ tournament }) =>
        tournament.name.toLowerCase().includes(q) &&
        (!formats.length || formats.includes(tournament.format)) &&
        (!city || normalizeCity(tournament.venue?.city ?? '') === city) &&
        startsWithin(tournament, datesAndName),
    ),
    conventions.map((entry) => ({
      ...entry,
      action: conventionAction(entry, now),
    })),
    (events, conventionId) => groupSessions(events, conventionId, now),
    compareStarts,
  )
}

function nestRows(
  items: Array<TournamentTableItem>,
  conventions: Array<TournamentTableConvention & Pick<ConventionRow, 'action'>>,
  toRows: (
    items: Array<TournamentTableItem>,
    conventionId?: string,
  ) => Array<EventRow>,
  order: (left: TournamentTableRow, right: TournamentTableRow) => number,
): Array<TournamentTableRow> {
  const listed = new Map<string, Array<TournamentTableItem>>(
    conventions.map(({ convention }) => [convention._id, []]),
  )
  const standalone: Array<TournamentTableItem> = []
  for (const item of items)
    (listed.get(item.tournament.conventionId ?? '') ?? standalone).push(item)
  const parents = conventions.map((entry): ConventionRow => ({
    kind: 'convention',
    events: toRows(
      listed.get(entry.convention._id) ?? [],
      entry.convention._id,
    ).sort(order),
    ...entry,
  }))
  return [...parents, ...toRows(standalone)].sort(order)
}

// One row for each series, however many of its sessions are loaded.
function groupSessions(
  items: Array<TournamentTableItem>,
  conventionId: string | undefined,
  now: number,
): Array<EventRow> {
  const rows: Array<EventRow> = []
  const bySeries = new Map<string, Array<TournamentRow>>()
  for (const item of items) {
    const row: TournamentRow = {
      kind: 'tournament',
      startsAnyTime:
        item.tournament.registration === 'open' &&
        onDemandHours(item.tournament) !== null &&
        onDemandRegistration(item.tournament, now) === 'open',
      action: tournamentAction(item, now),
      ...item,
    }
    const code = item.series?.publicCode
    const sessions = code === undefined ? undefined : bySeries.get(code)
    if (sessions) sessions.push(row)
    else if (code !== undefined) bySeries.set(code, [row])
    else rows.push(row)
  }
  for (const sessions of bySeries.values()) {
    const next = nextSession(sessions, now)
    if (sessions.length === 1 || !next.series) rows.push(next)
    else
      rows.push({
        ...next,
        kind: 'series',
        // Its sessions can be listed under more than one convention.
        key: `series:${next.series.publicCode}:${conventionId}`,
        series: next.series,
        sessions: sessions.sort(compareStarts),
      })
  }
  return rows
}

// The session a player would want: the soonest from today on that hasn't
// started, with room for anyone if any has, or else the latest to start. One
// running late still takes players.
function nextSession(sessions: Array<TournamentRow>, now: number) {
  const today = new Date(now).setHours(0, 0, 0, 0)
  const rank = ({ tournament, registeredCount = 0 }: TournamentRow) =>
    tournament.lifecycle === 'upcoming' &&
    onDemandRegistration(tournament, now) !== 'over' &&
    startsWithin(tournament, { from: today })
      ? tournament.registration === 'open' &&
        registeredCount < entryLimit(tournament) &&
        !tournament.queueBusy &&
        !tournament.inviteOnly
        ? 0
        : 1
      : tournament.lifecycle === 'cancelled'
        ? 3
        : 2
  return sessions.reduce((best, session) => {
    const [held, other] = [rank(best), rank(session)]
    if (held !== other) return other < held ? session : best
    const later = rowStartDate(session) - rowStartDate(best)
    return (held < 2 ? later <= 0 : later >= 0) ? session : best
  })
}

// An on-demand event can start from the moment it opens, so it is listed at that
// time, and once open it leads a public list.
function compareStarts(left: TournamentTableRow, right: TournamentTableRow) {
  return (
    Number(startsAnyTime(right)) - Number(startsAnyTime(left)) ||
    rowStartDate(left) - rowStartDate(right)
  )
}

function startsAnyTime(row: TournamentTableRow) {
  return row.kind !== 'convention' && !!row.startsAnyTime
}

const startsInRange: NonNullable<
  DataTableColumnDef<TournamentTableRow>['filterFn']
> = (row: DataTableRow<TournamentTableRow>, _id, range: DateRangeFilterValue) =>
  startsWithin(
    row.original.kind === 'convention'
      ? { startDate: row.original.convention.startDate }
      : row.original.tournament,
    range,
  )

// An organizer's list runs latest first, as its pages load.
function compareStored(left: TournamentTableRow, right: TournamentTableRow) {
  return storedStart(left) - storedStart(right)
}

function storedStart(row: TournamentTableRow) {
  return row.kind === 'convention'
    ? row.convention.startDate
    : row.tournament.startDate
}

function rowStartDate(row: TournamentTableRow) {
  return row.kind === 'convention'
    ? row.convention.startDate
    : (unstartedOnDemandHours(row.tournament)?.opensAt ?? storedStart(row))
}

// Each variant's default heading. The public and manage tables usually sit
// directly under a page title that already names them, so only the
// registered list (which shares a page with the public schedule) carries
// one; a page that does not name its table (the convention page, which
// lists a convention's events beneath its details) passes `title`. A
// section with no heading shows its description as a single muted line.
const sectionTitle: Partial<Record<TournamentTableVariant, string>> = {
  registered: 'My tournaments',
}

const loadingCopy: Record<TournamentTableVariant, string> = {
  public: 'Fetching public events available to players.',
  registered: 'Checking your ongoing and upcoming registrations.',
  manage: 'Fetching events for the selected organization.',
}

function TournamentSection({
  title,
  description,
  children,
}: {
  title?: string
  description?: string
  children?: React.ReactNode
}) {
  return (
    <section className="@container/events flex flex-col gap-4">
      {title || description ? (
        <SectionHeader title={title} description={description} />
      ) : null}
      {children}
    </section>
  )
}

// Unpaged lists alone use a standalone empty state.
const emptyCopy: Record<
  Exclude<TournamentTableVariant, 'registered'>,
  { title: string; description: string }
> = {
  public: {
    title: 'No upcoming tournaments',
    description:
      'Public tournaments will appear here once an organizer publishes future events.',
  },
  manage: {
    title: 'No tournaments yet',
    description:
      'Tournaments and conventions you create for this organization will appear here.',
  },
}

function TournamentTableEmpty({
  variant,
  title,
}: {
  variant: TournamentTableVariant
  title?: string
}) {
  if (variant === 'registered') {
    return (
      <TournamentSection
        title={title}
        description="You are not registered for any upcoming events yet. Pick one from the schedule below to get started."
      />
    )
  }

  const empty = (
    <TableEmptyState
      icon={variant === 'public' ? UserRound : CalendarDays}
      title={emptyCopy[variant].title}
      description={emptyCopy[variant].description}
      className={cn(
        'rounded-lg border border-border',
        variant === 'public' && 'min-h-80',
      )}
    />
  )
  // A heading names the section whatever it holds, so it stays above the
  // empty state as it did above the loading skeleton.
  return title === undefined ? (
    empty
  ) : (
    <TournamentSection title={title}>{empty}</TournamentSection>
  )
}

function buildTournamentColumns(
  variant: TournamentTableVariant,
  grouped: boolean,
): Array<DataTableColumnDef<TournamentTableRow>> {
  const showOrganizer = variant !== 'manage'

  const columns: Array<DataTableColumnDef<TournamentTableRow>> = [
    {
      id: 'tournament',
      accessorFn: (row) =>
        row.kind === 'convention'
          ? row.convention.name
          : row.kind === 'series'
            ? row.series.name
            : row.tournament.name,
      header: ({ column }) => (
        <DataTableColumnHeader
          column={column}
          title={grouped ? 'Event' : 'Tournament'}
        />
      ),
      // Greedy column absorbs name-length variance so later columns stay
      // put. `relative` anchors the tree connector lines of nested rows.
      meta: {
        className: 'relative w-full min-w-44 whitespace-normal wrap-anywhere',
      },
      cell: ({ row, table }) =>
        row.original.kind === 'convention' ? (
          <ConventionNameCell row={row} />
        ) : row.original.kind === 'series' ? (
          <SeriesNameCell row={row} table={table} item={row.original} />
        ) : (
          <TournamentNameCell row={row} table={table} item={row.original} />
        ),
    },
  ]

  if (showOrganizer) {
    columns.push({
      id: 'organizer',
      accessorFn: (row) => row.organizationName ?? '',
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title="Organizer" />
      ),
      meta: { className: 'max-w-44 whitespace-normal wrap-anywhere' },
      cell: ({ row }) => (
        <>
          <span className="event-cell-label sr-only hidden">Organizer </span>
          {[
            row.original.organizationName,
            row.original.organizerReviewed === false
              ? 'Unreviewed organizer'
              : null,
          ]
            .filter(Boolean)
            .join(' · ') || '—'}
        </>
      ),
    })
  }

  columns.push(
    {
      id: 'format',
      accessorFn: (row) =>
        row.kind === 'convention' ? 'convention' : row.tournament.format,
      filterFn: oneOfFilter,
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title="Format" />
      ),
      meta: { className: 'capitalize' },
      cell: ({ row }) => {
        const item = row.original
        return (
          <>
            <span className="event-cell-label sr-only hidden">Format </span>
            {item.kind === 'convention' ? (
              <span className="text-muted-foreground">Convention</span>
            ) : (
              item.tournament.format
            )}
          </>
        )
      },
    },
    {
      id: 'city',
      header: 'Venue',
      accessorFn: (row) =>
        (row.kind === 'convention' ? row.convention : row.tournament).venue
          ?.city ?? '',
      filterFn: (row, id, value: string) =>
        !value.trim() ||
        normalizeCity(row.getValue<string>(id)) === normalizeCity(value),
      cell: ({ row }) => {
        const item = row.original
        const event =
          item.kind === 'convention' ? item.convention : item.tournament
        return event.venue ? (
          <span className="block w-40 whitespace-normal wrap-anywhere">
            <span className="event-cell-label sr-only hidden">Venue </span>
            {formatVenue(event.venue)}
          </span>
        ) : (
          <span className="event-no-venue text-muted-foreground">—</span>
        )
      },
    },
    {
      id: 'startDate',
      accessorFn: rowStartDate,
      filterFn: startsInRange,
      sortFn: (left, right) =>
        (variant === 'manage' ? compareStored : compareStarts)(
          left.original,
          right.original,
        ),
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title="Start date" />
      ),
      cell: ({ row }) => {
        const item = row.original
        return item.kind === 'convention' ? (
          <ConventionStartCell convention={item.convention} />
        ) : (
          <TournamentStartCell tournament={item.tournament} />
        )
      },
    },
    {
      id: 'players',
      accessorFn: (row) => row.registeredCount ?? 0,
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title="Players" />
      ),
      cell: ({ row }) => {
        const item = row.original
        const { playerCapacity } =
          item.kind === 'convention' ? item.convention : item.tournament
        return (
          <span className="inline-flex items-center gap-1 tabular-nums">
            {/* A convention's count is badges sold, not seated players. */}
            {item.kind === 'convention' ? (
              <Ticket
                className="size-3 text-muted-foreground"
                aria-label="Badges"
              />
            ) : null}
            {item.registeredCount ?? 0}
            <span className="text-muted-foreground">/ {playerCapacity}</span>
            <span className="event-capacity-label hidden">
              {item.kind === 'convention' ? 'badges' : 'players'}
            </span>
          </span>
        )
      },
    },
  )

  // The main schedule holds only events that haven't started, so the action
  // says all a status would.
  if (variant !== 'public' || !grouped) {
    columns.push({
      id: 'status',
      accessorFn: (row) =>
        row.kind !== 'convention'
          ? row.tournament.lifecycle
          : // The filter's "Upcoming" covers a convention's live run.
            row.convention.lifecycle === 'registration'
            ? 'upcoming'
            : row.convention.lifecycle,
      filterFn: oneOfFilter,
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title="Status" />
      ),
      cell: ({ row }) => {
        const item = row.original
        if (item.kind === 'convention')
          return (
            <TournamentLifecycleBadge
              lifecycle={item.convention.lifecycle}
              suspended={item.suspended}
            />
          )
        const { tournament, suspended } = item
        // A player's list names a scheduled opening. Staff see it in the event.
        return variant === 'public' &&
          !suspended &&
          tournament.registration === 'closed' &&
          tournament.registrationOpensAt !== undefined ? (
          <Badge variant="outline">
            {opensLabel(tournament, tournament.registrationOpensAt)}
          </Badge>
        ) : (
          <TournamentStatusBadge
            tournament={tournament}
            suspended={suspended}
          />
        )
      },
    })
  }

  columns.push({
    id: 'actions',
    // The manage row is itself the link, so its trailing cell is only a
    // chevron (still a real link, for keyboards and screen readers); the
    // other variants offer a verb because their rows do not navigate.
    header: () =>
      variant === 'manage' ? <span className="sr-only">Open</span> : 'Action',
    enableSorting: false,
    meta: { className: 'text-right' },
    cell: ({ row }) =>
      row.original.kind === 'convention' ? (
        <ConventionTableAction row={row.original} variant={variant} />
      ) : row.original.kind === 'series' ? (
        <Button asChild type="button" variant="outline">
          <Link
            to="/series/$code"
            params={{ code: row.original.series.publicCode }}
          >
            View sessions
          </Link>
        </Button>
      ) : (
        <TournamentTableAction
          row={row.original}
          variant={variant}
          // A convention's page doesn't load the viewer's entries, so it
          // can't tell who has already joined.
          action={(grouped && row.original.action) || viewDetails}
        />
      ),
  })

  return columns
}

// What a public row's link offers. Each leads to the event's page, which
// takes the registration and has the last word on it.
type PublicAction = { label: string; joins?: boolean }

const viewDetails: PublicAction = { label: 'View details' }

function joinAction(event: {
  registrationRequiresApproval?: boolean
  onDemand?: object
}): PublicAction {
  return {
    label: event.registrationRequiresApproval
      ? 'Request to register'
      : event.onDemand
        ? 'Join the line'
        : 'Register',
    joins: true,
  }
}

function opensLabel(
  { timeZone }: Pick<TournamentTableTournament, 'timeZone'>,
  opensAt: number,
) {
  return `Registration opens ${formatTournamentDateShort(opensAt, timeZone)}`
}

function tournamentAction(
  { tournament, registeredCount = 0 }: TournamentTableItem,
  now: number,
): PublicAction {
  if (tournament.lifecycle !== 'upcoming' || tournament.inviteOnly)
    return viewDetails
  const opensAt = registrationOpening(tournament, now)
  if (opensAt !== null) return { label: opensLabel(tournament, opensAt) }
  if (registrationStatus(tournament, now) === 'closed')
    return { label: 'Registration closed' }
  const full = registeredCount >= entryLimit(tournament)
  if (full && !tournament.automaticWaitlist) return { label: 'Full' }
  // An organizer places each applicant, even once the event is full.
  return !tournament.registrationRequiresApproval &&
    (full || tournament.queueBusy)
    ? { label: 'Join waitlist' }
    : joinAction(tournament)
}

function conventionAction(
  { convention, registeredCount = 0, sales }: TournamentTableConvention,
  now: number,
): PublicAction {
  if (!sales) return viewDetails
  // A badge type leaves the list with its last place. With none held, there
  // were no types to sell.
  if (
    registeredCount >= convention.playerCapacity ||
    (!sales.length && registeredCount > 0)
  )
    return { label: 'Sold out' }
  if (
    sales.some(
      ({ opensAt = -Infinity, closesAt }) => opensAt <= now && now <= closesAt,
    )
  )
    return joinAction(convention)
  const next = Math.min(
    ...sales.flatMap(({ opensAt }) =>
      opensAt !== undefined && opensAt > now ? [opensAt] : [],
    ),
  )
  return Number.isFinite(next)
    ? {
        label: `Badges on sale ${formatTournamentDateShort(next, convention.timeZone)}`,
      }
    : viewDetails
}

function PublicActionButton({
  action,
  event,
  children,
}: {
  action: PublicAction
  event: string
  children: React.ReactElement
}) {
  return (
    <Button
      asChild
      type="button"
      variant={action.joins ? 'default' : 'outline'}
      // One that names a date wraps rather than widen the column.
      className="h-auto min-h-8 w-max max-w-52 py-1.5 text-center whitespace-normal"
      aria-label={`${action.label}: ${event}`}
    >
      {React.cloneElement(children, undefined, action.label)}
    </Button>
  )
}

// Both the paged query and the client filter use the viewer's day boundaries.
// Show the date that matches the filter alongside a remote venue's time.
function TournamentStartCell({
  tournament,
}: {
  tournament: TournamentTableTournament
}) {
  const { startDate, timeZone } = tournament
  const venue =
    onDemandStartLabel(tournament, 'short') ??
    formatTournamentDateShort(startDate, timeZone)
  const local =
    onDemandStartLabel({ ...tournament, timeZone: undefined }, 'short') ??
    formatTournamentDateShort(startDate)
  // The server can't know the viewer's zone, so the first render leaves it out.
  const hydrated = useHydrated()
  // Hours that cross midnight name two days, so they wrap.
  return (
    <div className={cn(tournament.onDemand && 'max-w-64 whitespace-normal')}>
      {venue === local || !hydrated ? (
        venue
      ) : (
        <>
          <span>Venue · {venue}</span>
          <span className="block text-xs text-muted-foreground">
            Your time · {local}
          </span>
        </>
      )}
    </div>
  )
}

function ConventionNameCell({
  row,
}: {
  row: DataTableRow<TournamentTableRow>
}) {
  const { convention, events } = row.original as ConventionRow
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <ExpandButton row={row} label={`${convention.name} events`} />
      <p className="font-medium text-foreground">{convention.name}</p>
      <LoadedCount row={row} total={events.length} noun="event" />
      {convention.isTestEvent ? <Badge variant="outline">Test</Badge> : null}
    </div>
  )
}

function SeriesNameCell({
  row,
  table,
  item,
}: {
  row: DataTableRow<TournamentTableRow>
  table: Pick<DataTableInstance<TournamentTableRow>, 'getRowModel'>
  item: SeriesRow
}) {
  const { series, sessions, tournament } = item
  return (
    <>
      <TreeConnector row={row} table={table} />
      <div
        className="flex min-w-0 flex-wrap items-center gap-2"
        style={{ paddingLeft: row.depth * NEST_WIDTH }}
      >
        <ExpandButton row={row} label={`${series.name} sessions`} />
        <p className="font-medium text-foreground">{series.name}</p>
        <LoadedCount row={row} total={sessions.length} noun="session" />
        {tournament.isTestEvent ? <Badge variant="outline">Test</Badge> : null}
      </div>
    </>
  )
}

function ExpandButton({
  row,
  label,
}: {
  row: DataTableRow<TournamentTableRow>
  label: string
}) {
  const expanded = row.getIsExpanded()
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      className="-ml-1.5 text-muted-foreground"
      aria-expanded={expanded}
      aria-label={`${expanded ? 'Collapse' : 'Expand'} ${label}`}
      disabled={row.subRows.length === 0}
      onClick={(event) => {
        event.stopPropagation()
        row.toggleExpanded()
      }}
    >
      {expanded ? <ChevronDown /> : <ChevronRight />}
    </Button>
  )
}

// The table filters from leaf rows, so a parent can stay listed with some or
// none of its children matching. `row.subRows` is the filtered set: the count
// and the chevron describe what expanding will actually show, with the total
// alongside once a filter has hidden any. A public list filters before it
// groups, so its total is already of the matching ones.
function LoadedCount({
  row,
  total,
  noun,
}: {
  row: DataTableRow<TournamentTableRow>
  total: number
  noun: string
}) {
  const visible = row.subRows.length
  return (
    <span className="text-muted-foreground">
      {visible === total ? '' : `${visible} of `}
      {total} {total === 1 ? noun : `${noun}s`} loaded
    </span>
  )
}

function TournamentNameCell({
  row,
  table,
  item,
}: {
  row: DataTableRow<TournamentTableRow>
  table: Pick<DataTableInstance<TournamentTableRow>, 'getRowModel'>
  item: TournamentRow
}) {
  const { registration, tournament } = item
  return (
    <>
      <TreeConnector row={row} table={table} />
      <div
        className={cn(
          'flex min-w-0 flex-wrap items-center gap-2',
          // Top-level events beside a parent skip its chevron slot so names
          // line up. Nested events sit past the connector. The table's class
          // says when, so a first group never remounts the columns.
          row.depth === 0 && 'in-[.event-table-nested]:pl-6',
        )}
        style={row.depth ? { paddingLeft: row.depth * NEST_WIDTH } : undefined}
      >
        <p className="font-medium text-foreground">{tournament.name}</p>
        {tournament.isTestEvent ? <Badge variant="outline">Test</Badge> : null}
        {/* An entry awaiting review or payment is flagged so the listing
            never reads as a held seat. */}
        {registration?.entryStatus === 'pending' ? (
          <Badge variant="outline">
            {registration.awaitingReview
              ? 'Pending approval'
              : 'Payment needed'}
          </Badge>
        ) : registration?.entryStatus === 'waitlisted' ? (
          <Badge variant="outline">Waitlisted</Badge>
        ) : null}
      </div>
    </>
  )
}

// Whether no sibling follows this row on the rendered page, so the vertical
// tree line can stop at the row's midpoint instead of running off the
// bottom. Reads the paginated, sorted, filtered rows so it tracks what is
// actually on screen. The scan runs once per row model (its array identity
// changes whenever filtering, sorting, or paging does) rather than once per
// cell, so a page of nested rows stays linear to render.
const lastVisibleChildIds = new WeakMap<
  ReadonlyArray<DataTableRow<TournamentTableRow>>,
  Set<string>
>()

function isLastVisibleChild(
  row: DataTableRow<TournamentTableRow>,
  table: Pick<DataTableInstance<TournamentTableRow>, 'getRowModel'>,
) {
  const rows = table.getRowModel().rows
  const cached = lastVisibleChildIds.get(rows)
  if (cached !== undefined) {
    return cached.has(row.id)
  }
  const ids = new Set<string>()
  // From the bottom up, the depths at which a later sibling was seen. A
  // shallower row ends the group of everything deeper.
  let followed: Array<boolean> = []
  for (const candidate of [...rows].reverse()) {
    if (!followed[candidate.depth]) ids.add(candidate.id)
    followed = followed.slice(0, candidate.depth)
    followed[candidate.depth] = true
  }
  lastVisibleChildIds.set(rows, ids)
  return ids.has(row.id)
}

// How far each level of nesting moves a name, in pixels: past the connector.
const NEST_WIDTH = 40

// The ├─ / └─ lines that tie a nested row to its parent, with a rule for each
// outer level that carries on below. Positioned against the cell (which is
// `relative`) so a vertical rule spans the full row height, including the row
// border, and chains into the next sibling. A rule sits under the centre of
// the parent's chevron: the cell's padding (read from the table's size
// variable so both table sizes line up), less the chevron button's 6px
// negative margin, plus half the 24px button. Painted with the opaque gray
// step rather than the alpha border token: the segments and the row border
// overlap by a pixel, and alpha paint would stack darker where they meet.
function TreeConnector({
  row,
  table,
}: {
  row: DataTableRow<TournamentTableRow>
  table: Pick<DataTableInstance<TournamentTableRow>, 'getRowModel'>
}) {
  if (row.depth === 0) return null
  const left = (depth: number) =>
    `calc(var(--table-cell-padding) + ${6 + (depth - 1) * NEST_WIDTH}px)`
  const outer = row
    .getParentRows()
    .filter((parent) => parent.depth > 0 && !isLastVisibleChild(parent, table))
  return (
    <span aria-hidden="true" className="pointer-events-none">
      {outer.map(({ id, depth }) => (
        <span
          key={id}
          className="absolute inset-y-[-1px] w-px bg-gray-6"
          style={{ left: left(depth) }}
        />
      ))}
      <span
        className="absolute top-[-1px] h-[calc(50%+1px)] w-px bg-gray-6"
        style={{ left: left(row.depth) }}
      />
      {isLastVisibleChild(row, table) ? null : (
        <span
          className="absolute top-1/2 bottom-[-1px] w-px bg-gray-6"
          style={{ left: left(row.depth) }}
        />
      )}
      <span
        className="absolute top-1/2 h-px w-4 bg-gray-6"
        style={{ left: left(row.depth) }}
      />
    </span>
  )
}

// A quiet chevron at the end of a clickable row. Rendered as the row's link
// so tabbing reaches it; the click stops there so the row handler does not
// navigate a second time.
function RowChevronLink({
  label,
  children,
}: {
  label: string
  children: React.ReactElement
}) {
  return (
    <Button
      asChild
      type="button"
      variant="ghost"
      size="icon-sm"
      aria-label={label}
      className="text-muted-foreground"
      onClick={(event: React.MouseEvent) => event.stopPropagation()}
    >
      {React.cloneElement(children, undefined, <ChevronRight />)}
    </Button>
  )
}

function ConventionTableAction({
  row,
  variant,
}: {
  row: ConventionRow
  variant: TournamentTableVariant
}) {
  const { name, publicCode } = row.convention
  if (variant === 'manage') {
    return (
      <RowChevronLink label="Manage convention">
        <Link
          to="/admin/conventions/$conventionId"
          params={{ conventionId: publicCode }}
        />
      </RowChevronLink>
    )
  }

  return (
    <PublicActionButton action={row.action ?? viewDetails} event={name}>
      <Link
        to="/conventions/$conventionId"
        params={{ conventionId: publicCode }}
      />
    </PublicActionButton>
  )
}

function TournamentTableAction({
  row,
  variant,
  action,
}: {
  row: TournamentRow
  variant: TournamentTableVariant
  action: PublicAction
}) {
  const { registration, tournament } = row
  const { publicCode } = tournament
  if (variant === 'manage') {
    return (
      <RowChevronLink label="Manage tournament">
        <Link
          to="/admin/tournaments/$tournamentId"
          params={{ tournamentId: publicCode }}
        />
      </RowChevronLink>
    )
  }

  if (variant === 'registered' || registration) {
    // The player view admits confirmed entries only, to events with play.
    if (
      registration?.entryStatus === 'confirmed' &&
      tournament.format !== 'registration only'
    ) {
      return (
        <Button
          asChild
          type="button"
          variant="brand"
          aria-label={`Open my player view: ${tournament.name}`}
        >
          <Link
            to="/tournaments/$tournamentId/play"
            params={{ tournamentId: publicCode }}
          >
            <Swords data-icon="inline-start" />
            Open my player view
          </Link>
        </Button>
      )
    }

    return (
      <Button
        asChild
        type="button"
        variant="outline"
        aria-label={`View event: ${tournament.name}`}
      >
        <Link
          to="/tournaments/$tournamentId"
          params={{ tournamentId: publicCode }}
        >
          <Ticket data-icon="inline-start" />
          View event
        </Link>
      </Button>
    )
  }

  return (
    <PublicActionButton action={action} event={tournament.name}>
      <Link
        to="/tournaments/$tournamentId"
        params={{ tournamentId: publicCode }}
      />
    </PublicActionButton>
  )
}

function cityInput(column: DataTableColumn<TournamentTableRow> | undefined) {
  return {
    value: String(column?.getFilterValue() ?? ''),
    onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
      column?.setFilterValue(event.target.value || undefined),
  }
}

function ConventionStartCell({
  convention,
}: {
  convention: TournamentTableConvention['convention']
}) {
  const { startDate, endDate, timeZone } = convention
  const local = formatTournamentDateShort(startDate)
  const hydrated = useHydrated()
  return (
    <div className="max-w-72 whitespace-normal">
      {formatConventionDateRange(startDate, endDate, timeZone)}
      {hydrated && local !== formatTournamentDateShort(startDate, timeZone) && (
        <span className="block text-xs text-muted-foreground">
          Your time · {local}
        </span>
      )}
    </div>
  )
}

// Narrow layouts replace the header row with one sort control. Both read
// the same TanStack state so resizing preserves the chosen order.
const sortLabels: Record<string, string> = {
  tournament: 'Event',
  organizer: 'Organizer',
  format: 'Format',
  startDate: 'Start date',
  players: 'Players',
  status: 'Status',
}
function EventSort({
  table,
  manage,
}: {
  table: DataTableInstance<TournamentTableRow>
  manage: boolean
}) {
  const current = table.state.sorting.at(0)
  return (
    <label
      className={cn(
        'relative flex h-8 w-fit items-center gap-1.5 overflow-hidden rounded-md border px-2 text-sm font-medium focus-within:focus-ring',
        manage ? '@[58rem]/events:hidden' : '@[72rem]/events:hidden',
      )}
    >
      <ArrowDownUp className="size-4" aria-hidden />
      {current ? (
        <span className="max-w-20 truncate">
          {sortLabels[current.id]} {current.desc ? '↓' : '↑'}
        </span>
      ) : (
        <span className="@max-[23rem]/events:sr-only">Sort</span>
      )}
      <select
        aria-label="Sort events"
        className="absolute inset-0 size-full min-w-0 cursor-pointer appearance-none opacity-0"
        value={current ? current.id + (current.desc ? '-desc' : '-asc') : ''}
        onChange={(event) => {
          const [id, direction] = event.target.value.split('-')
          table.setSorting(id ? [{ id, desc: direction === 'desc' }] : [])
        }}
      >
        <option value="">Default order</option>
        {table
          .getAllLeafColumns()
          .filter((column) => column.getCanSort() && sortLabels[column.id])
          .map(({ id }) => (
            <optgroup key={id} label={sortLabels[id]}>
              <option value={id + '-asc'}>{sortLabels[id]} ↑</option>
              <option value={id + '-desc'}>{sortLabels[id]} ↓</option>
            </optgroup>
          ))}
      </select>
    </label>
  )
}
