import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, usePaginatedQuery, useQuery } from 'convex/react'
import {
  Ban,
  ClipboardList,
  FlaskConical,
  Hourglass,
  MoreHorizontal,
  Settings2,
  Table2,
  UserCheck,
  UserMinus,
  UserX,
} from 'lucide-react'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { displayPlayerName } from '@paper-pairings/core'
import {
  MALFORMED_REGISTRATION_STATUS,
  effectiveRegistrationStatus,
} from '@paper-pairings/shared/registration-status'
import { toast } from 'sonner'
import { FavoriteButton, FavoritesFilter, NoFavorites } from './favorites'
import { RosterDownload } from './registration-controls'
import { ConductDialog, ConductItems } from './conduct/conduct-dialog'
import { OrganizerDropDialog } from './organizer-drop-dialog'
import { FixedTableDialog } from './fixed-table-dialog'
import { EntrantImportDialog } from './entrant-import-dialog'
import { LateEntryDialog } from './late-entry-dialog'
import { AdjudicationDialog } from './adjudication-dialog'
import { AttendanceControl, AttendanceSummary } from './attendance'
import {
  DecklistReview,
  FlaggedDecklists,
  MissingDecklists,
} from './decklist-review'
import { InviteByEmail } from './invite-by-email'
import {
  AddGuestDialog,
  ContinueAsGuestDialog,
  ContinueAsGuestIcon,
  EnrollPlayerDialog,
} from './enrollment-dialogs'
import type { Mode } from './conduct/conduct-dialog'
import type { ColumnDef } from '@tanstack/react-table'
import type {
  Doc,
  Id,
} from '@paper-pairings/backend/convex/_generated/dataModel'
import type { RegistrationFilter } from '@paper-pairings/backend/convex/validators'
import type { StatusTone } from '@/components/shared/status-dot'
import type {
  DataTableFilterDef,
  DataTableFilterOption,
} from '@/components/ui/data-table-toolbar'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  SharedRegistrationDetails,
  useRegistrationInputs,
} from '@/components/registration-fields'
import {
  paymentFilterOptions,
  paymentLabel,
  paymentStatusPresentation,
  paymentStatusesForLabels,
} from '@/components/organizer-workspace/paid-event/roster-badges'
import { decklistTag } from '@/components/shared/decklist-window'
import { ConfirmActionDialog } from '@/components/shared/confirm-action-dialog'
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

type RegistrationRow = {
  favorite: boolean
  favoriteMembershipId: Id<'organizationMemberships'>
  registration: Doc<'tournamentRegistrations'>
  // The organizer label: the player's name, or the entry's email while it
  // has none (an entry enrolled by email, or a nameless account).
  playerName: string | undefined
  // Whether the entry still awaits a usable name (CONTEXT.md "Awaiting
  // Player Details") — server-computed from the same rule that holds the
  // start, so the marker and the board's refusal always agree.
  canSetFixedTable: boolean
  awaitingPlayerDetails: boolean
  // Whether "Continue as guest" would name this row right now (null when
  // unavailable), from the same projection the verb enforces.
  nameEffect: 'name' | null
  // Server-computed effect of dropRegistration on this row, null when the
  // action is unavailable; the client never re-derives the lifecycle rules.
  dropEffect: 'cancel' | 'drop' | null
  disqualifyEffect: 'disqualify' | null
  // Whether that drop would concede the row's unfinished match in the open
  // round — the same predicate the drop applies, never re-derived here.
  dropWouldConcede: boolean
  dropToken: string | null
  canReinstate: boolean
  reinstateVersion?: number
  canReenrollByEmail?: boolean
  filingVersion?: number
  // The entry-review actions available on this row (null when unavailable),
  // from the same projections the verbs enforce, so the menu offers exactly
  // what the server would accept. approveEffect is named by the state the
  // approval would lift the row out of — the same fact the server's
  // previousEntryStatus audit field records.
  approveEffect: 'pending' | 'waitlisted' | 'rejected' | null
  rejectEffect: 'decline' | 'remove' | 'bar' | null
  waitlistEffect: 'waitlist' | null
  // The newest order's status on paid events; null on free events or when
  // the player has no order.
  paymentStatus: Doc<'paymentOrders'>['status'] | null
}

