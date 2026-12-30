import { useEffect, useRef, useState } from 'react'
import { useMutation, usePaginatedQuery, useQuery } from 'convex/react'
import { Ticket, UserRoundX } from 'lucide-react'
import { toast } from 'sonner'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { AddGuestBadgeDialog } from './add-guest-badge-dialog'
import { BadgeReviewMenu } from './badge-review-menu'
import { useManagedConvention } from './convention-manager-context'
import { isConventionLocked } from './settings/is-convention-locked'
import type { BadgeFilter } from '@paper-pairings/backend/convex/validators'
import type { FunctionReturnType } from 'convex/server'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { DataTableFilterOption } from '@/components/ui/data-table-toolbar'
import {
  entryStatusBadgeVariant,
  paymentStatusPresentation,
} from '@/components/organizer-workspace/paid-event/roster-badges'
import { ConfirmActionDialog } from '@/components/shared/confirm-action-dialog'
import { LoadMoreButton } from '@/components/shared/load-more-button'
import { StatusDot } from '@/components/shared/status-dot'
import { TableEmptyState } from '@/components/shared/table-empty-state'
import { TableLoadingSkeleton } from '@/components/shared/table-loading-skeleton'
import { Badge } from '@/components/ui/badge'
import { DataTableToolbar } from '@/components/ui/data-table-toolbar'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Spinner } from '@/components/ui/spinner'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { useBusyAction } from '@/hooks/use-busy-action'
import { formatCents } from '@/lib/money'
import { cn } from '@/lib/utils'

const BADGE_PAGE_SIZE = 25

export type BadgeRow = FunctionReturnType<
  typeof api.conventions.registrations.listBadgePage
>['page'][number]

// As on the tournament roster, "Pending review" is the applications still to
// decide, never a badge that is only waiting for its payment.
const statusFilterLabel: Record<BadgeFilter, string> = {
  awaiting_review: 'Pending review',
  waitlisted: 'Waitlisted',
  confirmed: 'Confirmed',
  cancelled: 'Cancelled',
  rejected: 'Rejected',
}
const statusFilterOptions: Array<DataTableFilterOption> = Object.entries(
  statusFilterLabel,
).map(([value, label]) => ({ value, label }))

function isBadgeFilter(value: string | undefined): value is BadgeFilter {
  return value !== undefined && Object.hasOwn(statusFilterLabel, value)
}

