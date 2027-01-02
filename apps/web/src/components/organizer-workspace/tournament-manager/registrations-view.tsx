import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useMutation, usePaginatedQuery, useQuery } from 'convex/react'
import {
  ClipboardList,
  FlaskConical,
  MoreHorizontal,
  Settings2,
  Table2,
} from 'lucide-react'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { displayPlayerName } from '@paper-pairings/core'
import { entryLimit } from '@paper-pairings/shared/event-start'
import { effectiveRegistrationStatus } from '@paper-pairings/shared/registration-status'
import { toast } from 'sonner'
import { FavoriteButton, FavoritesFilter, NoFavorites } from './favorites'
import { LinePanel } from './line-panel'
import { RegistrationControls } from './registration-controls'
import { RegistrationStatusBar } from './registration-status-bar'
import { ConductDialog, ConductItems } from './conduct/conduct-dialog'
import { FixedTableDialog } from './fixed-table-dialog'
import { EntrantImportDialog } from './entrant-import-dialog'
import { LateEntryDialog } from './late-entry-dialog'
import { AttendanceControl, AttendanceSummary } from './attendance'
import { AwaitingPlayerDetailsCard } from './awaiting-player-details-card'
import {
  DecklistReview,
  FlaggedDecklists,
  MissingDecklists,
} from './decklist-review'
import { InviteByEmail } from './invite-by-email'
import { isRegistrationFilter, statusFilterLabel } from './registration-filter'
import { AddGuestDialog, EnrollPlayerDialog } from './enrollment-dialogs'
import { PlayerNameButton } from './player/player-dialog'
import { useRegistrationActions } from './player/registration-actions'
import { useEventSeries } from './use-event-series'
import { registrationStatusTone } from './player/registration-status'
import type { Inspection } from './decklist-review'
import type { Mode } from './conduct/conduct-dialog'
import type { PairingsBoard } from './pairings-board'
import type { RegistrationRow } from './player/registration-actions'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { RegistrationFilter } from '@paper-pairings/backend/convex/validators'
import type { StatusTone } from '@/components/shared/status-dot'
import type { DataTableColumnDef } from '@/components/ui/data-table'
import type {
  DataTableFilterDef,
  DataTableFilterOption,
} from '@/components/ui/data-table-toolbar'
import type { ManagedTournament } from '@/components/organizer-workspace/managed-event'
import { SharedRegistrationDetails } from '@/components/registration-fields'
import {
  paymentFilterOptions,
  paymentLabel,
  paymentStatusPresentation,
  paymentStatusesForLabels,
} from '@/components/organizer-workspace/paid-event/roster-badges'
import { decklistTag } from '@/components/shared/decklist-window'
import { LoadMoreButton } from '@/components/shared/load-more-button'
import { SectionHeader } from '@/components/shared/section-header'
import { TableEmptyState } from '@/components/shared/table-empty-state'
import { TableLoadingSkeleton } from '@/components/shared/table-loading-skeleton'
import {
  StatusDot,
  statusDotToneClassName,
} from '@/components/shared/status-dot'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DataTable, DataTableColumnHeader } from '@/components/ui/data-table'
import { DataTableToolbar } from '@/components/ui/data-table-toolbar'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Spinner } from '@/components/ui/spinner'
import { useBusyAction } from '@/hooks/use-busy-action'
import { cn } from '@/lib/utils'
import { usePairingsBoard } from '@/components/organizer-workspace/tournament-manager/use-pairings-board'
import './registrations-view.css'

const REGISTRATION_PAGE_SIZE = 100

// The dot each chip option carries: the review queue reads as the pending
// rows it lists; every other filter is the status its rows show.
function statusFilterTone(filter: RegistrationFilter): StatusTone {
  if (filter === 'awaiting_check_in') return 'warning'
  return registrationStatusTone[
    filter === 'awaiting_review' ? 'pending' : filter
  ]
}

const rosterFilters = new Set([
  'awaiting_review',
  'confirmed',
  'waitlisted',
  'cancelled',
  'rejected',
])
const statusFilterOptions: Array<DataTableFilterOption> = (
  Object.keys(statusFilterLabel) as Array<RegistrationFilter>
).map((filter) => ({
  value: filter,
  label: statusFilterLabel[filter],
  dotClassName: statusDotToneClassName[statusFilterTone(filter)],
}))

// What an empty filtered list means, per filter — "no registrations yet"
// would be wrong for a full roster with nothing pending.
const emptyFilterCopy: Record<
  RegistrationFilter,
  { title: string; description: string }
