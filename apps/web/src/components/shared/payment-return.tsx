import { useState } from 'react'
import { ConvexError } from 'convex/values'
import { toast } from 'sonner'
import {
  paymentReturnState,
  unpaidEntry,
  useViewerAuthGate,
} from '@paper-pairings/core'
import {
  BadgeCheck,
  Clock,
  LogIn,
  ReceiptText,
  ShieldAlert,
} from 'lucide-react'
import type { ReactNode } from 'react'
import type { FunctionArgs, FunctionReturnType } from 'convex/server'
import type { api } from '@paper-pairings/backend/convex/_generated/api'
import type { Doc } from '@paper-pairings/backend/convex/_generated/dataModel'
import { useBusyAction } from '@/hooks/use-busy-action'
import { useAppAuth } from '@/lib/use-app-auth'
import { Button } from '@/components/ui/button'
import {
  UNVERIFIED_VIEWER_DESCRIPTION,
  UNVERIFIED_VIEWER_TITLE,
  UnverifiedViewerActions,
} from '@/components/shared/viewer-unverified'
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'
import { Spinner } from '@/components/ui/spinner'

// The Stripe Checkout return page shared by tournament entry fees and
// convention badge fees. Both routes render the same order-status dispatch
// and outcome cards; only the entity copy, the queries, and the back link
// differ, so those stay in the routes. The page never fulfills anything —
// the webhook is the sole fulfillment path — it just watches the order
// reactively, so the moment the webhook lands the pending state flips to
// the outcome, whether that took milliseconds or the player wandered back
// hours later.

// Lenient by design: a mangled or missing session id degrades to the
// order-status view rather than an error boundary (the order is looked up
// by the signed-in player, not by the URL).
export function paymentReturnSearch(search: Record<string, unknown>): {
  session_id?: string
} {
  return {
    session_id:
      typeof search.session_id === 'string' ? search.session_id : undefined,
  }
}

// The strings that differ between the two paid-entry kinds.
export type PaymentReturnCopy = {
  noOrderDescription: string
  paidConfirmedDescription: string
  paidUnconfirmedTitle: string
  paidUnconfirmedDescription: string
  partialRefundTitle: string
  partialRefundDescription: string
  notCompletedDescription: string
}

// The flag includes pending refunds. It describes the next cancellation,
// not whether the player received money for the previous one.
export function RepeatCancellationNote({ cost }: { cost: 'entry' | 'badge' }) {
  return (
    <p className="w-full text-sm text-muted-foreground">
      If you pay and cancel again by the refund deadline, only the {cost} cost
      is refundable.
    </p>
  )
}

// The server-computed consequence of cancelling right now (see
// getMyEntryOrder), so page copy can never promise something the cancel
// mutation won't do. Only the partial-refund line differs per entry kind
// (repeat drop vs repeat cancellation), so callers supply it.
export function cancelOutcomeNote(
  outcome: 'hold_released' | 'full_refund' | 'entry_only_refund' | 'no_refund',
  entryOnlyNote: string,
) {
  switch (outcome) {
    case 'hold_released':
      return 'Your card is on hold until play starts. Cancelling releases it, or refunds you in full if you were just charged.'
    case 'full_refund':
      return 'Cancelling refunds your payment in full.'
    case 'entry_only_refund':
      return entryOnlyNote
    case 'no_refund':
      return 'The refund deadline has passed, so cancelling will not refund your payment.'
  }
}

type CancellationProps = {
  order:
    | FunctionReturnType<typeof api.payments.queries.getMyEntryOrder>
    | undefined
  pending: boolean
  onCancel: (
    expectedCancellation: FunctionArgs<
      typeof api.tournaments.registrations.cancelMyRegistration
    >['expectedCancellation'],
  ) => Promise<unknown>
  entryOnlyNote: string
  successMessage: string
}

// A new purchase or a refreshed outcome discards any previous correction.
export function CancelRegistrationButton(props: CancellationProps) {
  const { order } = props
  return (
    <Cancellation
      key={
        order ? JSON.stringify([order.orderId, order.cancelOutcome]) : 'unpaid'
      }
      {...props}
    />
  )
}

