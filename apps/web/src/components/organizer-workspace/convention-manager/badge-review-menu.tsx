import { useState } from 'react'
import { useMutation } from 'convex/react'
import { Hourglass, MoreHorizontal, UserCheck, UserX } from 'lucide-react'
import { toast } from 'sonner'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import type { BadgeRow } from './badge-roster-view'
import { ConfirmActionDialog } from '@/components/shared/confirm-action-dialog'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Spinner } from '@/components/ui/spinner'
import { useBusyAction } from '@/hooks/use-busy-action'

// What the server says rejecting this badge would do. Every arm keeps the
// player from requesting another badge until an organizer approves them.
const rejectDescription: Record<'decline' | 'remove' | 'bar', string> = {
  decline:
    'Their request will be declined, and they will not be able to request a badge again unless you approve them later.',
  remove:
    'Their badge will be cancelled and their place freed, and they will not be able to request a badge again unless you approve them later. Their registrations for individual events are not affected.',
  bar: 'Their cancelled badge still lets them request another one. Rejecting it bars them unless you approve them later.',
}

/**
 * The organizer's decisions on one badge. Every action comes from the roster
 * row's effects, so a convention that sells badges directly shows no menu.
 * The caller keys it by the reviewed state (see badge-roster-view.tsx).
 */
export function BadgeReviewMenu({
  row,
  disabled,
}: {
  row: BadgeRow
  disabled: boolean
}) {
  const approveBadge = useMutation(api.conventions.badgeReview.approveBadge)
  const rejectBadge = useMutation(api.conventions.badgeReview.rejectBadge)
  const waitlistBadge = useMutation(api.conventions.badgeReview.waitlistBadge)
  const { busy, run } = useBusyAction()
  const [rejecting, setRejecting] = useState(false)

  const { registration, approveEffect, rejectEffect, waitlistEffect } = row
  if (!approveEffect && !rejectEffect && !waitlistEffect) return null

  const name = row.playerName ?? 'Unknown player'
  const args = {
    registrationId: registration._id,
    expectedRevision: registration.admissionRevision,
  }
  // Undecided and still open for review, so only capacity withholds approval.
  const soldOut =
    approveEffect === null &&
    (registration.awaitingReview === true ||
      registration.entryStatus === 'waitlisted')

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            data-sentry-block
            data-sentry-element="Control"
            type="button"
            variant="outline"
            size="icon"
            aria-label={`Review ${name}`}
          >
            {busy ? <Spinner /> : <MoreHorizontal />}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          {approveEffect !== null || soldOut ? (
            <DropdownMenuItem
              disabled={disabled || busy || soldOut}
              onSelect={() =>
                void run(async () => {
                  await approveBadge(args)
                  toast.success(
                    approveEffect === 'waitlisted'
                      ? `${name} was approved from the waitlist.`
                      : approveEffect === 'rejected'
                        ? `${name}'s rejection was reversed.`
                        : `${name}'s badge request was approved.`,
                  )
                }, 'Could not approve the badge.')
              }
            >
              <UserCheck />
              {soldOut ? 'Approve badge (sold out)' : 'Approve badge'}
            </DropdownMenuItem>
          ) : null}
          {waitlistEffect !== null ? (
            <DropdownMenuItem
              disabled={disabled || busy}
              onSelect={() =>
                void run(async () => {
                  await waitlistBadge(args)
                  toast.success(`${name} was moved to the waitlist.`)
                }, 'Could not move the badge to the waitlist.')
              }
            >
              <Hourglass />
              Move to waitlist
            </DropdownMenuItem>
          ) : null}
          {rejectEffect !== null ? (
            <DropdownMenuItem
              variant="destructive"
              disabled={disabled || busy}
              onSelect={() => setRejecting(true)}
            >
              <UserX />
              Reject badge
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>

      {rejectEffect !== null ? (
        <ConfirmActionDialog
          open={rejecting && !disabled}
          onOpenChange={setRejecting}
          icon={<UserX />}
          destructive
          title={`Reject ${name}?`}
          description={
            row.paymentStatus === 'paid'
              ? `${rejectDescription[rejectEffect]} A full refund will be requested for their payment.`
              : rejectDescription[rejectEffect]
          }
          actionLabel="Reject badge"
          failureMessage="Could not reject the badge."
          onConfirm={async () => {
            await rejectBadge(args)
            toast.success(`${name}'s badge was rejected.`)
          }}
        />
      ) : null}
    </>
  )
}
