import { useState } from 'react'
import { useMutation } from 'convex/react'
import { UserPen, UserPlus, UserRoundPlus } from 'lucide-react'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { entryLimit } from '@paper-pairings/shared/event-start'
import { toast } from 'sonner'
import type { FormEvent, ReactNode } from 'react'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { ManagedTournament } from '@/components/organizer-workspace/managed-event'
import { useRegistrationInputs } from '@/components/registration-fields'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { useBusyAction } from '@/hooks/use-busy-action'

// The organizer's direct enrollments (CONTEXT.md "Enrollment") and the
// follow-up that names an entry still awaiting player details. Each identifies a player by "Enroll player" an email, "Add guest" a name,
// "Continue as guest" a name. Both enrollments seat the player at once —
// confirmed, counted against capacity, no in-app entry payment — and differ
// only in what the entry has to start with: a guest added by name is ready
// to play; an entry enrolled by email awaits player details until the
// player opens the app signed in with that email (every account has a
// name), or the organizer names them.
// Nothing here says whether an email has an account: every email enrollment
// lands in the same state, by design.

// Longest name the enrollment accepts; mirrors MAX_ENROLLMENT_NAME_LENGTH in
// the backend's model/nameStamps.ts, which is what actually refuses a longer one.
export const ENROLLMENT_NAME_MAX_LENGTH = 80

// Whether the server would accept an enrollment right now: it takes a seat,
// so only before the event starts and while a seat is free. Registration can be
// closed to players meanwhile.
export function canEnroll(tournament: ManagedTournament | undefined) {
  return (
    tournament !== undefined &&
    tournament.lifecycle === 'upcoming' &&
    tournament.confirmedRegistrationCount < entryLimit(tournament)
  )
}

// The shared enrollment dialog (a convention's Guest badges use it too,
// convention-manager/add-guest-badge-dialog.tsx): one submit, locked while the
// mutation runs. The form's `required` and type attributes are the first
// line of validation; the server's refusal (toasted by useBusyAction) is
// the final word.
export function EnrollmentDialog({
  open,
  onOpenChange,
  onCloseAutoFocus,
  trigger,
  title,
  description,
  input,
  submitLabel,
  submitDisabled = false,
  busy,
  onSubmit,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  // Where focus goes on close, for a dialog with no `trigger` of its own.
  onCloseAutoFocus?: (event: Event) => void
  trigger?: ReactNode
  title: string
  description: string
  input: ReactNode
  submitLabel: string
  submitDisabled?: boolean
  busy: boolean
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
}) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) {
          onOpenChange(next)
        }
      }}
    >
      {trigger ? <DialogTrigger asChild>{trigger}</DialogTrigger> : null}
      <DialogContent
        onCloseAutoFocus={onCloseAutoFocus}
        className="max-h-[90dvh] overflow-y-auto sm:max-w-md"
      >
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          <FieldGroup>{input}</FieldGroup>
          <DialogFooter>
            <Button type="submit" disabled={busy || submitDisabled}>
              {busy ? <Spinner data-icon="inline-start" /> : null}
              {submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

// "Enroll player": seat a player by email. The entry is confirmed now and
// shows as "Awaiting player details" until it has a name.
type EmailEnrollment =
  | { tournament: ManagedTournament | undefined; review?: never }
  | {
      tournament?: never
      review: {
        tournamentId: Id<'tournaments'>
        fields: ManagedTournament['registrationFields']
        name: string
        registrationOnly: boolean
        revision: string
        close: () => void
        onCloseAutoFocus?: (event: Event) => void
      }
    }

export function EnrollPlayerDialog({ tournament, review }: EmailEnrollment) {
  const enrollPlayer = useMutation(api.tournaments.registrations.enrollPlayer)
  const [open, setOpen] = useState(false)
  const tournamentId = review?.tournamentId ?? tournament?._id
  const registrationOnly =
    review?.registrationOnly ?? tournament?.format === 'registration only'
  const { busy, run } = useBusyAction()
  const { inputs, answers, clear } = useRegistrationInputs(
    review?.fields ?? tournament?.registrationFields,
    busy,
    true,
  )
  const [email, setEmail] = useState('')

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!tournamentId) {
      return
    }
    await run(async () => {
      const trimmedEmail = email.trim()
      await enrollPlayer({
        tournamentId,
        email: trimmedEmail,
        answers,
        expectedRevision: review?.revision,
      })
      // Same words whoever the email belongs to, and whether or not the
      // entry already has a name (a cancelled, named entry re-enrolled keeps
      // it): the roster row says if it awaits player details.
      toast.success(`${trimmedEmail} has been enrolled.`)
      setEmail('')
      clear()
      setOpen(false)
      review?.close()
    }, 'Could not enroll player.')
  }

  return (
    <EnrollmentDialog
      open={!!review || open}
      onOpenChange={(next) => {
        clear()
        setOpen(next)
        if (!next) review?.close()
      }}
      onCloseAutoFocus={review?.onCloseAutoFocus}
      trigger={
        !review && (
          <Button
            type="button"
            variant="outline"
            disabled={!canEnroll(tournament)}
          >
            <UserPlus data-icon="inline-start" />
            Enroll player
          </Button>
        )
      }
      title={review ? `Re-enroll ${review.name}?` : 'Enroll a player'}
      description={
        review
          ? 'Confirm the email for this cancelled entry. Use only fresh details supplied by the player.'
          : registrationOnly
            ? 'Confirm a place by email. The email is never included in the roster download.'
            : 'Seat a player by email. They take a confirmed seat right away, with no entry payment in the app; any fee is yours to settle with them.'
      }
      input={
        <>
          <Field>
            <FieldLabel htmlFor="enroll-player-email">Email</FieldLabel>
            <Input
              id="enroll-player-email"
              type="email"
              value={email}
              onChange={(event) => {
                clear()
                setEmail(event.target.value)
              }}
              placeholder="jordan@example.com"
              autoComplete="off"
              disabled={busy}
              required
            />
            <FieldDescription>
              The entry shows as awaiting player details until the player opens
              the app signed in with this email, or until you name them with
              &ldquo;Continue as guest&rdquo;. The app doesn&apos;t email the
              player, so let them know.{' '}
              {registrationOnly
                ? 'Unnamed entries appear as “Name withheld” in downloads.'
                : "Play can't start while an entrant has no name."}
            </FieldDescription>
          </Field>
          {inputs}
        </>
      }
      submitLabel={review ? 'Re-enroll player' : 'Enroll player'}
      busy={busy}
      onSubmit={handleSubmit}
    />
  )
}

