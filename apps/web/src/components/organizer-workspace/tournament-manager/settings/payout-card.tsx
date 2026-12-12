import type { Doc } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { PaidEventPayoutCopy } from '@/components/organizer-workspace/paid-event/payout-card'
import { EventPayout } from '@/components/organizer-workspace/paid-event/payout-card'

const copy: PaidEventPayoutCopy = {
  title: 'Entry fee payout',
  description:
    "Entry fees are transferred to the organization's Stripe account when the tournament completes.",
  pendingMessage:
    'The payout runs automatically once the tournament is completed.',
  feesLabel: 'entry fees',
}

export function PayoutCard({ tournament }: { tournament: Doc<'tournaments'> }) {
  const isPaid = (tournament.entryFeeCents ?? 0) > 0
  return (
    <EventPayout
      organizationId={tournament.organizationId}
      event={{ tournamentId: tournament._id }}
      isPaid={isPaid}
      completed={tournament.lifecycle === 'completed'}
      copy={copy}
    />
  )
}
