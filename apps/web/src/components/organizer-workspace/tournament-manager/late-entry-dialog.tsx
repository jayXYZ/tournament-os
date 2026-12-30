import { useRef, useState } from 'react'
import { useConvex, useMutation, useQuery } from 'convex/react'
import { UserRoundPlus } from 'lucide-react'
import { mutationErrorMessage } from '@paper-pairings/core'
import { toast } from 'sonner'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import { ENROLLMENT_NAME_MAX_LENGTH } from './enrollment-dialogs'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { FunctionReturnType } from 'convex/server'
import type { FormEvent } from 'react'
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
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { useBusyAction } from '@/hooks/use-busy-action'

const roster = api.tournaments.registrations
type Preview = FunctionReturnType<typeof roster.previewLateEntry>

export function LateEntryDialog({
  tournamentId,
  fields,
  onAdmitted,
}: {
  tournamentId: Id<'tournaments'>
  fields?: Parameters<typeof useRegistrationInputs>[0]
  onAdmitted: (registrationId: Id<'tournamentRegistrations'>) => void
}) {
  const seats = useQuery(roster.getLateEntrySeats, { tournamentId })
  const convex = useConvex()
  const admit = useMutation(roster.admitLatePlayer)
  const { busy: admitting, run } = useBusyAction()
  const reviewRequest = useRef(0)
  const [reviewing, setReviewing] = useState(false)
  const busy = reviewing || admitting
  const { inputs, answers, clear } = useRegistrationInputs(fields, busy, true)
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [reason, setReason] = useState('')
  const [preview, setPreview] = useState<Preview>()
  const [changed, setChanged] = useState(false)

  if (!open && seats == null) return null

  function reset() {
    // A read can remain pending offline. Dismiss it without letting its
    // eventual response replace a different player's review.
    reviewRequest.current++
    setReviewing(false)
    setOpen(false)
    clear()
    setName('')
    setEmail('')
    setReason('')
    setPreview(undefined)
    setChanged(false)
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const player = {
      displayName: name.trim(),
      answers,
      email: email.trim() || undefined,
    }
    if (!preview) {
      const request = ++reviewRequest.current
      setReviewing(true)
      try {
        const result = await convex.query(roster.previewLateEntry, {
          tournamentId,
          player,
        })
        if (request === reviewRequest.current) setPreview(result)
      } catch (error) {
        if (request === reviewRequest.current) {
          toast.error(
            mutationErrorMessage(error, 'Could not review late entry.'),
          )
        }
      } finally {
        if (request === reviewRequest.current) setReviewing(false)
      }
      return
    }
    await run(async () => {
      const result = await admit({
        tournamentId,
        player,
        expected: preview,
        reason: reason.trim(),
      })
      if (result.kind === 'changed') {
        setPreview(result.preview)
        setChanged(true)
        setReason('')
        return
      }
      toast.success(
        `${preview.accountName ?? player.displayName} can play from round ${result.firstEligibleRound}.`,
      )
      reset()
      onAdmitted(result.registrationId)
    }, 'Could not admit player.')
  }

  const count = preview?.rounds.length ?? 0
  const gameLosses = count * (preview?.gameLossesPerRound ?? 0)
  const full = seats != null && seats <= 0
  const closed = seats == null || full
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (admitting) return
        if (next) setOpen(true)
        else reset()
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" variant="outline" disabled={closed}>
          <UserRoundPlus data-icon="inline-start" />
          Admit late player{full ? ' · Full' : ''}
        </Button>
      </DialogTrigger>
      <DialogContent
        data-sentry-block
        className="max-h-[90dvh] overflow-y-auto print:hidden"
      >
        <form className="flex min-w-0 flex-col gap-4" onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>
              {preview ? 'Review late entry' : 'Admit late player'}
            </DialogTitle>
            <DialogDescription>
              {closed
                ? 'Late entry is closed or the event is full.'
                : `${seats} ${seats === 1 ? 'seat' : 'seats'} left. Settle any fee outside the app.`}
            </DialogDescription>
          </DialogHeader>
          {preview ? (
            <>
              {changed ? (
                <p role="alert" className="font-medium">
                  The event changed. Review the updated losses and confirm
                  again.
                </p>
              ) : null}
              <div aria-live="polite" className="space-y-1">
                <p className="font-medium wrap-anywhere">
                  {preview.accountName ?? name.trim()}
                  {email.trim() ? ` · ${email.trim()}` : ''}
                </p>
                {preview.reusedRegistrationId ? (
                  <p>This will reuse a cancelled registration.</p>
                ) : null}
                {preview.accountName ? (
                  <p>Listed by the name on their account.</p>
                ) : null}
                <p>First eligible pairing in round {count + 1}</p>
                <p className="text-muted-foreground">
                  0–{count}–0 · 0 match points · {gameLosses} game{' '}
                  {gameLosses === 1 ? 'loss' : 'losses'}
                </p>
              </div>
              <ol className="divide-y border-y">
                {preview.rounds.map((round, index) => (
                  <li
                    key={round.roundId}
                    className="flex justify-between gap-2 py-2"
                  >
                    <span>
                      Round {index + 1} · {round.state}
                    </span>
                    <span className="font-medium tabular-nums">
                      Loss 0–{preview.gameLossesPerRound}
                    </span>
                  </li>
                ))}
              </ol>
              {preview.reviewDecklist ? (
                <p>
                  Missing decklist. Review it in Registrations. The player
                  deadline stays the same.
                </p>
              ) : null}
              <Field>
                <FieldLabel htmlFor="late-reason">
                  Reason for late entry
                </FieldLabel>
                <Input
                  id="late-reason"
                  required
                  maxLength={300}
                  disabled={busy}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
                <FieldDescription>
                  Visible to organizers in Activity.
                </FieldDescription>
              </Field>
            </>
          ) : (
            <>
              <Field>
                <FieldLabel htmlFor="late-name">
                  Player name for this event
                </FieldLabel>
                <Input
                  id="late-name"
                  autoComplete="off"
                  required
                  maxLength={ENROLLMENT_NAME_MAX_LENGTH}
                  disabled={busy}
                  value={name}
                  onChange={(e) => {
                    clear()
                    setName(e.target.value)
                  }}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="late-email">Email (optional)</FieldLabel>
                <Input
                  id="late-email"
                  type="email"
                  autoComplete="off"
                  maxLength={254}
                  disabled={busy}
                  value={email}
                  onChange={(e) => {
                    clear()
                    setEmail(e.target.value)
                  }}
                />
                <FieldDescription>
                  Include an email so the player can claim this entry later and
                  be listed by their own name. A name alone creates a new guest.
                </FieldDescription>
              </Field>
              {inputs}
            </>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={admitting}
              onClick={reset}
            >
              Cancel
            </Button>
            {preview ? (
              <Button
                type="button"
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  setPreview(undefined)
                  setChanged(false)
                  setReason('')
                }}
              >
                Back
              </Button>
            ) : null}
            <Button
              type="submit"
              disabled={
                busy || closed || !name.trim() || (!!preview && !reason.trim())
              }
            >
              {busy ? <Spinner /> : null}
              {preview ? 'Confirm admission' : 'Review late entry'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