> = {
  awaiting_check_in: {
    title: 'No players awaiting check-in',
    description: 'New active players will appear here.',
  },
  awaiting_review: {
    title: 'No applications awaiting review',
    description: 'New registration requests will appear here.',
  },
  waitlisted: {
    title: 'No waitlisted players',
    description: 'Players you move to the waitlist will appear here.',
  },
  confirmed: {
    title: 'No confirmed players',
    description: 'Players holding a seat will appear here.',
  },
  active: {
    title: 'No active players',
    description:
      'Players holding a seat and still in the event will appear here.',
  },
  eliminated: {
    title: 'No eliminated players',
    description: 'Players knocked out by the format will appear here.',
  },
  dropped: {
    title: 'No dropped players',
    description:
      'Players who leave the event after being seated will appear here.',
  },
  disqualified: {
    title: 'No disqualified players',
    description: 'Players removed for a rules violation will appear here.',
  },
  cancelled: {
    title: 'No cancelled registrations',
    description: 'Players who withdraw or are removed will appear here.',
  },
  rejected: {
    title: 'No rejected registrations',
    description: 'Applications you decline will appear here.',
  },
}

export function RegistrationsView({
  tournament,
  filter: requestedFilter,
  setFilter,
}: {
  tournament: ManagedTournament
  filter: RegistrationFilter | undefined
  setFilter: (value: RegistrationFilter | undefined) => void
}) {
  const [inspecting, setInspecting] = useState<Inspection | null>(null)
  const tournamentId = tournament._id
  const registrationOnly = tournament.format === 'registration only'
  const line = tournament.onDemand !== undefined
  const series = useEventSeries(tournament)
  // While its line is open, a session's players all come from there.
  const feedingLine =
    tournament.formingFrom && series?.line?.lifecycle === 'upcoming'
      ? series.line
      : null
  const live = !registrationOnly && tournament.lifecycle === 'in_progress'
  const upcoming = tournament.lifecycle === 'upcoming'
  // Nobody joins once the draft is seated, staff late entry included.
  const drafted = live && tournament.format === 'draft'
  const collectsDecklists = !registrationOnly && tournament.decklistRequired
  const attendance = useQuery(
    api.tournaments.registrations.getAttendance,
    registrationOnly
      ? 'skip'
      : {
          tournamentId,
        },
  )
  const board = usePairingsBoard(
    registrationOnly ? null : tournament.publicCode,
  )
  // A saved awaiting link must not hide the field after play starts or
  // another organizer turns check-in off.
  const filter =
    (registrationOnly &&
      requestedFilter &&
      !rosterFilters.has(requestedFilter)) ||
    (requestedFilter === 'awaiting_check_in' && attendance?.canRecord === false)
      ? undefined
      : // Everyone waiting, in order. An ordinary roster starts with all of them.
        (requestedFilter ?? (line ? 'confirmed' : undefined))
  // The Payment chip's selected labels, and the order statuses they stand
  // for. Like the status filter this narrows on the server (both roster
  // queries take it), so it sees every row — not just the pages loaded so
  // far or the search's capped best matches, where a match outside them
  // would otherwise read as "no players match".
  const [paymentLabels, setPaymentLabels] = useState<Array<string>>([])
  const payment = useMemo(
    () => paymentStatusesForLabels(paymentLabels),
    [paymentLabels],
  )
  const [favoritesOnly, setFavoritesOnly] = useState(false)
  const [searchTerm, setSearchTerm] = useState('')
  const search = searchTerm.trim()
  const { results, status, loadMore } = usePaginatedQuery(
    api.tournaments.registrations.listRegistrationPage,
    {
      tournamentId,
      filter,
      payment,
      favorites: favoritesOnly ? { search } : undefined,
    },
    { initialNumItems: REGISTRATION_PAGE_SIZE },
  )
  // A filter change restarts pagination, so status drops back to
  // LoadingFirstPage. Only the very first load gets the skeleton: after that
  // the table (and its toolbar, with the chip the organizer just picked)
  // stays mounted and reports the reload in its empty row instead.
  const loadedOnce = useRef(false)
  if (status !== 'LoadingFirstPage') {
    loadedOnce.current = true
  }
  // A payment scan can return an empty window. A reactive awaiting page
  // can also empty as staff check in the last visible players. Only report
  // an empty roster once we have exhausted every older window.
  const emptyWindow = status === 'CanLoadMore' && results.length === 0
  const listPending =
    (status === 'LoadingFirstPage' && loadedOnce.current) ||
    (status === 'LoadingMore' && results.length === 0) ||
    emptyWindow
  useEffect(() => {
    if (emptyWindow) loadMore(REGISTRATION_PAGE_SIZE)
  }, [emptyWindow, loadMore])

  // The paginated list only holds the pages loaded so far, so filtering it
  // client-side would falsely report a player on an unloaded page as "no
  // match". While a term is active the table instead shows a server-side
  // search over the full history, bounded to one page of best matches.
  // A favorites search stays paginated across the private list, even when
  // the same name fills more than a page of ordinary results.
  const searching = !favoritesOnly && search !== ''
  const searchResults = useQuery(
    api.tournaments.registrations.searchRegistrations,
    searching ? { tournamentId, search, filter, payment } : 'skip',
  )
  // Keep the previous matches on screen while a keystroke's query is in
  // flight so the table doesn't flash empty between results. The cache is
  // only valid for the current uninterrupted search session: emptying the
  // box clears it (handleSearchTermChange), and it is stamped with the
  // tournament and filters it belongs to so a tournament switch or filter
  // change mid-search can't show another list's rows. useQuery's value is
  // looked up by the current render's args, so `searchResults` here is
  // always rows for exactly this render's { tournamentId, search, filter,
  // payment } — the stamp can't mislabel.
  const paymentKey = paymentLabels.join(',')
  const lastSearchResults = useRef<{
    tournamentId: Id<'tournaments'>
    filter: RegistrationFilter | undefined
    paymentKey: string
    rows: Array<RegistrationRow>
  } | null>(null)
  useEffect(() => {
    if (searchResults !== undefined) {
      lastSearchResults.current = {
        tournamentId,
        filter,
        paymentKey,
        rows: searchResults,
      }
    }
  }, [searchResults, tournamentId, filter, paymentKey])

  function handleSearchTermChange(value: string) {
    if (value.trim() === '') {
      // Emptying the box ends the search session; the next search must
      // start from the "Searching registrations…" state, not ghost rows
      // from the previous term.
      lastSearchResults.current = null
    }
    setSearchTerm(value)
  }

  const cachedSearchRows =
    lastSearchResults.current !== null &&
    // Search rows include private stars. Only reuse them while the live
    // roster still identifies the same organizer membership.
    lastSearchResults.current.rows[0]?.favoriteMembershipId ===
      results[0]?.favoriteMembershipId &&
    lastSearchResults.current.tournamentId === tournamentId &&
    lastSearchResults.current.filter === filter &&
    lastSearchResults.current.paymentKey === paymentKey
      ? lastSearchResults.current.rows
      : undefined

  const rows = searching
    ? // On a cache miss the fallback is [] (with searchPending true), not
      // undefined: undefined would swap in the full loading skeleton and
      // unmount the search input mid-typing.
      (searchResults ?? cachedSearchRows ?? [])
    : status === 'LoadingFirstPage'
      ? listPending
        ? []
        : undefined
      : results

  return (
    <section className="flex flex-col gap-4">
      {registrationOnly ? (
        <RegistrationControls tournament={tournament} />
      ) : line && tournament.lifecycle !== 'setup' ? (
        <LinePanel tournament={tournament} />
      ) : (
        <SectionHeader
          title="Player registrations"
          description={describeField(tournament, board?.field)}
        />
      )}
      <RegistrationStatusBar key={tournamentId} tournament={tournament} />
      {attendance ? (
        <AttendanceSummary
          tournamentId={tournamentId}
          summary={attendance}
          line={line}
          forming={!!tournament.formingFrom}
          onShowAwaiting={() => {
            handleSearchTermChange('')
            setFavoritesOnly(false)
            setPaymentLabels([])
            setFilter('awaiting_check_in')
          }}
        />
      ) : null}
      {board ? (
        <AwaitingPlayerDetailsCard entrants={board.playersAwaitingDetails} />
      ) : null}
      {collectsDecklists ? (
        <MissingDecklists tournament={tournament} inspect={setInspecting} />
      ) : null}
      {collectsDecklists ? (
        <FlaggedDecklists tournament={tournament} inspect={setInspecting} />
      ) : null}
      {!registrationOnly && inspecting ? (
        <DecklistReview
          key={inspecting.registrationId}
          {...inspecting}
          close={() => setInspecting(null)}
        />
      ) : null}
      {tournament.automaticWaitlist && upcoming ? (
        <p className="text-sm text-muted-foreground">
          Waitlist tickets advance in order. Moving an application to the
          waitlist approves automatic admission when a spot opens.
          {!!tournament.entryFeeCents &&
            ' Unpaid offers expire after 24 hours.'}
        </p>
      ) : null}
      {feedingLine ? (
        <p className="text-sm text-muted-foreground">
          Empty seats go to the next players in{' '}
          <Link
            to="/admin/tournaments/$tournamentId/registrations"
            params={{ tournamentId: feedingLine.publicCode }}
            className="underline underline-offset-4"
          >
            the line
          </Link>
          . Add players there.
        </p>
      ) : null}
      {drafted ? (
        <p className="text-sm text-muted-foreground">
          The draft is seated, so nobody can join. To add a player before round
          one, undo the draft in Pairings and seat it again.
        </p>
      ) : null}
      <div>
        <RegistrationsTable
          registrationOnly={registrationOnly}
          live={live}
          // Players check in once they have a seat in a session.
          checkIn={!line && (attendance?.canRecord ?? false)}
          line={line}
          collectsDecklists={collectsDecklists}
          fields={tournament.registrationFields}
          inspect={setInspecting}
          registrations={rows}
          favoritesOnly={favoritesOnly}
          onFavoritesChange={(next) => {
            lastSearchResults.current = null
            setFavoritesOnly(next)
          }}
          filter={filter}
          onFilterChange={setFilter}
          paymentLabels={paymentLabels}
          onPaymentLabelsChange={setPaymentLabels}
          searchTerm={searchTerm}
          onSearchTermChange={handleSearchTermChange}
          searchPending={searching && searchResults === undefined}
          listPending={listPending}
          showPaymentColumn={
            !registrationOnly && (tournament.entryFeeCents ?? 0) > 0
          }
          actions={
            feedingLine ? null : (
              <>
                {(upcoming || live) && !drafted && (
                  <EntrantImportDialog
                    key={`csv-${tournamentId}-${tournament.lifecycle}`}
                    fields={tournament.registrationFields}
                    tournamentId={tournamentId}
                    mode={
                      registrationOnly
                        ? 'roster'
                        : live
                          ? 'late'
                          : 'registration'
                    }
                  />
                )}
                {live && !drafted ? (
                  <LateEntryDialog
                    fields={tournament.registrationFields}
                    key={tournamentId}
                    tournamentId={tournamentId}
                    onAdmitted={(registrationId) => {
                      setFilter(undefined)
                      setFavoritesOnly(false)
                      setPaymentLabels([])
                      handleSearchTermChange(decklistTag(registrationId))
                    }}
                  />
                ) : (
                  <>
                    {upcoming && (
                      <InviteByEmail
                        key={tournamentId}
                        tournamentId={tournamentId}
                        registrationOpen={tournament.registration === 'open'}
                      />
                    )}
                    {!drafted && (!registrationOnly || upcoming) && (
                      <>
                        <EnrollPlayerDialog
                          key={`email-${tournamentId}`}
                          tournament={tournament}
                        />
                        <AddGuestDialog
                          key={`guest-${tournamentId}`}
                          tournament={tournament}
                        />
                      </>
                    )}
                    {!registrationOnly && (
                      <RegistrationSettingsMenu tournament={tournament} />
                    )}
                  </>
                )}
              </>
            )
          }
        />
        {!searching ? (
          <LoadMoreButton
            className="mt-4"
            status={status}
            onLoadMore={() => loadMore(REGISTRATION_PAGE_SIZE)}
            label={
              favoritesOnly ? 'Load more favorites' : 'Load older registrations'
            }
            loadingLabel={
              favoritesOnly
                ? 'Loading favorites…'
                : 'Loading older registrations…'
            }
          />
        ) : null}
      </div>
    </section>
  )
}

