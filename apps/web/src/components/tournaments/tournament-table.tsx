import { formatVenue, normalizeCity } from '@paper-pairings/shared'
import * as React from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import {
  ArrowDownUp,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  Swords,
  Ticket,
  UserRound,
} from 'lucide-react'
import { onDemandStartLabel } from '@paper-pairings/shared/event-start'
import { tournamentFormats } from '@paper-pairings/shared/tournament-creation-utils'
import {
  TournamentLifecycleBadge,
  formatTournamentDateShort,
  tournamentLifecycleFilterOptions,
} from './tournament-display'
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
  dateRangeFilter,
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
  | 'draftStarted'
  | 'startDate'
  | 'onDemand'
  | 'timeZone'
  | 'venue'
  | 'playerCapacity'
  | 'isTestEvent'
  | 'conventionId'
>

export type TournamentTableItem = {
  key: string
  organizationName?: string | null
  // Only a player's own events can have an unreviewed or suspended organizer.
  organizerReviewed?: boolean
  suspended?: boolean
  registeredCount?: number
  registration?: Pick<Doc<'tournamentRegistrations'>, 'entryStatus'>
  tournament: TournamentTableTournament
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
  >
}

type TournamentRow = { kind: 'tournament' } & TournamentTableItem
type ConventionRow = {
  kind: 'convention'
  events: Array<TournamentRow>
} & TournamentTableConvention
type TournamentTableRow = TournamentRow | ConventionRow

