import { formatVenue } from '@paper-pairings/shared'
import { useState } from 'react'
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
import { formatTournamentDateLong } from '@/components/tournaments/tournament-display'
import { Notifications } from '@/components/settings/notifications'
import {
  formatAdmissionWindow,
  formatConventionDateRange,
  formatSaleWindow,
} from '@/components/conventions/convention-display'
import { DetailLine } from '@/components/shared/detail-line'
import { LoadMoreButton } from '@/components/shared/load-more-button'
import { LoadingCard } from '@/components/shared/loading-card'
import { MarkdownContent } from '@/components/shared/markdown-content'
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
      toaster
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
    <LoadingCard
      title="Loading convention"
      description="Fetching convention details."
    />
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
    <ConventionDetails
      convention={result.convention}
      inviteCode={inviteCode}
      invited={result.invited}
      organizationName={result.organizationName}
      registeredCount={result.registeredCount}
    />
  )
}

function ConventionDetails({
  convention,
  inviteCode,
  invited,
  organizationName,
  registeredCount,
}: {
  convention: Convention
  inviteCode?: string
  invited: boolean
  organizationName: string | null
  registeredCount: number
}) {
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
  const childItems =
    childrenStatus === 'LoadingFirstPage'
      ? undefined
      : children.map((row) => ({
          key: row._id,
          organizationName: row.organizationName,
          registeredCount: row.registeredCount,
          tournament: row,
        }))

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center gap-3">
            <CardTitle className="text-2xl">{convention.name}</CardTitle>
            <TournamentLifecycleBadge lifecycle={convention.lifecycle} />
          </div>
          <CardDescription>
            {convention.isTestEvent
              ? 'Test convention'
              : convention.visibility === 'private'
                ? 'Private convention'
                : 'Convention'}
            {organizationName ? ` hosted by ${organizationName}` : ''}
          </CardDescription>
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
          />
          {convention.detailsMarkdown ? (
            <>
              <Separator />
              <MarkdownContent markdown={convention.detailsMarkdown} />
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

// The badge counterpart of the tournament page's RegistrationPanel, much
// simpler: badges have no approval mode, waitlist, or competitive states.
// The convention sells ticket types (ADR 0004) — the panel lists each pass
// with its price and availability; free passes register directly, paid ones
// go through checkout.
function BadgePanel({
  convention,
  badgesLeft,
  inviteCode,
  invited,
}: {
  convention: Convention
  badgesLeft: number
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
      })
      window.location.assign(url)
    } catch (error) {
      toast.error(mutationErrorMessage(error, 'Could not start checkout.'))
      setCheckoutPending(false)
    }
  }

  const heldTicketName = badge
    ? (ticketTypes?.find((t) => t.ticketTypeId === badge.ticketTypeId)?.name ??
      null)
    : null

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
        <Badge>
          {heldTicketName
            ? `You're registered — ${heldTicketName}`
            : "You're registered for the convention"}
        </Badge>
        <Notifications convention ownerId={convention._id} />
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

  // A pending badge is a paid checkout in flight: payment takes the badge.
  if (badge?.entryStatus === 'pending') {
    const paymentDue =
      myOrder?.status === 'requires_payment' ||
      myOrder?.status === 'awaiting_payment'
    return (
      <div className="flex flex-wrap items-center gap-3">
        <Badge variant="outline">
          {heldTicketName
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
        {registrationOpen ? (
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() =>
              void run(async () => {
                await cancelBadge({ conventionId: convention._id })
                toast.success('Your convention registration was withdrawn.')
              }, 'Could not withdraw your registration.')
            }
          >
            Withdraw
          </Button>
        ) : (
          closedNote
        )}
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

  if (!registrationOpen) {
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
            onBuy={() => void startCheckout(ticketType.ticketTypeId)}
          />
        ))}
      </div>
      {badgesLeftNote}
      {refundFlag?.repeatDropFeesKept &&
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
  onBuy,
}: {
  convention: Convention
  ticketType: PublicTicketType
  pending: boolean
  inviteCode?: string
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
      ) : isPaid ? (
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
              })
              toast.success("You're registered. See you at the convention!")
            }, 'Could not register.')
          }
        >
          {busy ? <Spinner /> : null}
          Register
        </Button>
      )}
    </div>
  )
}