// Who is playing once the field is set: "31 playing, 1 out". Before that,
// registrations against capacity.
function describeField(
  tournament: ManagedTournament,
  field: PairingsBoard['field'] | undefined,
) {
  if (tournament.lifecycle !== 'in_progress')
    return `${tournament.confirmedRegistrationCount} of ${tournament.playerCapacity} registered`
  if (!field) return undefined
  const out = field.dropped + field.eliminated + field.disqualified
  return out === 0
    ? `${field.active} playing`
    : `${field.active} playing, ${out} out`
}

function RegistrationSettingsMenu({
  tournament,
}: {
  tournament: ManagedTournament | undefined
}) {
  const seedTestPlayers = useMutation(api.tournaments.testing.seedTestPlayers)
  const { busy, run } = useBusyAction()

  const activeRegistrations = tournament?.confirmedRegistrationCount ?? 0
  const remainingSeats =
    tournament === undefined
      ? 0
      : Math.min(
          Math.max(entryLimit(tournament) - activeRegistrations, 0),
          // Enough for a session, rather than the whole line.
          tournament.playerCapacity,
        )
  const canGenerate =
    tournament !== undefined &&
    tournament.isTestEvent &&
    !tournament.registrationFields &&
    (tournament.lifecycle === 'upcoming' || tournament.lifecycle === 'setup') &&
    remainingSeats > 0

  async function handleGenerateTestUsers() {
    if (!tournament) {
      return
    }

    await run(async () => {
      const { addedCount } = await seedTestPlayers({
        tournamentId: tournament._id,
        count: remainingSeats,
      })
      toast.success(
        addedCount > 0
          ? `${addedCount} test ${addedCount === 1 ? 'user' : 'users'} generated.`
          : 'Tournament is already at capacity.',
      )
    }, 'Could not generate test users.')
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label="Registration settings"
        >
          {busy ? <Spinner /> : <Settings2 />}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuGroup>
          <DropdownMenuItem
            disabled={!canGenerate || busy}
            onSelect={() => void handleGenerateTestUsers()}
          >
            <FlaskConical />
            Generate Test Users
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

// A factory (rather than a static array) so the actions column can be
// disabled while the visible rows are stale search results — see
// RegistrationsTable's `actionsDisabled` usage below.
function getRegistrationColumns({
  registrationOnly,
  live,
  checkIn,
  place,
  fields,
  collectsDecklists,
  inspect,
  actionsDisabled,
  returnFocus,
  showPaymentColumn,
}: {
  registrationOnly: boolean
  live: boolean
  checkIn: boolean
  // Rows are everyone in line, front first, so each can carry its number.
  place: boolean
  fields: ManagedTournament['registrationFields']
  collectsDecklists: boolean
  inspect: (inspection: Inspection) => void
  actionsDisabled: boolean
  returnFocus?: React.RefObject<HTMLButtonElement | null>
  showPaymentColumn: boolean
}): Array<DataTableColumnDef<RegistrationRow>> {
  const paymentColumn: Array<DataTableColumnDef<RegistrationRow>> =
    showPaymentColumn
      ? [
          {
            id: 'payment',
            // The label, not the raw status, so sorting groups the rows the way
            // the column reads ("Unpaid" together, whichever way the order
            // lapsed). Filtering is the server's (see RegistrationsView).
            accessorFn: (row) =>
              row.paymentStatus ? paymentLabel(row.paymentStatus) : '',
            header: ({ column }) => (
              <DataTableColumnHeader column={column} title="Payment" />
            ),
            meta: { className: 'w-36' },
            cell: ({ row }) => {
              const paymentStatus = row.original.paymentStatus
              if (!paymentStatus) {
                return <span className="text-muted-foreground">—</span>
              }
              const { label, tone } = paymentStatusPresentation[paymentStatus]
              return <StatusDot tone={tone}>{label}</StatusDot>
            },
          },
        ]
      : []
  return [
    {
      id: 'player',
      accessorFn: (row) => displayPlayerName(row.playerName),
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title="Player" />
      ),
      // Greedy column absorbs width variance so the columns after it stay
      // put as names change length across pages.
      meta: { className: 'w-full' },
      cell: ({ row }) => (
        <div className="flex flex-wrap items-center gap-2">
          {place ? (
            <span className="w-6 text-right text-muted-foreground tabular-nums">
              {row.index + 1}
            </span>
          ) : null}
          <FavoriteButton
            row={row.original}
            returnFocus={returnFocus}
            disabled={actionsDisabled}
            name={displayPlayerName(row.original.playerName)}
          />
          <PlayerNameButton
            registrationId={row.original.registration._id}
            name={displayPlayerName(row.original.playerName)}
            disabled={actionsDisabled}
            className="text-foreground"
          />
          {row.original.registration.waitlistTicket ? (
            <Badge variant="outline">
              Waitlist ticket {row.original.registration.waitlistTicket}
            </Badge>
          ) : null}
          {!registrationOnly &&
          row.original.registration.fixedTable !== undefined ? (
            <Badge variant="outline">
              Fixed table {row.original.registration.fixedTable}
            </Badge>
          ) : null}
          {!registrationOnly && row.original.registration.lateEntry ? (
            <Badge variant="secondary">
              Late entry · Eligible from round{' '}
              {row.original.registration.lateEntry.roundIds.length + 1}
            </Badge>
          ) : null}
          {checkIn && row.original.registration.entryStatus === 'confirmed' ? (
            <span className="font-mono text-xs text-muted-foreground">
              {decklistTag(row.original.registration._id)}
            </span>
          ) : null}
          {!registrationOnly &&
          ((collectsDecklists &&
            row.original.registration.participationStatus === 'active') ||
            row.original.registration.decklistId ||
            row.original.registration.decklistException) ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={actionsDisabled}
              onClick={({ currentTarget: opener }) =>
                inspect({
                  registrationId: row.original.registration._id,
                  opener,
                })
              }
            >
              {row.original.registration.decklistId
                ? 'View decklist'
                : row.original.registration.decklistException === 'paper'
                  ? 'Paper list'
                  : row.original.registration.decklistException === 'guest'
                    ? 'Guest exception'
                    : 'Review decklist'}{' '}
              {decklistTag(row.original.registration._id)}
            </Button>
          ) : null}
          {/* An entry with no usable name yet: labelled above by its email
              (organizer-only), and holding the start until it is named,
              resolved by the player, or removed. */}
          {row.original.awaitingPlayerDetails ? (
            <Badge variant="outline">Awaiting player details</Badge>
          ) : null}
        </div>
      ),
    },
    {
      id: 'status',
      accessorFn: (row) => effectiveRegistrationStatus(row.registration),
      header: ({ column }) => (
        <DataTableColumnHeader column={column} title="Status" />
      ),
      // Fixed width keeps the column from shifting as the longest visible
      // status label (e.g. "disqualified" vs "active") changes between
      // pages.
      meta: { className: 'w-32' },
      cell: ({ row }) => {
        const status = registrationOnly
          ? row.original.registration.entryStatus
          : effectiveRegistrationStatus(row.original.registration)
        return (
          <div className="flex flex-col gap-1">
            <StatusDot
              tone={registrationStatusTone[status]}
              className="capitalize"
            >
              {status}
            </StatusDot>
            {status === 'active' && checkIn ? (
              <AttendanceControl
                key={row.original.registration.attendanceRevision ?? 0}
                name={displayPlayerName(row.original.playerName)}
                registration={row.original.registration}
                editable={!actionsDisabled}
              />
            ) : null}
          </div>
        )
      },
    },
    ...paymentColumn,
    {
      id: 'actions',
      header: 'Manage',
      enableSorting: false,
      meta: { className: 'text-right' },
      cell: ({ row }) => (
        <ManagePlayerMenu
          registrationOnly={registrationOnly}
          fields={fields}
          key={row.original.registration._id}
          live={live}
          row={row.original}
          disabled={actionsDisabled}
        />
      ),
    },
  ]
}

