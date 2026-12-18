import { Link, Navigate, createFileRoute } from '@tanstack/react-router'
import { useQuery } from 'convex/react'
import { ReceiptText, SearchX } from 'lucide-react'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import { paymentAppLink, useMyRegistration } from '@paper-pairings/core'
import type { ReactNode } from 'react'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { PaymentReturnCopy } from '@/components/shared/payment-return'
import {
  PaymentOutcomeCard,
  PaymentPendingCard,
  PaymentReturnAuthGate,
  PaymentReturnOutcome,
  paymentReturnSearch,
} from '@/components/shared/payment-return'
import { SiteShell, SiteShellBackLink } from '@/components/shared/site-shell'
import { useMyEntryOrder } from '@/hooks/use-my-order'

// Stripe Checkout return page for tournament entry fees. The status dispatch
// and outcome UI live in components/shared/payment-return.tsx; this route
// supplies the tournament queries, copy, and links.
export const Route = createFileRoute('/tournaments/$tournamentId/payment')({
  validateSearch: tournamentPaymentSearch,
  component: RouteComponent,
})

export function tournamentPaymentSearch(search: Record<string, unknown>): {
  session_id?: string
  returnTo?: 'app'
  attempt?: string
  cancelled?: true
} {
  if (search.returnTo !== 'app' || typeof search.attempt !== 'string')
    return paymentReturnSearch(search)
  return {
    returnTo: 'app',
    attempt: search.attempt,
    cancelled:
      search.cancelled === true || search.cancelled === 'true'
        ? true
        : undefined,
  }
}

const copy: PaymentReturnCopy = {
  noOrderDescription:
    'Sign in with the account you paid with, or head back to the event page to register.',
  paidConfirmedDescription:
    'Payment received and your seat is confirmed. See you at the event.',
  paidUnconfirmedTitle: 'Payment received — seat not confirmed',
  paidUnconfirmedDescription:
    'We can’t tell whether you’ll get a refund. If you expected a seat or have questions about the charge, contact the organizer.',
  partialRefundTitle: 'Partial refund',
  partialRefundDescription:
    'Part of your entry payment was refunded. Contact the organizer if you have questions about the amount.',
  notCompletedDescription:
    "This checkout didn't finish. You can start again from the event page.",
}

function RouteComponent() {
  const { tournamentId: publicCode } = Route.useParams()
  const { returnTo, attempt, cancelled } = Route.useSearch()
  const appLink =
    returnTo === 'app' &&
    typeof attempt === 'string' &&
    paymentAppLink(publicCode, attempt, cancelled === true)

  return (
    <SiteShell
      subtitle="Registration payment"
      readingColumn
      toaster
      actions={
        <SiteShellBackLink
          to="/tournaments/$tournamentId"
          params={{ tournamentId: publicCode }}
        >
          Back to event
        </SiteShellBackLink>
      }
    >
      {appLink ? (
        <PaymentOutcomeCard
          icon={<ReceiptText aria-hidden="true" />}
          title="Check your payment in the app"
          description="Return to Paper Pairings to see your current registration and payment status. You can also close this browser."
          backLink={<a href={appLink}>Return to the app</a>}
        />
      ) : (
        <PaymentReturnAuthGate>
          <PaymentOutcome publicCode={publicCode} />
        </PaymentReturnAuthGate>
      )}
    </SiteShell>
  )
}

function PaymentOutcome({ publicCode }: { publicCode: string }) {
  const event = useQuery(api.tournaments.lifecycle.getPublicTournament, {
    publicCode,
  })
  const backLink = (
    <Link to="/tournaments/$tournamentId" params={{ tournamentId: publicCode }}>
      Back to the event page
    </Link>
  )

  if (event === undefined) {
    return <PaymentPendingCard title="Loading the event" />
  }
  if (event === null) {
    return (
      <PaymentOutcomeCard
        icon={<SearchX aria-hidden="true" />}
        title="Tournament not found"
        description="This event does not exist or is not open to the public."
        backLink={backLink}
      />
    )
  }
  if (event.tournament.format === 'registration only')
    return (
      <Navigate
        to="/tournaments/$tournamentId"
        params={{ tournamentId: publicCode }}
        replace
      />
    )
  return (
    <OrderOutcome tournamentId={event.tournament._id} backLink={backLink} />
  )
}

function OrderOutcome({
  tournamentId,
  backLink,
}: {
  tournamentId: Id<'tournaments'>
  backLink: ReactNode
}) {
  const order = useMyEntryOrder(tournamentId)
  const registration = useMyRegistration(tournamentId)

  return (
    <PaymentReturnOutcome
      order={order}
      entryConfirmed={
        registration === undefined
          ? undefined
          : registration?.entryStatus === 'confirmed'
      }
      copy={copy}
      backLink={backLink}
    />
  )
}