function Cancellation({
  order,
  pending,
  onCancel,
  entryOnlyNote,
  successMessage,
}: CancellationProps) {
  const { busy, run } = useBusyAction()
  const [correction, setCorrection] =
    useState<NonNullable<typeof order>['cancelOutcome']>(null)
  const outcome = correction ?? order?.cancelOutcome
  const quote =
    order && outcome ? { orderId: order.orderId, outcome } : undefined
  const loading =
    order === undefined ||
    ((order?.status === 'paid' || order?.status === 'authorized') && !quote)
  const note = quote && cancelOutcomeNote(quote.outcome, entryOnlyNote)
  async function cancel() {
    try {
      await onCancel(quote)
      toast.success(successMessage)
    } catch (error) {
      // A live query uses the client clock. After a refusal, let the
      // player reconsider the server's actual terms even with clock skew.
      const data: unknown = error instanceof ConvexError ? error.data : null
      if (
        quote &&
        typeof data === 'object' &&
        data !== null &&
        'kind' in data &&
        data.kind === 'CancellationChanged' &&
        'outcome' in data &&
        (data.outcome === 'hold_released' ||
          data.outcome === 'full_refund' ||
          data.outcome === 'entry_only_refund' ||
          data.outcome === 'no_refund')
      ) {
        setCorrection(data.outcome)
        toast.error(
          'Refund terms changed. Review the updated terms before cancelling.',
        )
        return
      }
      throw error
    }
  }
  return (
    <>
      <Button
        key={outcome}
        type="button"
        variant="outline"
        disabled={pending || busy || loading}
        onClick={() => {
          if (note && !window.confirm('Cancel registration? ' + note)) return
          void run(cancel, 'Could not cancel your registration.')
        }}
      >
        {pending || busy || loading ? <Spinner /> : null}
        {loading ? 'Checking refund terms' : 'Cancel registration'}
      </Button>
      {note ? (
        <p className="w-full text-sm text-muted-foreground">{note}</p>
      ) : null}
    </>
  )
}

export function PaymentPendingCard({
  title,
  children,
}: {
  title: string
  children?: ReactNode
}) {
  return (
    <Empty className="min-h-80 border bg-card">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Spinner />
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        {children ? <EmptyDescription>{children}</EmptyDescription> : null}
      </EmptyHeader>
    </Empty>
  )
}

export function PaymentSignInCard({ onSignIn }: { onSignIn: () => void }) {
  return (
    <Empty className="min-h-80 border bg-card">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <LogIn aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>Sign in to view your payment</EmptyTitle>
        <EmptyDescription>
          Use the account you paid with to see your order.
        </EmptyDescription>
      </EmptyHeader>
      <Button type="button" onClick={onSignIn}>
        Sign in
      </Button>
    </Empty>
  )
}

// Clerk has a user Convex could not verify (see ViewerAuthGate): the
// recovery is a handshake restart or sign-out, never another sign-in.
export function PaymentUnverifiedCard() {
  return (
    <Empty className="min-h-80 border bg-card">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <ShieldAlert aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>{UNVERIFIED_VIEWER_TITLE}</EmptyTitle>
        <EmptyDescription>{UNVERIFIED_VIEWER_DESCRIPTION}</EmptyDescription>
      </EmptyHeader>
      <UnverifiedViewerActions className="justify-center" />
    </Empty>
  )
}

// The order and entry are looked up by the signed-in viewer, so the page
// mounts them only once Convex has validated that viewer (see
// viewerAuthGate). A signed-out visitor gets the sign-in card, and a Clerk
// user Convex could not verify gets the recovery card, instead of a spinner
// that would never resolve.
export function PaymentReturnAuthGate({
  children,
  signedOut,
}: {
  children: ReactNode
  signedOut?: ReactNode
}) {
  const { user, loading, refreshAuth } = useAppAuth()
  const viewer = useViewerAuthGate({ user, loading })

  if (viewer === 'pending') {
    return <PaymentPendingCard title="Checking your account" />
  }
  if (viewer === 'signedOut') {
    if (signedOut !== undefined) return signedOut
    return (
      <PaymentSignInCard
        onSignIn={() => void refreshAuth({ ensureSignedIn: true })}
      />
    )
  }
  if (viewer === 'unverified') {
    return <PaymentUnverifiedCard />
  }
  return children
}