type RegistrationStatus =
  | Doc<'tournamentRegistrations'>['entryStatus']
  | NonNullable<Doc<'tournamentRegistrations'>['participationStatus']>
  | typeof MALFORMED_REGISTRATION_STATUS

const REGISTRATION_PAGE_SIZE = 100

// Status is a dot and a word (StatusDot): green for a seat in good standing,
// amber for a row waiting on the organizer, red for one the organizer or the
// rules removed, grey for the rest.
const statusTone: Record<RegistrationStatus, StatusTone> = {
  active: 'live',
  pending: 'warning',
  waitlisted: 'warning',
  confirmed: 'live',
  cancelled: 'muted',
  rejected: 'danger',
  eliminated: 'muted',
  dropped: 'danger',
  disqualified: 'danger',
  // Malformed data only (see effectiveRegistrationStatus); flagged distinctly
  // rather than folded into "confirmed" so it can't misread as good standing.
  [MALFORMED_REGISTRATION_STATUS]: 'warning',
}

// The status chip's value: one server-side filter (RegistrationFilter), or
// none for the whole history. Filtering is server-side (both roster queries
// take it, as an index prefix), so it sees every row, not just the pages
// loaded so far. That is also why it is single-select: one prefix per walk.
// The chip offers every entry status, every participation status a confirmed
// row can show, and the review queue in place of "pending": "Pending review"
// is awaiting_review, the applications the organizer has yet to decide, so a
// pending entry that is only waiting on its payment never shows as review
// work. The malformed marker is diagnostic and has no chip. Pending review
// leads: a busy event's applications awaiting review are what an organizer
// comes here to find.
const statusFilterLabel: Record<RegistrationFilter, string> = {
  awaiting_review: 'Pending review',
  awaiting_check_in: 'Awaiting check-in',
  waitlisted: 'Waitlisted',
  confirmed: 'Confirmed',
  active: 'Active',
  eliminated: 'Eliminated',
  dropped: 'Dropped',
  disqualified: 'Disqualified',
  cancelled: 'Cancelled',
  rejected: 'Rejected',
}

