import { Link, createFileRoute } from '@tanstack/react-router'
import { useQuery } from 'convex/react'
import { SearchX } from 'lucide-react'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import { useMyBadge } from '@paper-pairings/core'
import type { ReactNode } from 'react'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { PaymentReturnCopy } from '@/components/shared/payment-return'
import {
  PaymentOutcomeCard,
  PaymentPendingCard,
  PaymentReturnAuthGate,
  PaymentReturnOutcome,
} from '@/components/shared/payment-return'
import { paymentReturnSearch } from '@/components/shared/payment-return-search'
import { SiteShell, SiteShellBackLink } from '@/components/shared/site-shell'
import { useMyBadgeOrder } from '@/hooks/use-my-order'

// Stripe Checkout return page for badge purchases. The status dispatch and
// outcome UI live in components/shared/payment-return.tsx; this route
// supplies the convention queries, copy, and links.
export const Route = createFileRoute('/conventions/$conventionId/payment')({
  validateSearch: paymentReturnSearch,
  component: RouteComponent,
})

const copy: PaymentReturnCopy = {
  noOrderDescription:
    'Sign in with the account you paid with, or head back to the convention page to register.',
  paidConfirmedDescription:
    'Payment received and your convention badge is confirmed. See you there.',
  paidUnconfirmedTitle: 'Payment received — badge not confirmed',
  paidUnconfirmedDescription:
    'We can’t tell whether you’ll get a refund. If you expected a badge or have questions about the charge, contact the organizer.',
  partialRefundTitle: 'Partial refund',
  partialRefundDescription:
    'Part of your badge payment was refunded. Contact the organizer if you have questions about the amount.',
  notCompletedDescription:
    "This checkout didn't finish. You can start again from the convention page.",
}

function RouteComponent() {
  const { conventionId: publicCode } = Route.useParams()

  return (
    <SiteShell
      subtitle="Badge payment"
      readingColumn
      actions={
        <SiteShellBackLink
          to="/conventions/$conventionId"
          params={{ conventionId: publicCode }}
        >
          Back to convention
        </SiteShellBackLink>
      }
    >
      <PaymentReturnAuthGate>
        <PaymentOutcome publicCode={publicCode} />
      </PaymentReturnAuthGate>
    </SiteShell>
  )
}

function PaymentOutcome({ publicCode }: { publicCode: string }) {
  const result = useQuery(api.conventions.lifecycle.getPublicConvention, {
    publicCode,
  })
  const backLink = (
    <Link to="/conventions/$conventionId" params={{ conventionId: publicCode }}>
      Back to the convention page
    </Link>
  )

  if (result === undefined) {
    return <PaymentPendingCard title="Loading the convention" />
  }
  if (result === null) {
    return (
      <PaymentOutcomeCard
        icon={<SearchX aria-hidden="true" />}
        title="Convention not found"
        description="This convention does not exist or is not open to the public."
        backLink={backLink}
      />
    )
  }
  return (
    <OrderOutcome conventionId={result.convention._id} backLink={backLink} />
  )
}

function OrderOutcome({
  conventionId,
  backLink,
}: {
  conventionId: Id<'conventions'>
  backLink: ReactNode
}) {
  const order = useMyBadgeOrder(conventionId)
  const badge = useMyBadge(conventionId)

  return (
    <PaymentReturnOutcome
      order={order}
      entryConfirmed={
        badge === undefined ? undefined : badge?.entryStatus === 'confirmed'
      }
      copy={copy}
      backLink={backLink}
    />
  )
}