export function PaymentOutcomeCard({
  icon,
  title,
  description,
  backLink,
}: {
  icon: ReactNode
  title: string
  description: string
  // The route's typed <Link> back to the event or convention page.
  backLink: ReactNode
}) {
  return (
    <Empty className="min-h-80 border bg-card">
      <EmptyHeader>
        <EmptyMedia variant="icon">{icon}</EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{description}</EmptyDescription>
      </EmptyHeader>
      <Button asChild type="button" variant="outline">
        {backLink}
      </Button>
    </Empty>
  )
}

export function PaymentReturnOutcome({
  order,
  entryConfirmed,
  copy,
  backLink,
}: {
  order: { status: Doc<'paymentOrders'>['status'] } | null | undefined
  // Whether the entry (registration or badge) is confirmed; undefined while
  // its query is still loading.
  entryConfirmed: boolean | undefined
  copy: PaymentReturnCopy
  backLink: ReactNode
}) {
  const state = paymentReturnState(order, entryConfirmed)
  if (state === 'loading') {
    return <PaymentPendingCard title="Checking your payment" />
  }
  if (state === 'missing') {
    return (
      <PaymentOutcomeCard
        icon={<ReceiptText aria-hidden="true" />}
        title="No payment found"
        description={copy.noOrderDescription}
        backLink={backLink}
      />
    )
  }

  switch (state) {
    case 'awaiting':
      return (
        <PaymentPendingCard title="Confirming your payment">
          This usually takes a few seconds — the page updates by itself once
          Stripe confirms the payment.
        </PaymentPendingCard>
      )
    case 'confirmed':
      return (
        <PaymentOutcomeCard
          icon={<BadgeCheck aria-hidden="true" />}
          title="You're registered!"
          description={copy.paidConfirmedDescription}
          backLink={backLink}
        />
      )
    case 'held':
      return (
        <PaymentOutcomeCard
          icon={<BadgeCheck aria-hidden="true" />}
          title="You're registered!"
          description="Your card is on hold, not charged. You pay when play starts, and cancelling before then releases the hold."
          backLink={backLink}
        />
      )
    case 'unconfirmed':
      // A failed seat check with a queued refund and a late cancellation
      // without a refund can both leave a paid order and no confirmed entry.
      return (
        <PaymentOutcomeCard
          icon={<ReceiptText aria-hidden="true" />}
          title={copy.paidUnconfirmedTitle}
          description={copy.paidUnconfirmedDescription}
          backLink={backLink}
        />
      )
    case 'refunded':
      return (
        <PaymentOutcomeCard
          icon={<ReceiptText aria-hidden="true" />}
          title="Payment refunded"
          description="This payment was refunded in full. Refunds typically appear on your statement within a few business days."
          backLink={backLink}
        />
      )
    case 'partially_refunded':
      return (
        <PaymentOutcomeCard
          icon={<ReceiptText aria-hidden="true" />}
          title={copy.partialRefundTitle}
          description={copy.partialRefundDescription}
          backLink={backLink}
        />
      )
    case 'required':
      return (
        <PaymentOutcomeCard
          icon={<Clock aria-hidden="true" />}
          title="Payment not yet confirmed"
          description="If you just paid, don’t pay again. Confirmation may still arrive, and this page updates automatically. If you’re unsure, contact the organizer. If you haven’t paid, go back to review your payment options."
          backLink={backLink}
        />
      )
    case 'unpaid':
      return (
        <PaymentOutcomeCard
          icon={<ReceiptText aria-hidden="true" />}
          title="Payment failed"
          description={unpaidEntry}
          backLink={backLink}
        />
      )
    case 'incomplete':
      return (
        <PaymentOutcomeCard
          icon={<Clock aria-hidden="true" />}
          title="Payment not completed"
          description={copy.notCompletedDescription}
          backLink={backLink}
        />
      )
    case 'disputed':
      return (
        <PaymentOutcomeCard
          icon={<ReceiptText aria-hidden="true" />}
          title="Payment disputed"
          description="This payment is under dispute with your card issuer."
          backLink={backLink}
        />
      )
  }
}
