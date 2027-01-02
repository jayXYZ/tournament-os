import { useState } from 'react'
import { useMutation } from 'convex/react'
import {
  Ban,
  Hourglass,
  Undo2,
  UserCheck,
  UserMinus,
  UserX,
} from 'lucide-react'
import { toast } from 'sonner'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { displayPlayerName } from '@paper-pairings/core'
import { AdjudicationDialog } from '../adjudication-dialog'
import {
  ContinueAsGuestDialog,
  ContinueAsGuestIcon,
  EnrollPlayerDialog,
} from '../enrollment-dialogs'
import { OrganizerDropDialog } from '../organizer-drop-dialog'
import type { FunctionReturnType } from 'convex/server'
import type { LucideIcon } from 'lucide-react'
import type { Doc } from '@paper-pairings/backend/convex/_generated/dataModel'
import { useRegistrationInputs } from '@/components/registration-fields'
import { ConfirmActionDialog } from '@/components/shared/confirm-action-dialog'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog'
import { useBusyAction } from '@/hooks/use-busy-action'

// One organizer roster row, as listRegistrationPage, searchRegistrations, and
// getRegistrationDetail all ship it: the registration plus the server-computed
// effect of every status action on it. Each effect is null when its action is
// unavailable, from the same projection the verb enforces, so nothing here
// re-derives the lifecycle rules.
export type RegistrationRow = FunctionReturnType<
  typeof api.tournaments.registrations.searchRegistrations
>[number]

export type RegistrationAction = {
  key:
    | 'name'
    | 'approve'
    | 'waitlist'
    | 'reenroll'
    | 'reinstate'
    | 'restore'
    | 'drop'
    | 'disqualify'
    | 'reject'
  label: string
  icon: LucideIcon
  destructive: boolean
  // False when the server offers no such action on this row right now. Only
  // the drop is ever listed unavailable: the roster menu keeps it as its one
  // constant item, greyed out, so the menu is never empty.
  available: boolean
  disabled: boolean
  // Why the server refuses an action the organizer would look for here. It is
  // listed disabled, with this beneath it.
  refusal?: string
  onSelect: () => void
}

// The wording shown before an organizer confirms a rejection, per what the
// server says the rejection would do (see registrationRejectEffect): decline
// an application, remove a confirmed player and free their seat, or bar a
// cancelled row from re-entering. Every arm ends the same way, so every
// description ends with the same way back.
const rejectDescription: Record<'decline' | 'remove' | 'bar', string> = {
  decline:
    'Their application will be declined, and they will not be able to register again unless you approve them later.',
  remove:
    'They will be removed from the event and their seat freed, and they will not be able to register again unless you approve them later.',
  bar: 'Their cancelled registration still lets them re-register. Rejecting it bars them from re-entering unless you approve them later.',
}

