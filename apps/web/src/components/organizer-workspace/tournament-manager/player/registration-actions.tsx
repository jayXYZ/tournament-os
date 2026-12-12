import { useState } from 'react'
import { useMutation } from 'convex/react'
import { Hourglass, Undo2, UserCheck, UserMinus, UserX } from 'lucide-react'
import { toast } from 'sonner'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { displayPlayerName } from '@paper-pairings/core'
import {
  ContinueAsGuestDialog,
  ContinueAsGuestIcon,
} from '../enrollment-dialogs'
import type { FunctionReturnType } from 'convex/server'
import type { LucideIcon } from 'lucide-react'
import { ConfirmActionDialog } from '@/components/shared/confirm-action-dialog'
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
  key: 'name' | 'approve' | 'waitlist' | 'reinstate' | 'drop' | 'reject'
  label: string
  icon: LucideIcon
  destructive: boolean
  // False when the server offers no such action on this row right now. Only
  // the drop is ever listed unavailable: the roster menu keeps it as its one
  // constant item, greyed out, so the menu is never empty.
  available: boolean
  disabled: boolean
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
    disabled = false,
  }: {
    // True while `row` may not be the registration the organizer believes
    // they are acting on (a stale search result kept on screen), so every
    // action is held off.
    disabled?: boolean
  } = {},
) {
  const dropRegistration = useMutation(
    api.tournaments.registrations.dropRegistration,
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
  const reinstateRegistration = useMutation(
    api.tournaments.registrations.reinstateRegistration,
  )
  const { busy, run } = useBusyAction()

  const [confirmingDrop, setConfirmingDrop] = useState(false)
  const [confirmingReject, setConfirmingReject] = useState(false)
  const [naming, setNaming] = useState(false)

  const registrationId = row.registration._id
  const name = displayPlayerName(row.playerName)
  const blocked = disabled || busy
  // Whether the row can be dropped — and whether that cancels the entry
  // (freeing the seat) or records a competitive drop — is server-computed on
  // the row, so the wording always matches what the server would do.
  const cancelsEntry = row.dropEffect === 'cancel'

  // Approve, waitlist, and reinstate share their run-then-toast shape; drop
  // and reject differ, routing through a confirm dialog instead.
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
  // Naming appears only while the server offers it: an entry still awaiting
  // player details, in an event still running.
  if (row.nameEffect !== null) {
    actions.push({
      key: 'name',
      label: 'Continue as guest',
      icon: ContinueAsGuestIcon,
      destructive: false,
      available: true,
      disabled: blocked,
      onSelect: () => setNaming(true),
    })
  }
  if (row.approveEffect !== null) {
    // What approving this row means, read straight off the effect.
    const approvedMessage =
      row.approveEffect === 'waitlisted'
        ? `${name} has been promoted from the waitlist.`
        : row.approveEffect === 'rejected'
          ? `${name}'s rejection has been reversed.`
          : `${name}'s registration has been approved.`
    actions.push({
      key: 'approve',
      label: 'Approve registration',
      icon: UserCheck,
      destructive: false,
      available: true,
      disabled: blocked,
      onSelect: () =>
        runNow(
          () => approveRegistration({ registrationId }),
          approvedMessage,
          'Could not approve registration.',
        ),
    })
  }
  if (row.waitlistEffect !== null) {
    actions.push({
      key: 'waitlist',
      label: 'Move to waitlist',
      icon: Hourglass,
      destructive: false,
      available: true,
      disabled: blocked,
      onSelect: () =>
        runNow(
          () => waitlistRegistration({ registrationId }),
          `${name} has been moved to the waitlist.`,
          'Could not move registration to the waitlist.',
        ),
    })
  }
  // The way back from a drop or a cancellation. Restoring a cancelled entry
  // on a paid event may leave it pending on a new payment rather than seated
  // (model/roster.ts restoreEntry), so the toast names the action, not a
  // seat.
  if (row.reinstateEffect !== null) {
    const restores = row.reinstateEffect === 'restore'
    actions.push({
      key: 'reinstate',
      label: restores ? 'Restore registration' : 'Reinstate player',
      icon: Undo2,
      destructive: false,
      available: true,
      disabled: blocked,
      onSelect: () =>
        runNow(
          () => reinstateRegistration({ registrationId }),
          restores
            ? `${name}'s registration has been restored.`
            : `${name} has been reinstated.`,
          restores
            ? 'Could not restore registration.'
            : 'Could not reinstate player.',
        ),
    })
  }
  actions.push({
    key: 'drop',
    label: 'Drop player',
    icon: UserMinus,
    destructive: true,
    available: row.dropEffect !== null,
    disabled: row.dropEffect === null || blocked,
    onSelect: () => setConfirmingDrop(true),
  })
  if (row.rejectEffect !== null) {
    actions.push({
      key: 'reject',
      label: 'Reject registration',
      icon: UserX,
      destructive: true,
      available: true,
      disabled: blocked,
      onSelect: () => setConfirmingReject(true),
    })
  }

  const dialogs = (
    <>
      {row.nameEffect !== null ? (
        <ContinueAsGuestDialog
          open={naming}
          onOpenChange={setNaming}
          registrationId={registrationId}
          currentLabel={name}
        />
      ) : null}

      <ConfirmActionDialog
        open={confirmingDrop}
        onOpenChange={setConfirmingDrop}
        icon={<UserMinus />}
        destructive
        title={`Drop ${name}?`}
        description={
          cancelsEntry
            ? 'Their entry will be cancelled and their seat freed, so it does not count as tournament participation.'
            : row.dropWouldConcede
              ? 'This player will be removed from future pairings, and their unfinished match this round will be conceded to their opponent.'
              : 'This player will be removed from future pairings. An elimination already on record is kept.'
        }
        actionLabel="Drop player"
        failureMessage="Could not drop player."
        onConfirm={async () => {
          await dropRegistration({ registrationId })
          toast.success(
            cancelsEntry
              ? `${name}'s registration has been cancelled.`
              : `${name} has been dropped.`,
          )
        }}
      />

      {row.rejectEffect !== null ? (
        <ConfirmActionDialog
          open={confirmingReject}
          onOpenChange={setConfirmingReject}
          icon={<UserX />}
          destructive
          title={`Reject ${name}?`}
          description={rejectDescription[row.rejectEffect]}
          actionLabel="Reject registration"
          failureMessage="Could not reject registration."
          onConfirm={async () => {
            await rejectRegistration({ registrationId })
            toast.success(`${name}'s registration has been rejected.`)
          }}
        />
      ) : null}
    </>
  )

  return { actions, dialogs, busy }
}