function RegistrationsTable({
  registrationOnly,
  live,
  checkIn,
  line,
  fields,
  collectsDecklists,
  inspect,
  registrations,
  favoritesOnly,
  onFavoritesChange,
  filter,
  onFilterChange,
  paymentLabels,
  onPaymentLabelsChange,
  searchTerm,
  onSearchTermChange,
  searchPending,
  listPending,
  showPaymentColumn,
  actions,
}: {
  registrationOnly: boolean
  live: boolean
  checkIn: boolean
  // An on-demand event's line, listed in order.
  line: boolean
  fields: ManagedTournament['registrationFields']
  collectsDecklists: boolean
  inspect: (inspection: Inspection) => void
  registrations: Array<RegistrationRow> | undefined
  favoritesOnly: boolean
  onFavoritesChange: (next: boolean) => void
  filter: RegistrationFilter | undefined
  onFilterChange: (filter: RegistrationFilter | undefined) => void
  paymentLabels: Array<string>
  onPaymentLabelsChange: (labels: Array<string>) => void
  searchTerm: string
  onSearchTermChange: (value: string) => void
  searchPending: boolean
  listPending: boolean
  showPaymentColumn: boolean
  actions?: React.ReactNode
}) {
  const filterButton = useRef<HTMLButtonElement>(null)
  const searching = !favoritesOnly && searchTerm.trim() !== ''
  // `registrations` may still be the previous term's rows, kept on screen
  // (via RegistrationsView's lastSearchResults cache) so the table doesn't
  // flash empty on every keystroke. While that's true, those rows are not
  // yet confirmed matches for the current term, so dim them, say so, and
  // block the destructive row action until the current term's real results
  // arrive.
  const columns = useMemo(
    () =>
      getRegistrationColumns({
        registrationOnly,
        live,
        checkIn,
        place:
          line &&
          filter === 'confirmed' &&
          !searching &&
          !favoritesOnly &&
          paymentLabels.length === 0,
        fields,
        collectsDecklists,
        inspect,
        actionsDisabled: searchPending,
        returnFocus: favoritesOnly ? filterButton : undefined,
        showPaymentColumn,
      }),
    [
      registrationOnly,
      live,
      checkIn,
      line,
      filter,
      searching,
      paymentLabels.length,
      fields,
      collectsDecklists,
      inspect,
      searchPending,
      favoritesOnly,
      showPaymentColumn,
    ],
  )

  if (registrations === undefined) {
    return <TableLoadingSkeleton />
  }

  // The toolbar stays mounted on an empty roster too: that is when the
  // organizer reaches for the settings menu, and while searching an empty
  // page means "no match", not "no registrations".
  const noResultsLabel = searching ? (
    searchPending ? (
      // Until the current term's results arrive an empty page is
      // inconclusive, so don't yet claim the player doesn't exist.
      'Searching registrations…'
    ) : (
      'No players match your search.'
    )
  ) : listPending ? (
    'Loading registrations…'
  ) : favoritesOnly ? (
    <NoFavorites />
  ) : registrations.length === 0 ? (
    filter === undefined && paymentLabels.length === 0 ? (
      <TableEmptyState
        icon={ClipboardList}
        title="No registrations yet"
        description="Players who sign up for this tournament will appear here."
        className="min-h-48"
      />
    ) : filter !== undefined && paymentLabels.length === 0 ? (
      // An empty filtered list names the filter, and keeps the toolbar so
      // the organizer can switch it back off.
      <TableEmptyState
        icon={ClipboardList}
        title={
          line && filter === 'confirmed'
            ? 'Nobody is waiting'
            : emptyFilterCopy[filter].title
        }
        description={
          line && filter === 'confirmed'
            ? 'Players in line are listed here in the order they joined.'
            : emptyFilterCopy[filter].description
        }
        className="min-h-48"
      />
    ) : (
      // Under a payment filter (alone or with a status) the server has
      // checked every row, so an empty page is a real "no match".
      'No players match these filters.'
    )
  ) : (
    'No players match these filters.'
  )

  return (
    <div className="@container/roster flex flex-col gap-2">
      {searchPending && registrations.length > 0 ? (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Spinner className="size-3" />
          Showing previous results while your search updates…
        </p>
      ) : null}
      <DataTable
        columns={columns}
        data={registrations}
        getRowId={(row) => row.registration._id}
        className={cn('roster-table', searchPending && 'opacity-60')}
        noResultsLabel={noResultsLabel}
        // The search term and both filters drive server-side queries, so
        // all are controlled from outside the table instead of binding to
        // TanStack column filters, which would only re-filter the rows the
        // server already cut to a page (or to the search's best matches)
        // and so could report a player on a later page as "no match".
        toolbar={(table) => {
          const filters: Array<DataTableFilterDef> = [
            {
              id: 'status',
              label: 'Status',
              options: registrationOnly
                ? statusFilterOptions.filter((option) =>
                    rosterFilters.has(option.value),
                  )
                : !checkIn && filter !== 'awaiting_check_in'
                  ? statusFilterOptions.filter(
                      (option) => option.value !== 'awaiting_check_in',
                    )
                  : statusFilterOptions,
              single: true,
              value: filter === undefined ? [] : [filter],
              onChange: (value) => {
                const [next] = value
                onFilterChange(isRegistrationFilter(next) ? next : undefined)
              },
            },
          ]
          if (showPaymentColumn) {
            filters.push({
              id: 'payment',
              label: 'Payment',
              options: paymentFilterOptions,
              value: paymentLabels,
              onChange: onPaymentLabelsChange,
            })
          }
          return (
            <DataTableToolbar
              search={{
                value: searchTerm,
                onChange: onSearchTermChange,
                placeholder: 'Search name or #tag',
              }}
              filters={filters}
              actions={actions}
            >
              <FavoritesFilter
                active={favoritesOnly}
                buttonRef={filterButton}
                onChange={(next) => {
                  table.setPageIndex(0)
                  onFavoritesChange(next)
                }}
              />
            </DataTableToolbar>
          )
        }}
      />
    </div>
  )
}

