import { formatVenue } from '@paper-pairings/shared'
import { Suspense, useDeferredValue, useState } from 'react'
import {
  mutationErrorMessage,
  useMyBadge,
  useMyBadgeRefundFlag,
  useStableQuery,
  useViewerAuthGate,
} from '@paper-pairings/core'
import {
  useAction,
  useMutation,
  usePaginatedQuery,
  useQuery,
} from 'convex/react'
import { Building2, CalendarDays, LogIn, Ticket, Users } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import type { FunctionReturnType } from 'convex/server'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import { SuspendedEventNotice } from '@/components/suspended-event-notice'
import { formatTournamentDateLong } from '@/components/tournaments/tournament-display'
import {
  formatAdmissionWindow,
  formatConventionDateRange,
  formatSaleWindow,
} from '@/components/conventions/convention-display'
import { DetailLine } from '@/components/shared/detail-line'
import { LazyMarkdownContent } from '@/components/shared/lazy-markdown-content'
import { LoadMoreButton } from '@/components/shared/load-more-button'
import { LoadingCard } from '@/components/shared/loading-card'
import { PageNotFound } from '@/components/shared/page-not-found'
import {
  CancelRegistrationButton,
  RepeatCancellationNote,
} from '@/components/shared/payment-return'
import { SignInToViewEvent } from '@/components/shared/sign-in-to-view'
import { SiteShell, SiteShellBackLink } from '@/components/shared/site-shell'
import {
  TournamentLifecycleBadge,
  TournamentTable,
  publicItems,
} from '@/components/tournaments'
import { useBusyAction } from '@/hooks/use-busy-action'
import { useClientClock } from '@/hooks/use-client-clock'
import { useMyBadgeOrder } from '@/hooks/use-my-order'
import { useAppAuth } from '@/lib/use-app-auth'
import {
  UNVERIFIED_VIEWER_DESCRIPTION,
  UnverifiedViewerActions,
  UnverifiedViewerEmpty,
} from '@/components/shared/viewer-unverified'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'
import { Spinner } from '@/components/ui/spinner'
import { formatCents } from '@/lib/money'

const EVENTS_PAGE_SIZE = 50

type Convention = NonNullable<
  FunctionReturnType<typeof api.conventions.lifecycle.getPublicConvention>
>['convention']

// The optional invite code (the link's ?invite param) opens a private
// convention's page, its events, and its tickets, and rides along on badge
// registration and checkout. Only the server decides what it grants.
export function ConventionPublicPage({
  publicCode,
  inviteCode,
}: {
  publicCode: string
  inviteCode?: string
}) {
  return (
    <SiteShell
      subtitle="Convention details"
      readingColumn
      actions={<SiteShellBackLink to="/">All events</SiteShellBackLink>}
    >
      <ConventionPublicPageContent
        publicCode={publicCode}
        inviteCode={inviteCode}
      />
    </SiteShell>
  )
}

function ConventionPublicPageContent({
  publicCode,
  inviteCode,
}: {
  publicCode: string
  inviteCode?: string
}) {
  const result = useQuery(api.conventions.lifecycle.getPublicConvention, {
    publicCode,
    inviteCode,
  })
  // A private convention answers null to its own badge holders until Convex
  // has verified them, so a null waits on the auth gate, as on the tournament
  // page. This is how a holder whose invite link was since rotated gets back
  // in: signed out, they are offered sign-in rather than "not found".
  const { user, loading } = useAppAuth()
  const viewer = useViewerAuthGate({ user, loading })

  return result === undefined || (result === null && viewer === 'pending') ? (
    <LoadingConvention />
  ) : result === null && viewer === 'signedOut' ? (
    <SignInToViewEvent className="min-h-80 border bg-card" />
  ) : result === null && viewer === 'unverified' ? (
    <UnverifiedViewerEmpty className="min-h-80 border bg-card" />
  ) : result === null ? (
    <PageNotFound
      title="Convention not found"
      description="This convention does not exist or is not open to the public."
    />
  ) : (
    // Hold the page for the Markdown renderer, as the tournament page does, so
    // a late description can't push the events down.
    <Suspense fallback={<LoadingConvention />}>
      <ConventionDetails
        convention={result.convention}
        inviteCode={inviteCode}
        invited={result.invited}
        organizationName={result.organizationName}
        organizerReviewed={result.organizerReviewed}
        suspended={result.suspended}
        registeredCount={result.registeredCount}
      />
    </Suspense>
  )
}