// Every way an organizer changes one player's registration status, behind one
// interface so the Registrations table's row menu and the player dialog offer
// the same actions with the same wording and confirmations. `actions` is what
// to render (menu items there, buttons here); `dialogs` holds the follow-up
// confirmations and must be rendered alongside, outside any menu — a dropdown
// unmounts its content on select.
export function useRegistrationActions(
  row: RegistrationRow,
  {
    registrationOnly,
    fields,
    disabled = false,
    restoreFocus,
  }: {
    registrationOnly: boolean
    fields: Doc<'tournaments'>['registrationFields']
    // True while `row` may not be the registration the organizer believes
    // they are acting on (a stale search result kept on screen), so every
    // action is held off.
    disabled?: boolean
    // Where focus goes when a follow-up dialog closes. None has a trigger of
    // its own for Radix to return to, so focus would fall to the page.
    restoreFocus: () => void
  },
) {
  const reinstateRegistration = useMutation(
    api.tournaments.registrations.reinstateRegistration,
  )
  const approveRegistration = useMutation(
    api.tournaments.registrations.approveRegistration,
  )
  const rejectRegistration = useMutation(
    api.tournaments.registrations.rejectRegistration,
  )
  const waitlistRegistration = useMutation(
    api.tournaments.registrations.waitlistRegistration,
  )
  const { busy, run } = useBusyAction()

  const [naming, setNaming] = useState(false)
  const [disqualifying, setDisqualifying] = useState(false)
  const [reviewedDrop, setReviewedDrop] = useState<string | null>(null)
  const [reviewedReinstate, setReviewedReinstate] = useState<RegistrationRow>()
  const [reviewedReject, setReviewedReject] = useState<RegistrationRow>()
  const [reenrolling, setReenrolling] = useState<RegistrationRow>()
  const [reversing, setReversing] = useState<RegistrationRow>()

  // A live promotion can turn a decline into removal and a refund. Pin
  // the reviewed admission even when the new state also says "decline".
  const admissionChanged = (reviewed: RegistrationRow) =>
    disabled ||
    reviewed.registration._id !== row.registration._id ||
    reviewed.registration.admissionRevision !==
      row.registration.admissionRevision ||
    reviewed.paymentStatus !== row.paymentStatus ||
    reviewed.playerName !== row.playerName
  const canReenroll =
    row.canReenrollByEmail && !!row.registration.admissionRevision
  if (reenrolling && (!canReenroll || admissionChanged(reenrolling)))
    setReenrolling(undefined)
  if (
    reviewedReject &&
    (admissionChanged(reviewedReject) ||
      reviewedReject.rejectEffect !== row.rejectEffect)
  )
    setReviewedReject(undefined)
  const canReverse =
    !!fields &&
    row.approveEffect === 'rejected' &&
    row.filingVersion !== undefined &&
    !disabled
  // Fresh answers belong only to the rejection the organizer reviewed.
  if (
    reversing &&
    (!canReverse ||
      admissionChanged(reversing) ||
      reversing.filingVersion !== row.filingVersion)
  )
    setReversing(undefined)
  const { inputs, answers } = useRegistrationInputs(
    reversing ? fields : undefined,
    busy,
    true,
  )
  // Invalidate the old confirmation when eligibility changes, without
  // remounting a private draft open on this same registration.
  if (
    reviewedReinstate &&
    (registrationOnly ||
      !row.canReinstate ||
      reviewedReinstate.reinstateVersion !== row.reinstateVersion ||
      admissionChanged(reviewedReinstate))
  )
    setReviewedReinstate(undefined)
  const dropToken = disabled || row.dropEffect === null ? null : row.dropToken
  if (reviewedDrop && reviewedDrop !== dropToken) setReviewedDrop(null)

  const registrationId = row.registration._id
  const expectedRevision = row.registration.admissionRevision
  const name = displayPlayerName(row.playerName)
  const blocked = disabled || busy
  // Whether the row can be dropped — and whether that cancels the entry
  // (freeing the seat) or records a competitive drop — is server-computed on
  // the row, so the wording always matches what the server would do.
  const cancelsEntry = row.dropEffect === 'cancel'
  // They have a seat in a line's session and haven't checked in, so dropping
  // them gives it to the next player.
  const skips =
    cancelsEntry &&
    row.registration.checkInBy !== undefined &&
    !row.registration.attendance

  // What approving this row means, for the toast — read straight off the
  // effect the action renders from.
  const approvedMessage =
    row.approveEffect === 'waitlisted'
      ? `${name} has been promoted from the waitlist.`
      : row.approveEffect === 'rejected'
        ? `${name}'s rejection has been reversed.`
        : `${name}'s registration has been approved.`

  // Approve, waitlist, and restore share their run-then-toast shape; the
  // rest route through a confirm dialog instead.
  const runNow = (
    mutate: () => Promise<unknown>,
    successMessage: string,
    failureMessage: string,
  ) =>
    void run(async () => {
      await mutate()
      toast.success(successMessage)
    }, failureMessage)

  const actions: Array<RegistrationAction> = []
  const offer = (
    action: Pick<RegistrationAction, 'key' | 'label' | 'icon' | 'onSelect'> &
      Partial<RegistrationAction>,
  ) =>
    actions.push({
      destructive: false,
      available: true,
      disabled: blocked,
      ...action,
    })

  // Naming appears only while the server offers it: an entry still awaiting
  // player details, in an event still running.
  if (row.nameEffect !== null) {
    offer({
      key: 'name',
      label: 'Continue as guest',
      icon: ContinueAsGuestIcon,
      onSelect: () => setNaming(true),
    })
  }
  if (row.approveEffect !== null) {
    offer({
      key: 'approve',
      label: 'Approve registration',
      icon: UserCheck,
      onSelect: () =>
        canReverse
          ? setReversing(row)
          : runNow(
              () => approveRegistration({ expectedRevision, registrationId }),
              approvedMessage,
              'Could not approve registration.',
            ),
    })
  }
  if (row.waitlistEffect !== null) {
    offer({
      key: 'waitlist',
      label: 'Move to waitlist',
      icon: Hourglass,
      onSelect: () =>
        runNow(
          () => waitlistRegistration({ expectedRevision, registrationId }),
          `${name} has been moved to the waitlist.`,
          'Could not move registration to the waitlist.',
        ),
    })
  }
  if (canReenroll) {
    offer({
      key: 'reenroll',
      label: 'Re-enroll by email',
      icon: UserCheck,
      onSelect: () => setReenrolling(row),
    })
  }
  if (!registrationOnly && (row.canReinstate || row.reinstateRefusal)) {
    offer({
      key: 'reinstate',
      label: 'Reinstate player',
      icon: UserCheck,
      disabled: blocked || !row.canReinstate,
      refusal: row.reinstateRefusal,
      onSelect: () => setReviewedReinstate(row),
    })
  }
  // The way back from a cancellation. On a paid event it may leave the entry
  // pending on a new payment rather than seated (model/roster.ts
  // restoreEntry), so the toast names the action, not a seat.
  if (row.canRestore) {
    offer({
      key: 'restore',
      label: 'Restore registration',
      icon: Undo2,
      onSelect: () =>
        runNow(
          () => reinstateRegistration({ expectedRevision, registrationId }),
          `${name}'s registration has been restored.`,
          'Could not restore registration.',
        ),
    })
  }
  offer({
    key: 'drop',
    label: registrationOnly
      ? 'Cancel registration'
      : skips
        ? 'Skip player'
        : 'Drop player',
    icon: UserMinus,
    destructive: true,
    available: row.dropEffect !== null,
    disabled: !dropToken || busy,
    onSelect: () => setReviewedDrop(dropToken),
  })
  if (!registrationOnly && row.disqualifyEffect === 'disqualify') {
    offer({
      key: 'disqualify',
      label: 'Disqualify player',
      icon: Ban,
      destructive: true,
      onSelect: () => setDisqualifying(true),
    })
  }
  if (row.rejectEffect !== null) {
    offer({
      key: 'reject',
      label: 'Reject registration',
      icon: UserX,
      destructive: true,
      onSelect: () => setReviewedReject(row),
    })
  }

  const onCloseAutoFocus = (event: Event) => {
    event.preventDefault()
    restoreFocus()
  }
  const dialogs = (
    <>
      {reenrolling?.registration.admissionRevision && (
        <EnrollPlayerDialog
          review={{
            name,
            fields,
            registrationOnly,
            tournamentId: reenrolling.registration.tournamentId,
            revision: reenrolling.registration.admissionRevision,
            close: () => setReenrolling(undefined),
            onCloseAutoFocus,
          }}
        />
      )}
      {reversing && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !busy) setReversing(undefined)
          }}
        >
          <DialogContent onCloseAutoFocus={onCloseAutoFocus}>
            <DialogTitle>Approve {name}?</DialogTitle>
            <DialogDescription>
              Rejection erased the original answers. Collect fresh details
              before approving this entry.
            </DialogDescription>
            {inputs}
            <Button
              disabled={busy}
              onClick={() =>
                runNow(
                  async () => {
                    await approveRegistration({
                      expectedRevision:
                        reversing.registration.admissionRevision,
                      registrationId: reversing.registration._id,
                      answers: answers ?? {},
                      filingVersion: reversing.filingVersion,
                    })
                    setReversing(undefined)
                  },
                  approvedMessage,
                  'Could not approve registration.',
                )
              }
            >
              Approve registration
            </Button>
          </DialogContent>
        </Dialog>
      )}
      {disqualifying && !disabled ? (
        <AdjudicationDialog
          key={registrationId}
          target={{ kind: 'dq', registrationId }}
          onClose={() => setDisqualifying(false)}
          onCloseAutoFocus={onCloseAutoFocus}
        />
      ) : null}
      {row.nameEffect !== null ? (
        <ContinueAsGuestDialog
          registrationOnly={registrationOnly}
          open={naming}
          onOpenChange={setNaming}
          onCloseAutoFocus={onCloseAutoFocus}
          registrationId={registrationId}
          currentLabel={name}
        />
      ) : null}

      {!registrationOnly && reviewedReinstate ? (
        <ConfirmActionDialog
          open
          onOpenChange={(open) => {
            if (!open) setReviewedReinstate(undefined)
          }}
          onCloseAutoFocus={onCloseAutoFocus}
          icon={<UserCheck />}
          title={`Reinstate ${name}?`}
          description="Undo the drop on this seat. Results, missed rounds and any elimination stay on record."
          actionLabel="Reinstate player"
          failureMessage="Could not reinstate player."
          onConfirm={async () => {
            await reinstateRegistration({
              registrationId: reviewedReinstate.registration._id,
              expectedRevision:
                reviewedReinstate.registration.admissionRevision,
              expectedEffect: 'reinstate',
              expectedReinstateVersion: reviewedReinstate.reinstateVersion,
            })
            toast.success(`${name} has been reinstated.`)
          }}
        />
      ) : null}

      {reviewedDrop && reviewedDrop === dropToken ? (
        <OrganizerDropDialog
          key={reviewedDrop}
          registrationId={registrationId}
          name={name}
          dropToken={reviewedDrop}
          action={
            registrationOnly
              ? 'remove'
              : skips
                ? 'skip'
                : cancelsEntry
                  ? 'cancel'
                  : 'drop'
          }
          close={() =>
            setReviewedDrop((current) =>
              current === reviewedDrop ? null : current,
            )
          }
          onCloseAutoFocus={onCloseAutoFocus}
        />
      ) : null}

      {reviewedReject && row.rejectEffect !== null ? (
        <ConfirmActionDialog
          open
          onOpenChange={(open) => {
            if (!open) setReviewedReject(undefined)
          }}
          onCloseAutoFocus={onCloseAutoFocus}
          icon={<UserX />}
          destructive
          title={`Reject ${name}?`}
          description={
            row.rejectEffect === 'remove' && row.paymentStatus === 'paid'
              ? `${rejectDescription.remove} A full refund will be requested for their payment.`
              : row.rejectEffect === 'remove' &&
                  row.paymentStatus === 'authorized'
                ? `${rejectDescription.remove} The hold on their card will be released, or they’ll be refunded in full if they were just charged.`
                : rejectDescription[row.rejectEffect]
          }
          actionLabel="Reject registration"
          failureMessage="Could not reject registration."
          onConfirm={async () => {
            await rejectRegistration({
              expectedRevision: reviewedReject.registration.admissionRevision,
              registrationId: reviewedReject.registration._id,
            })
            toast.success(`${name}'s registration has been rejected.`)
          }}
        />
      ) : null}
    </>
  )

  return { actions, dialogs, busy, disqualifying }
}
