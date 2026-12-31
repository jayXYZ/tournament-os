import { useState } from 'react'
import { useMutation, useQuery } from 'convex/react'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import type {
  Doc,
  Id,
} from '@paper-pairings/backend/convex/_generated/dataModel'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog'
import { ConfirmActionDialog } from '@/components/shared/confirm-action-dialog'
import { useBusyAction } from '@/hooks/use-busy-action'

type Fields = Doc<'tournaments'>['registrationFields']
type Answers = Doc<'registrationAnswers'>['answers']
type Entry = Id<'tournamentRegistrations'>
const privacy = api.tournaments.registrationFields

export function useRegistrationInputs(
  fields: Fields,
  busy: boolean,
  staff = false,
  revision?: string,
) {
  const [answers, setAnswers] = useState<Answers>()
  // A live update can skip directly from one open form to the next.
  const [previous, setPrevious] = useState(revision)
  if (previous !== revision) {
    setPrevious(revision)
    setAnswers(undefined)
  }
  const clear = () => setAnswers(undefined)
  const inputs = fields ? (
    <fieldset
      disabled={busy}
      data-sentry-block
      className="grid w-full gap-3 text-sm print:hidden"
    >
      <legend className="mb-1 font-medium">Event registration details</legend>
      <p className="text-muted-foreground">
        {staff
          ? 'Enter only details supplied by the player. This does not grant sharing permission.'
          : 'For entry checks only. After registering you can share these answers with organization owners or delete them.'}{' '}
        Private by default. Deleted at event close, with a one-year maximum and
        earlier cleanup for overdue events. Leave out birthdates and documents.
      </p>
      {fields.publisher !== 'off' && (
        <label className="grid gap-1">
          Publisher ID ({fields.publisher})
          <Input
            autoComplete="off"
            spellCheck={false}
            maxLength={32}
            required={fields.publisher === 'required'}
            value={answers?.publisherId ?? ''}
            onChange={(e) =>
              setAnswers({
                ...answers,
                publisherId: e.target.value || undefined,
              })
            }
          />
          <span className="text-muted-foreground">
            3–32 letters, digits or hyphens
          </span>
        </label>
      )}
      {fields.eligibility !== 'off' && (
        <label className="flex items-start gap-2">
          <input
            type="checkbox"
            className="mt-1"
            required={fields.eligibility === 'required'}
            checked={answers?.eligible ?? false}
            onChange={(e) =>
              setAnswers({
                ...answers,
                eligible: e.target.checked || undefined,
              })
            }
          />
          {staff ? 'The player confirms they meet' : 'I meet'} this event’s
          published eligibility rules ({fields.eligibility})
        </label>
      )}
    </fieldset>
  ) : null
  if (!fields && answers) clear()
  return {
    inputs,
    clear,
    answers:
      fields && answers
        ? { ...answers, publisherId: answers.publisherId?.trim() || undefined }
        : undefined,
  }
}

function AnswerSummary({ answers }: { answers: Answers }) {
  return (
    <div className="grid gap-1 text-sm">
      {answers.publisherId && (
        <p className="break-all">Publisher ID · {answers.publisherId}</p>
      )}
      {answers.eligible && <p>Eligibility confirmed</p>}
    </div>
  )
}

export function MyRegistrationDetails({
  registrationId,
}: {
  registrationId: Entry
}) {
  const record = useQuery(privacy.mine, { registrationId })
  const decide = useMutation(privacy.decide)
  const { busy, run } = useBusyAction()
  if (!record) return null
  const { answerId, revision, shared, answers } = record
  const version = { registrationId, answerId, revision }
  return (
    <details
      key={answerId}
      data-sentry-block
      className="w-full text-sm print:hidden"
    >
      <summary className="cursor-pointer font-medium">
        My registration details ·{' '}
        {shared ? 'Shared with organization owners' : 'Private'}
      </summary>
      <div className="mt-3 grid gap-3">
        <AnswerSummary answers={answers} />
        <p className="text-muted-foreground">
          Only active owners of this organization can review shared answers for
          this event. No publisher receives them. Deletion is permanent and
          keeps your entry and payment unchanged.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() =>
              void run(
                () =>
                  decide({
                    ...version,
                    decision: shared ? 'withdraw' : 'share',
                  }),
                'Could not change sharing.',
              )
            }
          >
            {shared ? 'Stop sharing' : 'Share with organization owners'}
          </Button>
          <ConfirmActionDialog
            key={revision}
            destructive
            trigger={
              <Button type="button" disabled={busy} variant="outline">
                Delete answers
              </Button>
            }
            title="Delete registration answers?"
            description="This permanently removes the answers and ends sharing. Your entry stays in place."
            actionLabel="Delete answers"
            failureMessage="Could not delete answers."
            onConfirm={async () => {
              await decide({ ...version, decision: 'delete' })
            }}
          />
        </div>
      </div>
    </details>
  )
}

export function SharedRegistrationDetails({
  registrationId,
  name,
  close,
}: {
  registrationId: Entry
  name: string
  close: () => void
}) {
  const answers = useQuery(privacy.shared, { registrationId })
  const token = useQuery(privacy.removable, { registrationId })
  const remove = useMutation(privacy.removeStaffAnswers)
  return (
    <Dialog open onOpenChange={close}>
      <DialogContent data-sentry-block className="print:hidden">
        <DialogTitle>Registration details for {name}</DialogTitle>
        <DialogDescription>
          Organization owners can review details shared for this event only.
        </DialogDescription>
        {answers === undefined ? (
          'Checking access…'
        ) : answers ? (
          <AnswerSummary answers={answers} />
        ) : (
          <p>No shared details available to you.</p>
        )}
        {token && (
          <ConfirmActionDialog
            key={token}
            destructive
            trigger={
              <Button variant="outline" type="button">
                Delete staff-entered answers
              </Button>
            }
            title="Delete staff-entered answers?"
            description="Use this when the player requests deletion. This removes any remaining staff-entered answers without changing entry or payment."
            actionLabel="Delete answers"
            failureMessage="Could not remove answers."
            onConfirm={async () => {
              await remove({ registrationId, token })
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}