// The row's menu: its details, table and conduct records, then the status
// actions. Those, their wording, and their confirmations are
// useRegistrationActions' — the player dialog offers the same set.
function ManagePlayerMenu({
  registrationOnly,
  fields,
  live,
  row,
  disabled,
}: {
  registrationOnly: boolean
  live: boolean
  row: RegistrationRow
  fields: ManagedTournament['registrationFields']
  // True while `row` is a stale search result (a previous term's row kept
  // on screen to avoid flicker — see RegistrationsTable) rather than a
  // confirmed match for what's currently typed. A stale row's identity is
  // still a real registration, but it may not be the one the organizer
  // thinks they're looking at, so destructive actions are held off.
  disabled: boolean
}) {
  const [conduct, setConduct] = useState<Mode>()
  const [seating, setSeating] = useState(false)
  const [showDetails, setShowDetails] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const { actions, dialogs, busy, disqualifying } = useRegistrationActions(
    row,
    {
      registrationOnly,
      fields,
      disabled,
      restoreFocus: () => trigger.current?.focus(),
    },
  )

  if (registrationOnly && !actions.some((action) => action.available))
    return null
  const showFixedTable =
    !registrationOnly &&
    (row.canSetFixedTable || row.registration.fixedTable !== undefined)
  if (seating && (!showFixedTable || disabled)) setSeating(false)

  const name = displayPlayerName(row.playerName)

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            ref={trigger}
            data-sentry-block
            data-sentry-element="Control"
            type="button"
            variant="outline"
            size="icon"
            aria-label={`Manage ${name}`}
          >
            {busy ? <Spinner /> : <MoreHorizontal />}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="w-64"
          onCloseAutoFocus={(event) => {
            if (disqualifying || conduct || seating) event.preventDefault()
          }}
        >
          <DropdownMenuGroup>
            {fields &&
              row.registration.entryStatus !== 'cancelled' &&
              row.registration.entryStatus !== 'rejected' && (
                <DropdownMenuItem
                  disabled={disabled || busy}
                  onSelect={() => setShowDetails(true)}
                >
                  View shared registration details (owners only)
                </DropdownMenuItem>
              )}
            {showFixedTable ? (
              <DropdownMenuItem
                disabled={disabled || busy}
                onSelect={() => setSeating(true)}
              >
                <Table2 />
                {!row.canSetFixedTable
                  ? 'Clear fixed table'
                  : row.registration.fixedTable === undefined
                    ? 'Set fixed table'
                    : 'Edit fixed table'}
              </DropdownMenuItem>
            ) : null}
            {!registrationOnly && (
              <ConductItems
                live={live && row.registration.entryStatus === 'confirmed'}
                disabled={disabled || busy}
                open={setConduct}
              />
            )}
            {actions.map((action) =>
              action.refusal ? (
                // Still reachable by keyboard, so the reason can be read, but
                // never highlighted like an action that would do something.
                <DropdownMenuItem
                  key={action.key}
                  aria-disabled
                  className="items-start text-muted-foreground focus:bg-muted focus:text-foreground not-data-[variant=destructive]:focus:**:text-foreground"
                  onSelect={(event) => event.preventDefault()}
                >
                  <action.icon className="mt-0.5" />
                  <span className="flex min-w-0 flex-col gap-1">
                    <span>{action.label}</span>
                    <span className="text-xs">{action.refusal}</span>
                  </span>
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem
                  key={action.key}
                  variant={action.destructive ? 'destructive' : 'default'}
                  disabled={action.disabled}
                  onSelect={action.onSelect}
                >
                  <action.icon />
                  {action.label}
                </DropdownMenuItem>
              ),
            )}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>

      {showDetails && !disabled && (
        <SharedRegistrationDetails
          name={name}
          registrationId={row.registration._id}
          close={() => setShowDetails(false)}
        />
      )}
      {seating && showFixedTable && !disabled ? (
        <FixedTableDialog
          clearOnly={!row.canSetFixedTable}
          registration={row.registration}
          name={name}
          close={() => setSeating(false)}
          restoreFocus={() => trigger.current?.focus()}
        />
      ) : null}
      {conduct && (
        <ConductDialog
          key={row.registration._id}
          mode={conduct}
          tournamentId={row.registration.tournamentId}
          players={[{ id: row.registration._id, name }]}
          close={() => setConduct(undefined)}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            trigger.current?.focus()
          }}
        />
      )}
      {dialogs}
    </>
  )
}
