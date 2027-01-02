import { Link, Navigate, createFileRoute } from '@tanstack/react-router'
import { useQuery } from 'convex/react'
import { ReceiptText, SearchX } from 'lucide-react'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import {
  paymentAppLink,
  useMissedCheckIn,
  useMyRegistration,
  useMySeat,
} from '@paper-pairings/core'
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
import { SignInToViewEvent } from '@/components/shared/sign-in-to-view'
import { MissedCheckIn } from '@/components/on-demand/missed-check-in'
import { SeatCard } from '@/components/on-demand/seat-card'
import { Button } from '@/components/ui/button'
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
  // Resolve the public format before showing any payment-specific prompt.
  // Keep private entry and order reads behind the return gate.
  const event = useQuery(api.tournaments.lifecycle.getPublicTournament, {
    publicCode,
  })
  if (event?.tournament.format === 'registration only')
    return (
      <Navigate
        to="/tournaments/$tournamentId"
        params={{ tournamentId: publicCode }}
        replace
      />
    )
  const appLink =
    returnTo === 'app' &&
    typeof attempt === 'string' &&
    paymentAppLink(publicCode, attempt, cancelled === true)
  const returnLink = appLink && <a href={appLink}>Return to the app</a>
  const backLink = (
    <Link to="/tournaments/$tournamentId" params={{ tournamentId: publicCode }}>
      Back to the event page
    </Link>
  )

  return (
    <SiteShell
      subtitle={event ? 'Registration payment' : 'Event'}
      readingColumn
      actions={
        <SiteShellBackLink
          to="/tournaments/$tournamentId"
          params={{ tournamentId: publicCode }}
        >
          Back to event
        </SiteShellBackLink>
      }
    >
      {/* Private and missing codes look alike. A return link needs only the
          public code and attempt, never a web account or an order read. */}
      {event === null && returnLink && <Button asChild>{returnLink}</Button>}
      {event === undefined ? (
        <PaymentPendingCard title="Loading the event" />
      ) : event && returnLink ? (
        <PaymentOutcomeCard
          icon={<ReceiptText aria-hidden="true" />}
          title="Check your payment in the app"
          description="Return to Paper Pairings to see your current registration and payment status. You can also close this browser."
          backLink={returnLink}
        />
      ) : (
        <PaymentReturnAuthGate
          signedOut={
            event === null ? (
              <SignInToViewEvent className="min-h-80 border bg-card" />
            ) : undefined
          }
        >
          {event === null ? (
            <PaymentOutcomeCard
              icon={<SearchX aria-hidden="true" />}
              title="Tournament not found"
              description="This event does not exist or is not open to the public."
              backLink={backLink}
            />
          ) : (
            <OrderOutcome
              tournamentId={event.tournament._id}
              line={event.tournament.onDemand !== undefined}
              backLink={backLink}
            />
          )}
        </PaymentReturnAuthGate>
      )}
    </SiteShell>
  )
}

function OrderOutcome({
  tournamentId,
  line,
  backLink,
}: {
  tournamentId: Id<'tournaments'>
  // Paid to join an on-demand event, which may have given them a seat since.
  line: boolean
  backLink: ReactNode
}) {
  const order = useMyEntryOrder(tournamentId)
  const registration = useMyRegistration(tournamentId)

  const seat = useMySeat(line ? tournamentId : null)
  const missed = useMissedCheckIn(line ? tournamentId : null)
  const loading =
    registration === undefined ||
    (line && (seat === undefined || missed === undefined))
  // Its released hold would read as a payment that never went through.
  if (missed)
    return (
      <div className="flex flex-col items-start gap-4">
        <MissedCheckIn missed={missed} canRejoin={false} />
        <Button asChild type="button" variant="outline">
          {backLink}
        </Button>
      </div>
    )

  return (
    <div className="flex flex-col gap-4">
      {seat && <SeatCard seat={seat} />}
      <PaymentReturnOutcome
        order={order}
        entryConfirmed={
          loading
            ? undefined
            : !!seat || registration?.entryStatus === 'confirmed'
        }
        copy={
          line
            ? {
                ...copy,
                confirmedTitle: seat ? 'You have a seat!' : 'You’re in line!',
                paidConfirmedDescription:
                  'Your session started, so your card was charged.',
              }
            : copy
        }
        backLink={backLink}
      />
    </div>
  )
}