function LoadingConvention() {
  return (
    <LoadingCard
      title="Loading convention"
      description="Fetching convention details."
    />
  )
}

function ConventionDetails({
  convention,
  inviteCode,
  invited,
  organizationName,
  organizerReviewed,
  suspended,
  registeredCount,
}: {
  convention: Convention
  inviteCode?: string
  invited: boolean
  organizationName: string | null
  organizerReviewed: boolean
  suspended: boolean
  registeredCount: number
}) {
  // A description added while the page is open keeps the page up while its
  // renderer loads.
  const details = useDeferredValue(convention.detailsMarkdown)
  const badgesLeft = Math.max(convention.playerCapacity - registeredCount, 0)
  const {
    results: children,
    status: childrenStatus,
    loadMore: loadMoreChildren,
  } = usePaginatedQuery(
    api.conventions.events.listPublicChildEvents,
    { conventionId: convention._id, inviteCode },
    { initialNumItems: EVENTS_PAGE_SIZE },
  )
  const now = useClientClock()
  // An event leaves this list after its last start or once it starts, so the
  // time only keeps out those already over.
  const [openedAt] = useState(now)
  const onDemand = useQuery(api.conventions.events.listPublicOnDemandEvents, {
    conventionId: convention._id,
    inviteCode,
    now: openedAt,
  })
  const childItems =
    childrenStatus === 'LoadingFirstPage' || onDemand === undefined
      ? undefined
      : publicItems(children, onDemand)

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center gap-3">
            <CardTitle className="text-2xl">{convention.name}</CardTitle>
            <TournamentLifecycleBadge
              lifecycle={convention.lifecycle}
              suspended={suspended}
            />
          </div>
          <CardDescription>
            {convention.isTestEvent
              ? 'Test convention'
              : convention.visibility === 'private'
                ? 'Private convention'
                : 'Convention'}
            {organizationName ? ` hosted by ${organizationName}` : ''}
            {organizerReviewed ? '' : ' · Unreviewed organizer'}
          </CardDescription>
          <SuspendedEventNotice
            suspended={suspended}
            lifecycle={convention.lifecycle}
          />
        </CardHeader>
        <CardContent className="grid gap-4">
          <div className="grid gap-3 text-sm sm:grid-cols-2">
            <DetailLine
              icon={CalendarDays}
              label="Dates"
              value={formatConventionDateRange(
                convention.startDate,
                convention.endDate,
                convention.timeZone,
              )}
            />
            {convention.venue && (
              <DetailLine
                label="Venue"
                icon={Building2}
                value={formatVenue(convention.venue)}
              />
            )}
            <DetailLine
              label="Full-refund deadline for paid badges"
              icon={CalendarDays}
              value={formatTournamentDateLong(
                convention.refundDeadline ?? convention.startDate,
                convention.timeZone,
              )}
            />
            <DetailLine
              icon={Users}
              label="Badges"
              value={`${registeredCount} of ${convention.playerCapacity} registered`}
            />
            {organizationName ? (
              <DetailLine
                icon={Building2}
                label="Organizer"
                value={organizationName}
              />
            ) : null}
            {convention.badgeRequiredForChildEvents ? (
              <DetailLine
                icon={Ticket}
                label="Events"
                value="Convention badge required to register"
              />
            ) : null}
          </div>
          <Separator />
          <BadgePanel
            convention={convention}
            badgesLeft={badgesLeft}
            inviteCode={inviteCode}
            invited={invited}
            suspended={suspended}
          />
          {details ? (
            <>
              <Separator />
              <LazyMarkdownContent markdown={details} />
            </>
          ) : null}
        </CardContent>
      </Card>

      <TournamentTable
        variant="public"
        // The page names the convention, not its schedule, so the table
        // heads its own section.
        title="Events"
        items={childItems}
        now={now}
        // The list arrives a page at a time, so the table's client-side
        // filters wait for the last one (see hasUnloadedItems).
        hasUnloadedItems={childrenStatus !== 'Exhausted'}
      />
      <LoadMoreButton
        status={childrenStatus}
        onLoadMore={() => loadMoreChildren(EVENTS_PAGE_SIZE)}
        label="Load more events"
        loadingLabel="Loading more events…"
      />
    </div>
  )
}