export function BadgeRosterView({
  conventionId,
}: {
  conventionId: Id<'conventions'>
}) {
  const { publicCode } = useManagedConvention()
  const managed = useQuery(api.conventions.lifecycle.getManagedConvention, {
    publicCode,
  })
  const [filter, setFilter] = useState<BadgeFilter>()
  const { results, status, loadMore } = usePaginatedQuery(
    api.conventions.registrations.listBadgePage,
    { conventionId, filter },
    { initialNumItems: BADGE_PAGE_SIZE },
  )

  const [searchTerm, setSearchTerm] = useState('')
  const search = searchTerm.trim()
  const searching = search !== ''
  const searchResults = useQuery(
    api.conventions.registrations.searchBadges,
    searching ? { conventionId, search, filter } : 'skip',
  )
  // Keep the previous matches on screen while a keystroke's query is in
  // flight so the table doesn't flash "No matches" between results — the
  // same cache the tournament roster keeps (registrations-view.tsx). It is
  // only valid for the current uninterrupted search session: emptying the
  // box clears it, and it is stamped with the convention it belongs to so
  // a convention switch mid-search can't show another roster's rows.
  const lastSearchResults = useRef<{
    conventionId: Id<'conventions'>
    rows: Array<BadgeRow>
  } | null>(null)
  useEffect(() => {
    if (searchResults !== undefined) {
      lastSearchResults.current = { conventionId, rows: searchResults }
    }
  }, [searchResults, conventionId])

  function handleSearchTermChange(value: string) {
    if (value.trim() === '') {
      // Emptying the box ends the search session; the next search must
      // start from the pending state, not ghost rows from the last term.
      lastSearchResults.current = null
    }
    setSearchTerm(value)
  }

  function handleFilterChange(next: string | undefined) {
    // The cached matches answered the previous filter.
    lastSearchResults.current = null
    setFilter(isBadgeFilter(next) ? next : undefined)
  }

  const cachedSearchRows =
    lastSearchResults.current !== null &&
    lastSearchResults.current.conventionId === conventionId
      ? lastSearchResults.current.rows
      : undefined
  // True while the rows on screen are the previous term's, not yet
  // confirmed matches for what's currently typed.
  const searchPending = searching && searchResults === undefined

  const rows: Array<BadgeRow> | undefined = searching
    ? // On a cache miss the fallback is [] (with searchPending true), not
      // undefined: undefined would swap in the loading skeleton and unmount
      // the search input mid-typing.
      (searchResults ?? cachedSearchRows ?? [])
    : status === 'LoadingFirstPage'
      ? undefined
      : results

  const showPaymentColumn =
    rows?.some(
      (row) =>
        row.paymentStatus !== null ||
        row.registration.organizerSettledFeeCents !== undefined,
    ) ?? false

  return (
    <section className="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle>Badge registrations</CardTitle>
          <CardDescription>
            Everyone registered for the convention itself. Event rosters live on
            each tournament.
          </CardDescription>
          <CardAction>
            <AddGuestBadgeDialog convention={managed?.convention} />
          </CardAction>
        </CardHeader>
        <CardContent>
          <DataTableToolbar
            className="mb-4"
            search={{
              value: searchTerm,
              onChange: handleSearchTermChange,
              placeholder: 'Search badge holders',
              label: 'Search badge holders',
            }}
            filters={[
              {
                id: 'status',
                label: 'Status',
                options: statusFilterOptions,
                single: true,
                value: filter ? [filter] : [],
                onChange: (value) => handleFilterChange(value[0]),
              },
            ]}
          />
          {rows === undefined ? (
            <TableLoadingSkeleton rows={4} />
          ) : rows.length === 0 ? (
            // Until the current term's results arrive an empty page is
            // inconclusive, so don't yet claim nobody matches.
            <TableEmptyState
              icon={Ticket}
              title={
                searchPending
                  ? 'Searching badge holders…'
                  : searching || filter
                    ? 'No matches'
                    : 'No badges yet'
              }
              description={
                searchPending
                  ? 'Matches appear as soon as the search completes.'
                  : searching
                    ? filter
                      ? 'No badge holder matches that name and status.'
                      : 'No badge holder matches that name.'
                    : filter
                      ? 'No badges have this status.'
                      : 'Badges appear here as people register or you add guests.'
              }
            />
          ) : (
            <div className="flex flex-col gap-2">
              {searchPending ? (
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Spinner className="size-3" />
                  Showing previous results while your search updates…
                </p>
              ) : null}
              <Table bare className={cn(searchPending && 'opacity-60')}>
                <TableHeader>
                  <TableRow>
                    <TableHead>Attendee</TableHead>
                    <TableHead>Ticket</TableHead>
                    <TableHead>Status</TableHead>
                    {showPaymentColumn ? <TableHead>Payment</TableHead> : null}
                    <TableHead className="w-0" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((row) => (
                    <BadgeRosterRow
                      key={row.registration._id}
                      row={row}
                      showPaymentColumn={showPaymentColumn}
                      actionsDisabled={searchPending}
                      over={
                        managed ? isConventionLocked(managed.convention) : true
                      }
                    />
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          {!searching ? (
            <LoadMoreButton
              className="mt-4"
              status={status}
              onLoadMore={() => loadMore(BADGE_PAGE_SIZE)}
              label="Load older registrations"
              loadingLabel="Loading older registrations…"
            />
          ) : null}
        </CardContent>
      </Card>
    </section>
  )
}

function BadgeRosterRow({
  row,
  showPaymentColumn,
  actionsDisabled,
  over,
}: {
  row: BadgeRow
  showPaymentColumn: boolean
  // True while `row` is a stale search result (a previous term's row kept
  // on screen to avoid flicker) rather than a confirmed match for what's
  // currently typed. It is still a real registration, but it may not be
  // the one the organizer thinks they're looking at, so the destructive
  // action is held off until the current term's results arrive.
  actionsDisabled: boolean
  // A completed or cancelled convention keeps its roster as it stands. True
  // until the convention loads, so Remove never shows and then vanishes.
  over: boolean
}) {
  const removeBadge = useMutation(api.conventions.registrations.removeBadge)
  const { run } = useBusyAction()
  const { registration } = row
  const settledFeeCents = registration.organizerSettledFeeCents
  // An application is rejected or withdrawn, never removed.
  const removable =
    !over &&
    (registration.entryStatus === 'confirmed' ||
      (registration.entryStatus === 'pending' && !registration.awaitingReview))
  const refundNote = !row.isGuest
    ? ' Any badge payment is refunded in full, with the organization absorbing the payment processing fee.'
    : settledFeeCents !== undefined
      ? ` The app holds no payment for it, so settle any refund of the ${formatCents(settledFeeCents)} fee with them yourself.`
      : ''
  // Remounting on any change to what was reviewed closes an open
  // confirmation, so it cannot be confirmed against a different badge state.
  const reviewed = JSON.stringify([
    registration.admissionRevision,
    registration.entryStatus,
    row.paymentStatus,
  ])

  return (
    <TableRow>
      <TableCell className="font-medium">
        <span className="flex flex-wrap items-center gap-2">
          {row.playerName ?? 'Unknown player'}
          {row.isGuest ? <Badge variant="outline">Guest</Badge> : null}
        </span>
      </TableCell>
      <TableCell>
        {row.ticketTypeName ?? <span className="text-muted-foreground">—</span>}
      </TableCell>
      <TableCell>
        <Badge variant={entryStatusBadgeVariant[registration.entryStatus]}>
          {registration.awaitingReview
            ? 'pending review'
            : registration.entryStatus}
        </Badge>
      </TableCell>
      {showPaymentColumn ? (
        <TableCell>
          {row.paymentStatus ? (
            <StatusDot tone={paymentStatusPresentation[row.paymentStatus].tone}>
              {paymentStatusPresentation[row.paymentStatus].label}
            </StatusDot>
          ) : settledFeeCents !== undefined ? (
            // The app never learns whether it was collected, so no status.
            <span className="text-muted-foreground">
              {formatCents(settledFeeCents)} outside the app
            </span>
          ) : (
            <span className="text-muted-foreground">—</span>
          )}
        </TableCell>
      ) : null}
      <TableCell className="text-right">
        <div className="flex items-center justify-end gap-2">
          {removable ? (
            <ConfirmActionDialog
              key={`remove-${reviewed}`}
              trigger={
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={actionsDisabled}
                >
                  <UserRoundX data-icon="inline-start" />
                  Remove
                </Button>
              }
              icon={<UserRoundX />}
              destructive
              title={`Remove ${row.isGuest ? 'guest ' : ''}${row.playerName ?? 'this attendee'}?`}
              description={`Their badge is cancelled.${refundNote} Their registrations for individual events are not affected.`}
              actionLabel="Remove badge"
              failureMessage="Could not remove the badge."
              onConfirm={() =>
                run(async () => {
                  await removeBadge({
                    registrationId: registration._id,
                    expectedRevision: registration.admissionRevision,
                  })
                  toast.success('Badge removed.')
                }, 'Could not remove the badge.')
              }
            />
          ) : null}
          <BadgeReviewMenu
            key={`review-${reviewed}`}
            row={row}
            disabled={actionsDisabled}
          />
        </div>
      </TableCell>
    </TableRow>
  )
}
