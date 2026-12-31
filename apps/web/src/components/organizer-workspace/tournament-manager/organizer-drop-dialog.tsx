import { useEffect, useState } from 'react'
import { useMutation, useQuery } from 'convex/react'
import { UserMinus } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import { ConfirmActionDialog } from '@/components/shared/confirm-action-dialog'

export function OrganizerDropDialog({
  registrationId,
  name,
  dropToken,
  action,
  close,
  onCloseAutoFocus,
}: {
  registrationId: Id<'tournamentRegistrations'>
  name: string
  dropToken: string
  action: 'remove' | 'cancel' | 'drop'
  close: () => void
  onCloseAutoFocus?: (event: Event) => void
}) {
  const drop = useMutation(api.tournaments.registrations.dropRegistration)
  const remove = action === 'remove'
  const cancels = remove || action === 'cancel'
  // Whether the drop concedes a match, and which payments it refunds (a
  // reused seat can have older ones). Subscribe only while reviewing this
  // entry and pin the first complete review.
  const review = useQuery(api.tournaments.registrations.getDropReview, {
    registrationId,
    expectedDropToken: dropToken,
  })
  const [reviewedToken, setReviewedToken] = useState<string>()
  if (review && !reviewedToken) setReviewedToken(review.dropToken)
  const changed =
    review === null ||
    (reviewedToken !== undefined && reviewedToken !== review?.dropToken)
  useEffect(() => {
    if (changed) close()
  }, [changed, close])
  if (changed) return null

  const expectedDropToken = reviewedToken
  const description = cancels
    ? cancellationDescription(review, remove)
    : !review
      ? 'Checking their current match…'
      : review.concedes
        ? 'This player will be removed from future pairings, and their unfinished match this round will be conceded to their opponent.'
        : 'This player will be removed from future pairings. An elimination already on record is kept.'
  return (
    <ConfirmActionDialog
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
      onCloseAutoFocus={onCloseAutoFocus}
      icon={<UserMinus />}
      destructive
      title={remove ? `Remove ${name}?` : `Drop ${name}?`}
      description={description}
      actionDisabled={!expectedDropToken}
      actionLabel={remove ? 'Remove entry' : 'Drop player'}
      failureMessage={
        remove ? 'Could not remove entry.' : 'Could not drop player.'
      }
      onConfirm={async () => {
        if (!expectedDropToken) return
        await drop({ registrationId, expectedDropToken })
        toast.success(
          remove
            ? `${name}'s entry has been removed.`
            : cancels
              ? `${name}'s registration has been cancelled.`
              : `${name} has been dropped.`,
        )
      }}
    />
  )
}

function cancellationDescription(
  review: { refundCount: number; cardHeld?: true } | undefined,
  remove: boolean,
) {
  if (!review) return 'Checking payments and refunds…'
  const { refundCount } = review
  const released = review.cardHeld
    ? ' The hold on their card will be released, or they’ll be refunded in full if they were just charged.'
    : ''
  if (refundCount > 0) {
    const payments =
      refundCount === 1 ? 'one payment' : `${refundCount} payments`
    return `Their entry will be cancelled and their seat freed. A full refund will be requested for ${payments}.${released}`
  }
  if (released)
    return `Their entry will be cancelled and their seat freed.${released}`
  return remove
    ? 'Their entry will be cancelled and their seat freed. They can be enrolled again later.'
    : 'Their entry will be cancelled and their seat freed, so it does not count as tournament participation.'
}