// The dot each chip option carries: the review queue reads as the pending
// rows it lists; every other filter is the status its rows show.
function statusFilterTone(filter: RegistrationFilter): StatusTone {
  if (filter === 'awaiting_check_in') return 'warning'
  return statusTone[filter === 'awaiting_review' ? 'pending' : filter]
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

export function isRegistrationFilter(
  value: string | undefined,
): value is RegistrationFilter {
  return value !== undefined && Object.hasOwn(statusFilterLabel, value)
}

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
  tournament: Doc<'tournaments'>
  filter: RegistrationFilter | undefined
  setFilter: (value: RegistrationFilter | undefined) => void
}) {
  const [inspecting, setInspecting] =
    useState<Id<'tournamentRegistrations'> | null>(null)
  const tournamentId = tournament._id
  const registrationOnly = tournament.format === 'registration only'
  const live = !registrationOnly && tournament.lifecycle === 'in_progress'
  // A first draft closes the field while the event is still in registration.
  const admitting =
    tournament.lifecycle === 'registration' && !tournament.draftStarted
  const collectsDecklists = !registrationOnly && tournament.decklistRequired
  const attendance = useQuery(
    api.tournaments.registrations.getAttendance,
    registrationOnly
      ? 'skip'
      : {
          tournamentId,
        },
  )
  // A saved awaiting link must not hide the field after play starts or
  // another organizer turns check-in off.
  const filter =
    (registrationOnly &&
      requestedFilter &&
      !rosterFilters.has(requestedFilter)) ||
    (requestedFilter === 'awaiting_check_in' && attendance?.canRecord === false)
      ? undefined
      : requestedFilter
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
      <SectionHeader
        title="Player registrations"
        actions={
          registrationOnly ? (
            <RosterDownload tournament={tournament} />
          ) : undefined
        }
      />
      {attendance ? (
        <AttendanceSummary
          tournamentId={tournamentId}
          summary={attendance}
          onShowAwaiting={() => {
            handleSearchTermChange('')
            setFavoritesOnly(false)
            setPaymentLabels([])
            setFilter('awaiting_check_in')
          }}
        />
      ) : null}
      {collectsDecklists ? (
        <MissingDecklists tournament={tournament} inspect={setInspecting} />
      ) : null}
      {collectsDecklists ? (
        <FlaggedDecklists
          tournamentId={tournament._id}
          inspect={setInspecting}
        />
      ) : null}
      {!registrationOnly && inspecting ? (
        <DecklistReview
          key={inspecting}
          registrationId={inspecting}
          close={() => setInspecting(null)}
        />
      ) : null}
      {tournament.automaticWaitlist && admitting ? (
        <p className="text-sm text-muted-foreground">
          Waitlist tickets advance in order. Moving an application to the
          waitlist approves automatic admission when a spot opens.
          {!!tournament.entryFeeCents &&
            ' Unpaid offers expire after 24 hours.'}
        </p>
      ) : null}
      {tournament.draftStarted && tournament.lifecycle === 'registration' ? (
        <p className="text-sm text-muted-foreground">
          The draft is seated, so nobody can join. To add a player, undo the
          draft in Pairings and seat it again.
        </p>
      ) : null}
      <div>
        <RegistrationsTable
          registrationOnly={registrationOnly}
          live={live}
          checkIn={attendance?.canRecord ?? false}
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
            <>
              {(admitting || live) && !tournament.draftStarted && (
                <EntrantImportDialog
                  key={`csv-${tournamentId}-${tournament.lifecycle}`}
                  fields={tournament.registrationFields}
                  tournamentId={tournamentId}
                  mode={
                    registrationOnly ? 'roster' : live ? 'late' : 'registration'
                  }
                />
              )}
              {live && !tournament.draftStarted ? (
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
                  {admitting && (
                    <InviteByEmail
                      key={tournamentId}
                      tournamentId={tournamentId}
                    />
                  )}
                  {!tournament.draftStarted &&
                    (!registrationOnly ||
                      tournament.lifecycle === 'registration') && (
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

function RegistrationSettingsMenu({
  tournament,
}: {
  tournament: Doc<'tournaments'> | undefined
}) {
  const seedTestPlayers = useMutation(api.tournaments.testing.seedTestPlayers)
  const { busy, run } = useBusyAction()

  const activeRegistrations = tournament?.confirmedRegistrationCount ?? 0
  const remainingSeats =
    tournament === undefined
      ? 0
      : Math.max(tournament.playerCapacity - activeRegistrations, 0)
  const canGenerate =
    tournament !== undefined &&
    tournament.isTestEvent &&
    !tournament.registrationFields &&
    (tournament.lifecycle === 'registration' ||
      tournament.lifecycle === 'setup') &&
    !tournament.draftStarted &&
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
  fields: Doc<'tournaments'>['registrationFields']
  collectsDecklists: boolean
  inspect: (id: Id<'tournamentRegistrations'>) => void
  actionsDisabled: boolean
  returnFocus?: React.RefObject<HTMLButtonElement | null>
  showPaymentColumn: boolean
}): Array<ColumnDef<RegistrationRow>> {
  const paymentColumn: Array<ColumnDef<RegistrationRow>> = showPaymentColumn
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
          <FavoriteButton
            row={row.original}
            returnFocus={returnFocus}
            disabled={actionsDisabled}
            name={displayPlayerName(row.original.playerName)}
          />
          <p className="font-medium text-foreground">
            {displayPlayerName(row.original.playerName)}
          </p>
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
              onClick={() => inspect(row.original.registration._id)}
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
            <StatusDot tone={statusTone[status]} className="capitalize">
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
  fields: Doc<'tournaments'>['registrationFields']
  collectsDecklists: boolean
  inspect: (id: Id<'tournamentRegistrations'>) => void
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
        title={emptyFilterCopy[filter].title}
        description={emptyFilterCopy[filter].description}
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

// The wording shown before an organizer confirms a rejection, per what the
// server says the rejection would do (see registrationRejectEffect): decline
// an application, remove a confirmed player and free their seat, or bar a
// cancelled row from re-entering. Every arm ends the same way, so every
// description ends with the same way back.
const rejectDescription: Record<'decline' | 'remove' | 'bar', string> = {
  decline:
    'Their application will be declined, and they will not be able to register again unless you approve them later.',
  remove:
    'They will be removed from the event and their seat freed, and they will not be able to register again unless you approve them later.',
  bar: 'Their cancelled registration still lets them re-register. Rejecting it bars them from re-entering unless you approve them later.',
}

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
  fields: Doc<'tournaments'>['registrationFields']
  // True while `row` is a stale search result (a previous term's row kept
  // on screen to avoid flicker — see RegistrationsTable) rather than a
  // confirmed match for what's currently typed. A stale row's identity is
  // still a real registration, but it may not be the one the organizer
  // thinks they're looking at, so destructive actions are held off.
  disabled: boolean
}) {
  const reinstateRegistration = useMutation(
    api.tournaments.registrations.reinstateRegistration,
  )
  const approveRegistration = useMutation(
    api.tournaments.registrations.approveRegistration,
  )
  const rejectRegistration = useMutation(
    api.tournaments.registrations.rejectRegistration,
  )
  const waitlistRegistration = useMutation(
    api.tournaments.registrations.waitlistRegistration,
  )
  const { busy, run } = useBusyAction()

  const [conduct, setConduct] = useState<Mode>()
  const [reviewedReinstate, setReviewedReinstate] = useState<RegistrationRow>()
  const dqTrigger = useRef<HTMLButtonElement>(null)
  const [disqualifying, setDisqualifying] = useState(false)
  const [reviewedDrop, setReviewedDrop] = useState<string | null>(null)
  // A live promotion can turn a decline into removal and a refund. Pin
  // the reviewed admission even when the new state also says "decline".
  const admissionChanged = (reviewed: RegistrationRow) =>
    disabled ||
    reviewed.registration._id !== row.registration._id ||
    reviewed.registration.admissionRevision !==
      row.registration.admissionRevision ||
    reviewed.paymentStatus !== row.paymentStatus ||
    reviewed.playerName !== row.playerName
  const [reviewedReject, setReviewedReject] = useState<RegistrationRow>()
  const [reenrolling, setReenrolling] = useState<RegistrationRow>()
  const canReenroll =
    row.canReenrollByEmail && !!row.registration.admissionRevision
  if (reenrolling && (!canReenroll || admissionChanged(reenrolling)))
    setReenrolling(undefined)
  if (
    reviewedReject &&
    (admissionChanged(reviewedReject) ||
      reviewedReject.rejectEffect !== row.rejectEffect)
  )
    setReviewedReject(undefined)
  const [seating, setSeating] = useState(false)
  const [showDetails, setShowDetails] = useState(false)
  const [reversing, setReversing] = useState<RegistrationRow>()
  const canReverse =
    !!fields &&
    row.approveEffect === 'rejected' &&
    row.filingVersion !== undefined &&
    !disabled
  // Fresh answers belong only to the rejection the organizer reviewed.
  if (
    reversing &&
    (!canReverse ||
      admissionChanged(reversing) ||
      reversing.filingVersion !== row.filingVersion)
  )
    setReversing(undefined)
  const { inputs, answers } = useRegistrationInputs(
    reversing ? fields : undefined,
    busy,
    true,
  )
  const [naming, setNaming] = useState(false)

  // Invalidate the old confirmation when eligibility changes, without
  // remounting a private draft open on this same registration.
  if (
    reviewedReinstate &&
    (registrationOnly ||
      !row.canReinstate ||
      reviewedReinstate.reinstateVersion !== row.reinstateVersion ||
      admissionChanged(reviewedReinstate))
  )
    setReviewedReinstate(undefined)

  const dropToken = disabled || row.dropEffect === null ? null : row.dropToken
  if (reviewedDrop && reviewedDrop !== dropToken) setReviewedDrop(null)

  if (
    registrationOnly &&
    !row.nameEffect &&
    !row.dropEffect &&
    !row.approveEffect &&
    !row.rejectEffect &&
    !row.waitlistEffect
  )
    return null
  const showFixedTable =
    !registrationOnly &&
    (row.canSetFixedTable || row.registration.fixedTable !== undefined)
  if (seating && (!showFixedTable || disabled)) setSeating(false)

  // Whether the row can be dropped — and whether that cancels the entry
  // (freeing the seat) or records a competitive drop — is server-computed on
  // the row, so the wording always matches what the server would do.
  const cancelsEntry = row.dropEffect === 'cancel'
  const name = displayPlayerName(row.playerName)

  // What approving this row means, for the toast — read straight off the
  // effect the menu renders from.
  const approvedMessage =
    row.approveEffect === 'waitlisted'
      ? `${name} has been promoted from the waitlist.`
      : row.approveEffect === 'rejected'
        ? `${name}'s rejection has been reversed.`
        : `${name}'s registration has been approved.`

  // Approve and waitlist share their run-then-toast shape; reject differs,
  // routing through a confirm dialog instead.
  const runReview = (
    mutate: () => Promise<unknown>,
    successMessage: string,
    failureMessage: string,
  ) =>
    void run(async () => {
      await mutate()
      toast.success(successMessage)
    }, failureMessage)

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            ref={dqTrigger}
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
            {/* Naming appears only while the server offers it: an entry
                still awaiting player details, in an event still running. */}
            {row.nameEffect !== null ? (
              <DropdownMenuItem
                disabled={disabled || busy}
                onSelect={() => setNaming(true)}
              >
                <ContinueAsGuestIcon />
                Continue as guest
              </DropdownMenuItem>
            ) : null}
            {/* Review actions appear only when the server offers them, so
                the everyday confirmed-roster menu stays a drop menu. */}
            {row.approveEffect !== null ? (
              <DropdownMenuItem
                disabled={disabled || busy}
                onSelect={() =>
                  canReverse
                    ? setReversing(row)
                    : runReview(
                        () =>
                          approveRegistration({
                            expectedRevision:
                              row.registration.admissionRevision,
                            registrationId: row.registration._id,
                          }),
                        approvedMessage,
                        'Could not approve registration.',
                      )
                }
              >
                <UserCheck />
                Approve registration
              </DropdownMenuItem>
            ) : null}
            {row.waitlistEffect !== null ? (
              <DropdownMenuItem
                disabled={disabled || busy}
                onSelect={() =>
                  runReview(
                    () =>
                      waitlistRegistration({
                        expectedRevision: row.registration.admissionRevision,
                        registrationId: row.registration._id,
                      }),
                    `${name} has been moved to the waitlist.`,
                    'Could not move registration to the waitlist.',
                  )
                }
              >
                <Hourglass />
                Move to waitlist
              </DropdownMenuItem>
            ) : null}
            {canReenroll && (
              <DropdownMenuItem
                disabled={disabled || busy}
                onSelect={() => setReenrolling(row)}
              >
                <UserCheck />
                Re-enroll by email
              </DropdownMenuItem>
            )}
            {!registrationOnly && row.canReinstate ? (
              <DropdownMenuItem
                disabled={disabled || busy}
                onSelect={() => setReviewedReinstate(row)}
              >
                <UserCheck />
                Reinstate player
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuItem
              variant="destructive"
              disabled={!dropToken || busy}
              onSelect={() => setReviewedDrop(dropToken)}
            >
              <UserMinus />
              {registrationOnly ? 'Cancel registration' : 'Drop player'}
            </DropdownMenuItem>
            {!registrationOnly && row.disqualifyEffect === 'disqualify' ? (
              <DropdownMenuItem
                variant="destructive"
                disabled={disabled || busy}
                onSelect={() => setDisqualifying(true)}
              >
                <Ban />
                Disqualify player
              </DropdownMenuItem>
            ) : null}
            {row.rejectEffect !== null ? (
              <DropdownMenuItem
                variant="destructive"
                disabled={disabled || busy}
                onSelect={() => setReviewedReject(row)}
              >
                <UserX />
                Reject registration
              </DropdownMenuItem>
            ) : null}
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
      {reenrolling?.registration.admissionRevision && (
        <EnrollPlayerDialog
          review={{
            name,
            fields,
            registrationOnly,
            tournamentId: reenrolling.registration.tournamentId,
            revision: reenrolling.registration.admissionRevision,
            close: () => setReenrolling(undefined),
          }}
        />
      )}
      {reversing && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !busy) setReversing(undefined)
          }}
        >
          <DialogContent>
            <DialogTitle>Approve {name}?</DialogTitle>
            <DialogDescription>
              Rejection erased the original answers. Collect fresh details
              before approving this entry.
            </DialogDescription>
            {inputs}
            <Button
              disabled={busy}
              onClick={() =>
                runReview(
                  async () => {
                    await approveRegistration({
                      expectedRevision:
                        reversing.registration.admissionRevision,
                      registrationId: reversing.registration._id,
                      answers: answers ?? {},
                      filingVersion: reversing.filingVersion,
                    })
                    setReversing(undefined)
                  },
                  approvedMessage,
                  'Could not approve registration.',
                )
              }
            >
              Approve registration
            </Button>
          </DialogContent>
        </Dialog>
      )}
      {seating && showFixedTable && !disabled ? (
        <FixedTableDialog
          clearOnly={!row.canSetFixedTable}
          registration={row.registration}
          name={name}
          close={() => setSeating(false)}
          restoreFocus={() => dqTrigger.current?.focus()}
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
            dqTrigger.current?.focus()
          }}
        />
      )}
      {disqualifying && !disabled ? (
        <AdjudicationDialog
          key={row.registration._id}
          target={{ kind: 'dq', registrationId: row.registration._id }}
          onClose={() => setDisqualifying(false)}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            dqTrigger.current?.focus()
          }}
        />
      ) : null}
      {row.nameEffect !== null ? (
        <ContinueAsGuestDialog
          registrationOnly={registrationOnly}
          open={naming}
          onOpenChange={setNaming}
          registrationId={row.registration._id}
          currentLabel={name}
        />
      ) : null}

      {!registrationOnly && reviewedReinstate ? (
        <ConfirmActionDialog
          open
          onOpenChange={(open) => {
            if (!open) setReviewedReinstate(undefined)
          }}
          icon={<UserCheck />}
          title={`Reinstate ${name}?`}
          description="Undo the drop on this seat. Results, missed rounds and any elimination stay on record."
          actionLabel="Reinstate player"
          failureMessage="Could not reinstate player."
          onConfirm={async () => {
            await reinstateRegistration({
              registrationId: reviewedReinstate.registration._id,
              expectedRevision:
                reviewedReinstate.registration.admissionRevision,
              expectedEffect: 'reinstate',
              expectedReinstateVersion: reviewedReinstate.reinstateVersion,
            })
            toast.success(`${name} has been reinstated.`)
          }}
        />
      ) : null}

      {reviewedDrop && reviewedDrop === dropToken ? (
        <OrganizerDropDialog
          key={reviewedDrop}
          registrationId={row.registration._id}
          name={name}
          dropToken={reviewedDrop}
          action={
            registrationOnly
              ? 'remove'
              : cancelsEntry
                ? 'cancel'
                : row.dropWouldConcede
                  ? 'concede'
                  : 'drop'
          }
          close={() =>
            setReviewedDrop((current) =>
              current === reviewedDrop ? null : current,
            )
          }
        />
      ) : null}

      {reviewedReject && row.rejectEffect !== null ? (
        <ConfirmActionDialog
          open
          onOpenChange={(open) => {
            if (!open) setReviewedReject(undefined)
          }}
          icon={<UserX />}
          destructive
          title={`Reject ${name}?`}
          description={
            row.rejectEffect === 'remove' && row.paymentStatus === 'paid'
              ? `${rejectDescription.remove} A full refund will be requested for their payment.`
              : rejectDescription[row.rejectEffect]
          }
          actionLabel="Reject registration"
          failureMessage="Could not reject registration."
          onConfirm={async () => {
            await rejectRegistration({
              expectedRevision: reviewedReject.registration.admissionRevision,
              registrationId: reviewedReject.registration._id,
            })
            toast.success(`${name}'s registration has been rejected.`)
          }}
        />
      ) : null}
    </>
  )
}
