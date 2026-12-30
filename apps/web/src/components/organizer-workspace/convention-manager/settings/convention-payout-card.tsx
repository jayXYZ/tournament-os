import { api } from '@paper-pairings/backend/convex/_generated/api'
import { useStableQuery } from '@paper-pairings/core'
import type { Doc } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { PaidEventPayoutCopy } from '@/components/organizer-workspace/paid-event/payout-card'
import { EventPayout } from '@/components/organizer-workspace/paid-event/payout-card'
import { useClientClock } from '@/hooks/use-client-clock'

const copy: PaidEventPayoutCopy = {
  title: 'Badge fee payout',
  description:
    "Badge fees paid in the app are transferred to the organization's Stripe account when the convention completes. Guest fees are not included.",
  pendingMessage:
    'The payout runs automatically once the convention is completed.',
  feesLabel: 'badge fees',
}

export function ConventionPayoutCard({
  convention,
}: {
  convention: Doc<'conventions'>
}) {
  // Paid-ness lives on the ticket types now (ADR 0004).
  const now = useClientClock()
  const ticketTypes = useStableQuery(
    api.conventions.ticketTypes.listTicketTypesForOrganizer,
    { conventionId: convention._id, now },
  )
  const isPaid = ticketTypes?.some((t) => t.priceCents > 0) ?? false
  return (
    <EventPayout
      organizationId={convention.organizationId}
      event={{ conventionId: convention._id }}
      isPaid={isPaid}
      completed={convention.lifecycle === 'completed'}
      copy={copy}
    />
  )
}