// A status that names the ticket is often wider than a phone.
const wrappingBadge = 'h-auto max-w-full py-0.5 whitespace-normal wrap-anywhere'

// The badge counterpart of the tournament page's RegistrationPanel, much
// simpler: badges have no automatic waitlist or competitive states.
// The convention sells ticket types (ADR 0004) — the panel lists each pass
// with its price and availability; free passes register directly, paid ones
// go through checkout. A convention that approves badges takes an
// application for either, and a paid one is charged after approval.
function BadgePanel({
  convention,
  badgesLeft,
  inviteCode,
  invited,
  suspended,
}: {
  convention: Convention
  badgesLeft: number
  suspended: boolean
  inviteCode?: string
  // Whether inviteCode is the convention's live one, as the server sees it.
  invited: boolean
}) {
  const { user, loading, refreshAuth } = useAppAuth()
  const viewer = useViewerAuthGate({ user, loading })
  const now = useClientClock()
  // The badge, order, and refund flag stay `undefined` until Convex has
  // validated the viewer's token, so a registered player never sees a flash
  // of the register buttons.
  const badge = useMyBadge(convention._id)
  const ticketTypes = useStableQuery(
    api.conventions.ticketTypes.listPublicTicketTypes,
    { conventionId: convention._id, inviteCode, now },
  )
  const cancelBadge = useMutation(api.conventions.registrations.cancelMyBadge)
  const myOrder = useMyBadgeOrder(convention._id)
  const refundFlag = useMyBadgeRefundFlag(convention._id)
  const createBadgeCheckout = useAction(
    api.payments.checkout.createBadgeCheckout,
  )
  const { busy, run } = useBusyAction()
  // Checkout leaves the page for Stripe, so its pending flag deliberately
  // stays set through the redirect.
  const [checkoutPending, setCheckoutPending] = useState(false)
  const pending = busy || checkoutPending

  const registrationOpen = convention.lifecycle === 'registration'
  const approvalRequired = convention.registrationRequiresApproval === true
  const checkingButton = (
    <Button type="button" variant="outline" disabled className="w-fit">
      <Spinner />
      Checking your registration
    </Button>
  )
  const closedNote = (
    <p className="text-sm text-muted-foreground">
      Badge registration is closed for this convention.
    </p>
  )
  const badgesLeftNote = (
    <p className="text-sm text-muted-foreground">
      {badgesLeft === 1 ? '1 badge left' : `${badgesLeft} badges left`}
    </p>
  )
  const startCheckout = async (ticketTypeId: Id<'conventionTicketTypes'>) => {
    setCheckoutPending(true)
    try {
      const { url } = await createBadgeCheckout({
        conventionId: convention._id,
        ticketTypeId,
        inviteCode,
        expectedRevision: badge?.admissionRevision,
      })
      window.location.assign(url)
    } catch (error) {
      toast.error(mutationErrorMessage(error, 'Could not start checkout.'))
      setCheckoutPending(false)
    }
  }

  const heldTicket = badge
    ? ticketTypes?.find((t) => t.ticketTypeId === badge.ticketTypeId)
    : undefined
  const heldTicketName = heldTicket?.name ?? null
  const withdrawButton = (
    <Button
      type="button"
      variant="outline"
      disabled={pending}
      onClick={() =>
        void run(async () => {
          await cancelBadge({
            conventionId: convention._id,
            expectedRevision: badge?.admissionRevision,
          })
          toast.success('Your convention registration was withdrawn.')
        }, 'Could not withdraw your registration.')
      }
    >
      Withdraw
    </Button>
  )

  if (viewer === 'pending') {
    return checkingButton
  }

  // Clerk has a user Convex could not verify (see ViewerAuthGate). Shown
  // whatever the lifecycle: the viewer may well be registered, and only a
  // verified identity can show them that.
  if (viewer === 'unverified') {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-sm text-muted-foreground">
          {UNVERIFIED_VIEWER_DESCRIPTION}
        </p>
        <UnverifiedViewerActions />
      </div>
    )
  }

  if (viewer === 'signedOut') {
    if (!registrationOpen) {
      return closedNote
    }
    return (
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          onClick={() => void refreshAuth({ ensureSignedIn: true })}
        >
          <LogIn data-icon="inline-start" />
          Sign in to register
        </Button>
        {badgesLeftNote}
      </div>
    )
  }

  if (badge === undefined) {
    return checkingButton
  }

  if (badge?.entryStatus === 'confirmed') {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <Badge className={wrappingBadge}>
          {heldTicketName
            ? `You're registered — ${heldTicketName}`
            : "You're registered for the convention"}
        </Badge>
        {registrationOpen ? (
          <CancelRegistrationButton
            order={myOrder}
            pending={pending}
            entryOnlyNote="Cancelling refunds the badge cost only — fees are not refunded on a repeat cancellation."
            successMessage="Your convention registration was cancelled."
            onCancel={(expectedCancellation) =>
              cancelBadge({
                conventionId: convention._id,
                expectedCancellation,
                expectedRevision: badge.admissionRevision,
              })
            }
          />
        ) : (
          <p className="text-sm text-muted-foreground">
            See you at the convention.
          </p>
        )}
      </div>
    )
  }

  // Neither an application nor a waitlisted badge holds a place or owes
  // anything, so withdrawing is the only action.
  if (badge?.awaitingReview || badge?.entryStatus === 'waitlisted') {
    const waitlisted = badge.entryStatus === 'waitlisted'
    const status = waitlisted
      ? "You're on the badge waitlist"
      : 'Badge request pending organizer approval'
    return (
      <div className="flex flex-wrap items-center gap-3">
        <Badge variant="outline" className={wrappingBadge}>
          {heldTicketName ? `${status} — ${heldTicketName}` : status}
        </Badge>
        {registrationOpen ? (
          <>
            <p className="text-sm text-muted-foreground">
              {waitlisted
                ? 'The organizer decides who is admitted from the waitlist. '
                : ''}
              Check back here for a decision. No email is sent.
            </p>
            {withdrawButton}
          </>
        ) : (
          closedNote
        )}
      </div>
    )
  }

  // Any other pending badge is waiting for payment, which takes the badge.
  if (badge?.entryStatus === 'pending') {
    const orderOpen =
      !suspended &&
      (myOrder?.status === 'requires_payment' ||
        myOrder?.status === 'awaiting_payment')
    // An approval holds no place, and can outlast the ticket's sale. Until
    // the tickets load, neither payment nor its absence is offered.
    const payable =
      myOrder?.purpose !== 'post_approval' ||
      (badgesLeft > 0 && heldTicket?.onSale === true && !heldTicket.soldOut)
    const unavailable =
      orderOpen && registrationOpen && !payable && ticketTypes !== undefined
    const paymentDue = orderOpen && payable
    return (
      <div className="flex flex-wrap items-center gap-3">
        <Badge variant="outline" className={wrappingBadge}>
          {suspended
            ? 'Registration not finished'
            : heldTicketName
              ? `Payment required to finish registering — ${heldTicketName}`
              : 'Payment required to finish registering'}
        </Badge>
        {paymentDue && registrationOpen ? (
          <Button
            type="button"
            disabled={pending}
            onClick={() => void startCheckout(badge.ticketTypeId)}
          >
            {pending ? <Spinner /> : null}
            Complete payment — {formatCents(myOrder.amountBreakdown.totalCents)}
          </Button>
        ) : null}
        {unavailable ? (
          <p className="text-sm text-muted-foreground">
            Your request was approved, but this badge is sold out or not on
            sale, so it cannot be paid for right now.
          </p>
        ) : null}
        {registrationOpen ? withdrawButton : closedNote}
        {paymentDue && registrationOpen && refundFlag?.repeatDropFeesKept ? (
          <RepeatCancellationNote cost="badge" />
        ) : null}
      </div>
    )
  }

  if (badge?.entryStatus === 'rejected') {
    return (
      <Badge variant="destructive">
        Your convention registration was declined
      </Badge>
    )
  }

  if (!registrationOpen || suspended) {
    return closedNote
  }

  // Staff can open a private convention without a badge, but a first badge
  // takes the invite link, as for any other visitor.
  if (convention.visibility === 'private' && badge === null && !invited) {
    return (
      <p className="text-sm text-muted-foreground">
        Open this convention&rsquo;s invite link to register for a badge.
      </p>
    )
  }

  if (badgesLeft === 0) {
    return (
      <Button type="button" variant="outline" disabled className="w-fit">
        Convention badges are sold out
      </Button>
    )
  }

  if (ticketTypes === undefined) {
    return checkingButton
  }
  if (ticketTypes.length === 0) {
    return closedNote
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-2">
        {ticketTypes.map((ticketType) => (
          <TicketTypeRow
            key={ticketType.ticketTypeId}
            convention={convention}
            ticketType={ticketType}
            pending={pending}
            inviteCode={inviteCode}
            approvalRequired={approvalRequired}
            expectedRevision={badge?.admissionRevision}
            onBuy={() => void startCheckout(ticketType.ticketTypeId)}
          />
        ))}
      </div>
      {badgesLeftNote}
      {approvalRequired ? (
        <p className="text-sm text-muted-foreground">
          The organizer reviews each request. A request does not hold a place,
          and paid badges are charged only after approval.
        </p>
      ) : null}
      {!approvalRequired &&
      refundFlag?.repeatDropFeesKept &&
      ticketTypes.some(
        (ticket) => ticket.priceCents > 0 && ticket.onSale && !ticket.soldOut,
      ) ? (
        <RepeatCancellationNote cost="badge" />
      ) : null}
    </div>
  )
}