// "Add guest": seat a player by name. No email, no account, ready to play.
export function AddGuestDialog({
  tournament,
}: {
  tournament: ManagedTournament | undefined
}) {
  const addGuest = useMutation(api.tournaments.registrations.addGuest)
  const [open, setOpen] = useState(false)
  const { busy, run } = useBusyAction()
  const { inputs, answers, clear } = useRegistrationInputs(
    tournament?.registrationFields,
    busy,
    true,
  )
  const [displayName, setDisplayName] = useState('')

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!tournament) {
      return
    }
    await run(async () => {
      await addGuest({ tournamentId: tournament._id, displayName, answers })
      toast.success(`${displayName.trim()} has been added as a guest.`)
      setDisplayName('')
      clear()
      setOpen(false)
    }, 'Could not add guest.')
  }

  return (
    <EnrollmentDialog
      open={open}
      onOpenChange={(next) => {
        clear()
        setOpen(next)
      }}
      trigger={
        <Button
          type="button"
          variant="outline"
          disabled={!canEnroll(tournament)}
        >
          <UserRoundPlus data-icon="inline-start" />
          Add guest
        </Button>
      }
      title="Add a guest"
      description={
        tournament?.format === 'registration only'
          ? 'Confirm a place by name. No email or account is needed.'
          : 'Seat a player by name alone. They take a confirmed seat right away and need no email or account; any fee is yours to settle with them.'
      }
      input={
        <>
          <Field>
            <FieldLabel htmlFor="add-guest-name">Name</FieldLabel>
            <Input
              id="add-guest-name"
              value={displayName}
              onChange={(event) => {
                clear()
                setDisplayName(event.target.value)
              }}
              placeholder="Jordan Lee"
              maxLength={ENROLLMENT_NAME_MAX_LENGTH}
              autoComplete="off"
              disabled={busy}
              required
            />
            <FieldDescription>
              {tournament?.format === 'registration only'
                ? 'Use a display name suitable for the roster download.'
                : 'Shown on pairings and standings for this event. Guests report through you or their opponent.'}
            </FieldDescription>
          </Field>
          {inputs}
        </>
      }
      submitLabel="Add guest"
      busy={busy}
      onSubmit={handleSubmit}
    />
  )
}

// "Continue as guest": name an entry awaiting player details, for this event
// and until the player claims it.
// Controlled by the caller (a dropdown item or a list row opens it), since a
// menu item unmounts on select.
export function ContinueAsGuestDialog({
  registrationOnly,
  open,
  onOpenChange,
  onCloseAutoFocus,
  registrationId,
  // What the entry is labelled by now — the enrollment email for an
  // organizer-only dialog — so the organizer knows who they are naming.
  currentLabel,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCloseAutoFocus?: (event: Event) => void
  registrationId: Id<'tournamentRegistrations'>
  registrationOnly?: boolean
  currentLabel: string
}) {
  const continueAsGuest = useMutation(
    api.tournaments.registrations.continueAsGuest,
  )
  const { busy, run } = useBusyAction()
  const [displayName, setDisplayName] = useState('')

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    await run(async () => {
      await continueAsGuest({ registrationId, displayName })
      toast.success(`${currentLabel} will play as ${displayName.trim()}.`)
      setDisplayName('')
      onOpenChange(false)
    }, 'Could not name player.')
  }

  return (
    <EnrollmentDialog
      open={open}
      onOpenChange={onOpenChange}
      onCloseAutoFocus={onCloseAutoFocus}
      title={`Continue ${currentLabel} as a guest`}
      description="Give this entry a name to use until the player claims it by signing in with their email. The seat, history, and fee treatment stay as they are."
      input={
        <Field>
          <FieldLabel htmlFor="continue-as-guest-name">Name</FieldLabel>
          <Input
            id="continue-as-guest-name"
            value={displayName}
            onChange={(event) => setDisplayName(event.target.value)}
            placeholder="Jordan Lee"
            maxLength={ENROLLMENT_NAME_MAX_LENGTH}
            autoComplete="off"
            disabled={busy}
            required
          />
          <FieldDescription>
            {registrationOnly
              ? 'Use a display name suitable for the roster download.'
              : 'Shown on pairings and standings for this event only.'}{' '}
            Once the player claims the entry, it follows the name on their
            account.
          </FieldDescription>
        </Field>
      }
      submitLabel="Continue as guest"
      busy={busy}
      onSubmit={handleSubmit}
    />
  )
}

// The icon the roster menu and the awaiting-details list share for the action.
export const ContinueAsGuestIcon = UserPen