export function TournamentTable({
  items,
  conventions,
  variant,
  title = sectionTitle[variant],
  search,
  onSearchChange,
  paging,
  publicView,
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
  // Server-paged searches keep the toolbar mounted across empty and
  // loading windows, including while a debounced search has focus.
  paging?: EventPaging
  publicView?: 'upcoming' | 'open'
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
  const hasParents = !!conventions?.length
  const columns = React.useMemo(
    () => buildTournamentColumns(variant, grouped, hasParents, publicView),
    [variant, grouped, hasParents, publicView],
  )
  const rows = React.useMemo(
    () => (items ? buildRows(items, conventions ?? [], variant) : undefined),
    [items, conventions, variant],
  )
  // The manage list opens narrowed to the events still in play; widening
  // the Status chip reaches completed and cancelled ones, which the admin
  // view fetches only then. The other variants already arrive scoped by
  // the server and start unfiltered. The same codec that reads the URL
  // supplies the uncontrolled table's starting point.
  const { controlled, columnFilters, onColumnFiltersChange } =
    useTournamentTableSearch({ search, onSearchChange, variant })

  if (rows === undefined) {
    return (
      <TournamentSection title={title} description={loadingCopy[variant]}>
        <TableLoadingSkeleton rows={variant === 'registered' ? 2 : 3} />
      </TournamentSection>
    )
  }

  if (rows.length === 0 && !paging) {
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
      return publicView === 'open'
        ? 'No events are open for registration right now.'
        : 'No upcoming events.'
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
          row.kind === 'convention' ? row.events : undefined
        }
        size="lg"
        className={cn('event-table', !isManage && 'event-table-with-organizer')}
        noResultsLabel={emptyMessage()}
        initialColumnFilters={columnFilters}
        columnFilters={
          hasUnloadedItems
            ? noColumnFilters
            : controlled
              ? columnFilters
              : undefined
        }
        onColumnFiltersChange={controlled ? onColumnFiltersChange : undefined}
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
          // appear: the public schedule is registration-only by the time it
          // reaches the client. Start date waits under "More filters" since
          // most visits never narrow by it.
          const filters: Array<DataTableFilterDef> = []
          if (variant !== 'public') {
            filters.push({
              id: 'status',
              label: 'Status',
              options:
                variant === 'registered'
                  ? tournamentLifecycleFilterOptions.filter(
                      (option) =>
                        option.value === 'registration' ||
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
// order the table presents across all loaded pages and lifecycles.
function buildRows(
  items: Array<TournamentTableItem>,
  conventions: Array<TournamentTableConvention>,
  variant: TournamentTableVariant,
): Array<TournamentTableRow> {
  const parents = new Map<string, ConventionRow>(
    conventions.map((entry) => [
      entry.convention._id,
      { kind: 'convention', events: [], ...entry },
    ]),
  )
  const standalone: Array<TournamentRow> = []
  for (const item of items) {
    const row: TournamentRow = { kind: 'tournament', ...item }
    const parent = item.tournament.conventionId
      ? parents.get(item.tournament.conventionId)
      : undefined
    if (parent) {
      parent.events.push(row)
    } else {
      standalone.push(row)
    }
  }
  const direction = variant === 'manage' ? -1 : 1
  for (const parent of parents.values()) {
    parent.events.sort(
      (left, right) => direction * (rowStartDate(left) - rowStartDate(right)),
    )
  }
  return [...parents.values(), ...standalone].sort(
    (left, right) => direction * (rowStartDate(left) - rowStartDate(right)),
  )
}

function rowStartDate(row: TournamentTableRow) {
  return row.kind === 'convention'
    ? row.convention.startDate
    : row.tournament.startDate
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
  hasParents: boolean,
  publicView?: 'upcoming' | 'open',
): Array<DataTableColumnDef<TournamentTableRow>> {
  const showOrganizer = variant !== 'manage'

  const columns: Array<DataTableColumnDef<TournamentTableRow>> = [
    {
      id: 'tournament',
      accessorFn: (row) =>
        row.kind === 'convention' ? row.convention.name : row.tournament.name,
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
        ) : (
          <TournamentNameCell
            row={row}
            table={table}
            item={row.original}
            grouped={hasParents}
          />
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
      cell: ({ row }) => (
        <>
          <span className="event-cell-label sr-only hidden">Format </span>
          {row.original.kind === 'convention' ? (
            <span className="text-muted-foreground">Convention</span>
          ) : (
            row.original.tournament.format
          )}
        </>
      ),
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
        const event =
          row.original.kind === 'convention'
            ? row.original.convention
            : row.original.tournament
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
      filterFn: dateRangeFilter,
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title="Start date" />
      ),
      cell: ({ row }) =>
        row.original.kind === 'convention' ? (
          <ConventionStartCell convention={row.original.convention} />
        ) : (
          <TournamentStartCell tournament={row.original.tournament} />
        ),
    },
    {
      id: 'players',
      accessorFn: (row) => row.registeredCount ?? 0,
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title="Players" />
      ),
      cell: ({ row }) => {
        const capacity =
          row.original.kind === 'convention'
            ? row.original.convention.playerCapacity
            : row.original.tournament.playerCapacity
        return (
          <span className="inline-flex items-center gap-1 tabular-nums">
            {/* A convention's count is badges sold, not seated players. */}
            {row.original.kind === 'convention' ? (
              <Ticket
                className="size-3 text-muted-foreground"
                aria-label="Badges"
              />
            ) : null}
            {row.original.registeredCount ?? 0}
            <span className="text-muted-foreground">/ {capacity}</span>
            <span className="event-capacity-label hidden">
              {row.original.kind === 'convention' ? 'badges' : 'players'}
            </span>
          </span>
        )
      },
    },
    {
      id: 'status',
      accessorFn: (row) =>
        row.kind === 'convention'
          ? row.convention.lifecycle
          : row.tournament.lifecycle,
      filterFn: oneOfFilter,
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title="Status" />
      ),
      cell: ({ row }) =>
        publicView ? (
          <Badge variant="outline">
            {publicView === 'upcoming'
              ? 'Upcoming'
              : row.original.kind === 'convention'
                ? 'Badges on sale'
                : 'Open for registration'}
          </Badge>
        ) : (
          <TournamentLifecycleBadge
            lifecycle={
              row.original.kind === 'convention'
                ? row.original.convention.lifecycle
                : row.original.tournament.lifecycle
            }
            draftStarted={
              row.original.kind !== 'convention' &&
              row.original.tournament.draftStarted
            }
            suspended={row.original.suspended}
          />
        ),
    },
    {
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
          <ConventionTableAction
            publicCode={row.original.convention.publicCode}
            variant={variant}
          />
        ) : (
          <TournamentTableAction
            publicCode={row.original.tournament.publicCode}
            tournament={row.original.tournament}
            entryStatus={row.original.registration?.entryStatus}
            variant={variant}
          />
        ),
    },
  )

  return columns
}

// Both the paged query and the client filter use the viewer's day boundaries.
// Show the date that matches the filter alongside a remote venue's time.
function TournamentStartCell({
  tournament,
}: {
  tournament: TournamentTableTournament
}) {
  const { startDate, timeZone } = tournament
  const onDemand = onDemandStartLabel(tournament, 'short')
  if (onDemand) return onDemand
  const venue = formatTournamentDateShort(startDate, timeZone)
  const local = formatTournamentDateShort(startDate)
  if (venue === local) return venue
  return (
    <>
      <span>Venue · {venue}</span>
      <span className="block text-xs text-muted-foreground">
        Your time · {local}
      </span>
    </>
  )
}

function ConventionNameCell({
  row,
}: {
  row: DataTableRow<TournamentTableRow>
}) {
  const { convention, events } = row.original as ConventionRow
  const expanded = row.getIsExpanded()
  // The table filters from leaf rows, so a convention can stay listed with
  // some or none of its events matching. `row.subRows` is the filtered set:
  // the count and the chevron describe what expanding will actually show,
  // with the total alongside once a filter has hidden any.
  const visible = row.subRows.length
  const total = events.length
  const count =
    visible === total
      ? total === 1
        ? '1 event'
        : `${total} events`
      : `${visible} of ${total} events`
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className="-ml-1.5 text-muted-foreground"
        aria-expanded={expanded}
        aria-label={
          expanded
            ? `Collapse ${convention.name} events`
            : `Expand ${convention.name} events`
        }
        disabled={visible === 0}
        onClick={(event) => {
          event.stopPropagation()
          row.toggleExpanded()
        }}
      >
        {expanded ? <ChevronDown /> : <ChevronRight />}
      </Button>
      <p className="font-medium text-foreground">{convention.name}</p>
      <span className="text-muted-foreground">{count} loaded</span>
      {convention.isTestEvent ? <Badge variant="outline">Test</Badge> : null}
    </div>
  )
}

function TournamentNameCell({
  row,
  table,
  item,
  grouped,
}: {
  row: DataTableRow<TournamentTableRow>
  table: Pick<DataTableInstance<TournamentTableRow>, 'getRowModel'>
  item: TournamentRow
  grouped: boolean
}) {
  const { registration, tournament } = item
  const nested = row.depth > 0
  return (
    <>
      {nested ? <TreeConnector last={isLastVisibleChild(row, table)} /> : null}
      <div
        className={cn(
          'flex min-w-0 flex-wrap items-center gap-2',
          // Nested events sit past the connector; top-level events in a
          // grouped table skip the chevron slot so names line up.
          nested ? 'pl-10' : grouped && 'pl-6',
        )}
      >
        <p className="font-medium text-foreground">{tournament.name}</p>
        {tournament.isTestEvent ? <Badge variant="outline">Test</Badge> : null}
        {/* Only the registered variant carries a registration; an entry
            still under organizer review is flagged so the listing never
            reads as a held seat. */}
        {registration?.entryStatus === 'pending' ? (
          <Badge variant="outline">Pending approval</Badge>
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
  rows.forEach((candidate, index) => {
    const next = rows.at(index + 1)
    if (
      candidate.depth > 0 &&
      (next === undefined || next.depth < candidate.depth)
    ) {
      ids.add(candidate.id)
    }
  })
  lastVisibleChildIds.set(rows, ids)
  return ids.has(row.id)
}

// The ├─ / └─ lines that tie a nested event to its convention. Positioned
// against the cell (which is `relative`) so the vertical rule spans the full
// row height, including the row border, and chains into the next sibling.
// The rule sits under the centre of the convention's chevron: the cell's
// padding (read from the table's size variable so both table sizes line up),
// less the chevron button's 6px negative margin, plus half the 24px button.
// Painted with the opaque gray step rather than the alpha border token: the
// segments and the row border overlap by a pixel, and alpha paint would stack
// darker where they meet.
function TreeConnector({ last }: { last: boolean }) {
  return (
    <span aria-hidden="true" className="pointer-events-none">
      <span className="absolute top-[-1px] left-[calc(var(--table-cell-padding)+6px)] h-[calc(50%+1px)] w-px bg-gray-6" />
      {last ? null : (
        <span className="absolute top-1/2 bottom-[-1px] left-[calc(var(--table-cell-padding)+6px)] w-px bg-gray-6" />
      )}
      <span className="absolute top-1/2 left-[calc(var(--table-cell-padding)+6px)] h-px w-4 bg-gray-6" />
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
  publicCode,
  variant,
}: {
  publicCode: string
  variant: TournamentTableVariant
}) {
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
    <Button asChild type="button" variant="outline">
      <Link
        to="/conventions/$conventionId"
        params={{ conventionId: publicCode }}
      >
        View details
      </Link>
    </Button>
  )
}

function TournamentTableAction({
  publicCode,
  tournament,
  entryStatus,
  variant,
}: {
  publicCode: string
  tournament: TournamentTableTournament
  entryStatus?: Doc<'tournamentRegistrations'>['entryStatus']
  variant: TournamentTableVariant
}) {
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

  if (variant === 'registered') {
    // The player view admits confirmed entries only.
    if (
      entryStatus === 'confirmed' &&
      (tournament.lifecycle === 'in_progress' ||
        (tournament.lifecycle === 'registration' && tournament.draftStarted))
    ) {
      return (
        <Button asChild type="button" variant="brand">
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
      <Button asChild type="button" variant="outline">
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
    <Button asChild type="button" variant="outline">
      <Link
        to="/tournaments/$tournamentId"
        params={{ tournamentId: publicCode }}
      >
        View details
      </Link>
    </Button>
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
  return (
    <div className="max-w-72 whitespace-normal">
      {formatConventionDateRange(startDate, endDate, timeZone)}
      {local !== formatTournamentDateShort(startDate, timeZone) && (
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