type PublicTicketType = FunctionReturnType<
  typeof api.conventions.ticketTypes.listPublicTicketTypes
>[number]

// One purchasable pass: name, dates it admits, price with the fee breakdown
// (the same shared math the checkout snapshots), and its availability.
function TicketTypeRow({
  convention,
  ticketType,
  pending,
  inviteCode,
  approvalRequired,
  expectedRevision,
  onBuy,
}: {
  convention: Convention
  ticketType: PublicTicketType
  pending: boolean
  inviteCode?: string
  approvalRequired: boolean
  // The badge these buttons were drawn for, if it has ever been reviewed.
  expectedRevision: string | undefined
  onBuy: () => void
}) {
  const registerSelf = useMutation(
    api.conventions.registrations.registerSelfForConvention,
  )
  const { busy, run } = useBusyAction()
  const isPaid = ticketType.priceCents > 0
  const now = Date.now()
  const saleNotStarted =
    ticketType.saleStartDate !== null && now < ticketType.saleStartDate

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3">
      <div className="flex min-w-0 flex-col gap-0.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{ticketType.name}</span>
          <span className="text-sm text-muted-foreground">
            {isPaid ? formatCents(ticketType.priceCents) : 'Free'}
          </span>
        </div>
        {ticketType.description ? (
          <p className="text-sm text-muted-foreground">
            {ticketType.description}
          </p>
        ) : null}
        <p className="text-sm text-muted-foreground">
          Admission ·{' '}
          {formatAdmissionWindow(
            ticketType.admissionStartDate,
            ticketType.admissionEndDate,
            convention.timeZone,
          )}
        </p>
        <p className="text-sm text-muted-foreground">
          Sales ·{' '}
          {formatSaleWindow(
            ticketType.saleStartDate,
            ticketType.saleEndDate,
            convention.timeZone,
          )}
        </p>
        {ticketType.totalWithFeesCents !== null ? (
          <p className="text-sm text-muted-foreground">
            {formatCents(ticketType.totalWithFeesCents)} total with fees
          </p>
        ) : null}
      </div>
      {ticketType.soldOut ? (
        <Button type="button" variant="outline" disabled>
          Sold out
        </Button>
      ) : !ticketType.onSale ? (
        <Button type="button" variant="outline" disabled>
          {saleNotStarted ? 'Sale not started' : 'Sale ended'}
        </Button>
      ) : isPaid && !approvalRequired ? (
        <Button type="button" disabled={pending || busy} onClick={onBuy}>
          {pending ? <Spinner /> : null}
          Get this badge
        </Button>
      ) : (
        <Button
          type="button"
          disabled={pending || busy}
          onClick={() =>
            void run(async () => {
              await registerSelf({
                conventionId: convention._id,
                ticketTypeId: ticketType.ticketTypeId,
                inviteCode,
                expectedRevision,
              })
              toast.success(
                approvalRequired
                  ? 'Your badge request was sent to the organizer.'
                  : "You're registered. See you at the convention!",
              )
            }, 'Could not register.')
          }
        >
          {busy ? <Spinner /> : null}
          {approvalRequired ? 'Request this badge' : 'Register'}
        </Button>
      )}
    </div>
  )
}
