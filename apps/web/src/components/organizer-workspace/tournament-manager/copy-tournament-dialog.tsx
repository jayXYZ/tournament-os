import { useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { useMutation, useQuery } from 'convex/react'
import { Copy } from 'lucide-react'
import { toast } from 'sonner'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { formatVenue } from '@paper-pairings/shared'
import { formatOnDemandHours } from '@paper-pairings/shared/event-start'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { FunctionReturnType } from 'convex/server'
import type { FormEvent } from 'react'
import { OnDemandHoursFields } from '@/components/tournaments'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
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
import { formatCents } from '@/lib/money'
import {
  addDays,
  daysBetween,
  hoursWallTimes,
  inFieldRange,
  parseWallTime,
  venueHours,
  wallTimeAt,
} from '@/lib/venue-time'

const lifecycle = api.tournaments.lifecycle
type Preview = FunctionReturnType<typeof lifecycle.previewTournamentCopy>
type Props = { tournamentId: Id<'tournaments'> }
type CopyArgs = {
  revision: string
  date?: string
  hours?: { opensAt: string; closesAt: string }
  decklistDeadline: string | null
  refundDeadline: string | null
  registrationClosesAt: string | null
}
type CopyFormProps = {
  preview: Preview
  busy: boolean
  onSubmit: (args: CopyArgs) => Promise<void>
}

export function CopyTournamentDialog({ tournamentId }: Props) {
  const [open, setOpen] = useState(false)
  const { busy, run } = useBusyAction()
  const preview = useQuery(
    lifecycle.previewTournamentCopy,
    open ? { tournamentId } : 'skip',
  )
  const clone = useMutation(lifecycle.cloneTournament)
  const navigate = useNavigate()
  const submit = (args: CopyArgs) =>
    run(async () => {
      const { publicCode } = await clone({ tournamentId, ...args })
      setOpen(false)
      toast.success('Draft created.')
      try {
        await navigate({
          to: '/admin/tournaments/$tournamentId/settings',
          params: { tournamentId: publicCode },
        })
      } catch {
        toast.error('Open the new draft from your tournament list.')
      }
    }, 'Could not copy event.')
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) setOpen(next)
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" variant="outline">
          <Copy data-icon="inline-start" />
          Copy event
        </Button>
      </DialogTrigger>
      <DialogContent
        showCloseButton={!busy}
        className="max-h-[calc(100svh-2rem)] overflow-y-auto"
      >
        <DialogHeader>
          <DialogTitle>Copy event</DialogTitle>
          <DialogDescription>
            {preview?.format === 'registration only'
              ? 'Create a free registration-only draft with the same name, local time, venue, capacity, visibility, invitation, waitlist and registration settings. The roster, event description, invitations and activity stay with the original.'
              : 'Create an unpublished draft with the same settings and phases. Players, payments and results stay with the original.'}
          </DialogDescription>
        </DialogHeader>
        {preview && !asWallTime(preview.start) ? (
          <p role="alert">
            The source start is outside the supported date range. Choose an
            event with a start year from 0001 to 9999.
          </p>
        ) : preview?.onDemand ? (
          <OnDemandCopyForm preview={preview} busy={busy} onSubmit={submit} />
        ) : preview ? (
          <CopyForm preview={preview} busy={busy} onSubmit={submit} />
        ) : (
          <Spinner />
        )}
      </DialogContent>
    </Dialog>
  )
}

// Keep calendar arithmetic independent of the organizer's system zone. The
// server resolves these local values against the saved event zone at submit.
function isPastStart(start: string, zone: string) {
  try {
    return parseWallTime(start)! < wallTimeAt(Date.now(), zone)
  } catch {
    // A browser with older zone data may not recognize a new IANA zone.
    // The server still resolves the schedule using its own zone database.
    return false
  }
}

// An empty field explicitly clears a deadline. A date the input or
// server cannot represent must never be mistaken for that choice.
function asWallTime(value: string | null, days = 0) {
  if (!value) return null
  const wall = parseWallTime(value)
  if (wall === undefined) return undefined
  const moved = new Date(wall)
  moved.setUTCDate(moved.getUTCDate() + days)
  return inFieldRange(moved.getTime())
    ? moved.toISOString().slice(0, -1)
    : undefined
}

function SourceSummary({ source, when }: { source: Preview; when: string }) {
  return (
    <div className="grid gap-1 text-sm">
      <strong className="wrap-anywhere">{source.name}</strong>
      <span>
        {when} · {source.visibility} ·{' '}
        {source.entryFeeCents ? formatCents(source.entryFeeCents) : 'Free'}
        {source.isTestEvent && ' · Test event'}
      </span>
      {source.format !== 'registration only' && (
        <span>
          Starting table{' '}
          {source.startingTable ?? (source.conventionId ? 'automatic' : 1)}.
          Fixed requests and table moves stay with the original.
        </span>
      )}
      {source.registrationFields && (
        <span>
          Publisher ID {source.registrationFields.publisher} · Eligibility{' '}
          {source.registrationFields.eligibility}. The copy excludes answers and
          sharing choices.
        </span>
      )}
      {source.venue && <span>{formatVenue(source.venue)}</span>}
      {source.conventionId && <span>Stays in the same convention.</span>}
      {source.repeats && (
        <span>Keeps running, opening another session each time one fills.</span>
      )}
    </div>
  )
}

// The copy waits for its own field on another day, or later the same one, and
// has no deadlines.
function OnDemandCopyForm({ preview, busy, onSubmit }: CopyFormProps) {
  const [source] = useState(preview)
  const { timeZone } = source
  // The next day of a convention, or the same day next week.
  const [hours, setHours] = useState(() => {
    const original = venueHours(source.onDemand!, timeZone)
    return {
      ...original,
      day: addDays(original.day, source.conventionId ? 1 : 7),
    }
  })
  const stale = source.revision !== preview.revision
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        if (busy || stale || !event.currentTarget.reportValidity()) return
        const wall = hoursWallTimes(hours)
        if (!wall) return
        void onSubmit({
          revision: source.revision,
          hours: {
            opensAt: `${wall.opensAt}:00.000`,
            closesAt: `${wall.closesAt}:00.000`,
          },
          decklistDeadline: null,
          refundDeadline: null,
          registrationClosesAt: null,
        })
      }}
      className="flex flex-col gap-4"
    >
      <SourceSummary
        source={source}
        when={`On demand · ${formatOnDemandHours(source.onDemand!, timeZone, 'short')}`}
      />
      <OnDemandHoursFields
        idPrefix="copy"
        disabled={busy}
        value={hours}
        onChange={setHours}
      />
      <FieldDescription id="copy-zone-note">
        In {timeZone}. The copy also starts when it fills. It has no decklist
        deadline.
      </FieldDescription>
      <CopyFooter busy={busy} stale={stale} disabled={busy || stale} />
    </form>
  )
}

function CopyFooter({
  busy,
  stale,
  disabled,
}: {
  busy: boolean
  stale: boolean
  disabled: boolean
}) {
  return (
    <>
      {stale && (
        <p role="alert">
          The source settings changed. Reopen this dialog to review them.
        </p>
      )}
      <DialogFooter>
        <Button type="submit" disabled={disabled}>
          {busy && <Spinner />}Create draft
        </Button>
      </DialogFooter>
    </>
  )
}

function CopyForm({ preview, busy, onSubmit }: CopyFormProps) {
  const [source] = useState(preview)
  const [original, startTime] = source.start.split('T')
  const [date, setDate] = useState(() => addDays(original, 7))
  const [decklist, setDecklist] = useState<string>()
  const [refund, setRefund] = useState<string>()
  const [closes, setCloses] = useState<string>()
  const [reviewed, setReviewed] = useState(false)
  const deadlines =
    source.decklistRequired ||
    source.entryFeeCents !== undefined ||
    source.registrationClosesAt !== null
  const stale = source.revision !== preview.revision
  const validDate = parseWallTime(date) !== undefined && date !== original
  const inPast =
    validDate && isPastStart(`${date}T${startTime}`, source.timeZone)
  const days = validDate ? daysBetween(original, date) : 0
  const decklistDeadline =
    decklist === undefined
      ? asWallTime(source.decklistDeadline, days)
      : asWallTime(decklist)
  const refundDeadline =
    refund === undefined
      ? asWallTime(source.refundDeadline, days)
      : asWallTime(refund)
  const registrationClosesAt =
    closes === undefined
      ? asWallTime(source.registrationClosesAt, days)
      : asWallTime(closes)
  const invalidDeadline =
    decklistDeadline === undefined ||
    refundDeadline === undefined ||
    registrationClosesAt === undefined
  const disabled =
    busy || stale || !validDate || invalidDeadline || (deadlines && !reviewed)

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    // A partially entered datetime can have an empty value with badInput set.
    if (disabled || !event.currentTarget.reportValidity()) return
    void onSubmit({
      revision: source.revision,
      date,
      decklistDeadline,
      refundDeadline,
      registrationClosesAt,
    })
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <SourceSummary source={source} when={original} />
      <Field>
        <FieldLabel htmlFor="copy-date">New date</FieldLabel>
        <Input
          id="copy-date"
          type="date"
          required
          max="9999-12-31"
          disabled={busy}
          value={date}
          onChange={(event) => {
            setDate(event.target.value)
            setDecklist(undefined)
            setRefund(undefined)
            setCloses(undefined)
            setReviewed(false)
          }}
        />
        <FieldDescription>
          Starts at {/* Seconds show only when the start has them. */}
          {startTime.replace(/(:00)?\.000$/, '')} in {source.timeZone}. All
          times use this zone.
        </FieldDescription>
        {inPast && (
          <p role="status">
            This start time is in the past in {source.timeZone}.
          </p>
        )}
        {!validDate && (
          <p role="alert">Enter a valid date different from the original.</p>
        )}
      </Field>
      {deadlines && validDate && (
        <>
          <p className="text-muted-foreground">
            Changing the date resets deadlines to the same local times relative
            to the event day. Edit or clear them below.
          </p>
          {source.registrationClosesAt !== null && (
            <Field>
              <FieldLabel htmlFor="copy-registration-closes">
                Registration closes
              </FieldLabel>
              <Input
                id="copy-registration-closes"
                aria-invalid={registrationClosesAt === undefined}
                type="datetime-local"
                max="9999-12-31T23:59:59.999"
                step="any"
                disabled={busy}
                value={closes ?? registrationClosesAt ?? ''}
                onChange={(event) => {
                  setCloses(event.target.value)
                  setReviewed(false)
                }}
              />
              <FieldDescription>
                Leave blank to keep it open until play starts or you close it.
              </FieldDescription>
            </Field>
          )}
          {source.decklistRequired && (
            <Field>
              <FieldLabel htmlFor="copy-decklist">Decklist deadline</FieldLabel>
              <Input
                id="copy-decklist"
                aria-invalid={decklistDeadline === undefined}
                type="datetime-local"
                max="9999-12-31T23:59:59.999"
                disabled={busy}
                value={decklist ?? decklistDeadline ?? ''}
                onChange={(event) => {
                  setDecklist(event.target.value)
                  setReviewed(false)
                }}
              />
              <FieldDescription>
                Leave blank to accept lists until round one is paired.
              </FieldDescription>
            </Field>
          )}
          {source.entryFeeCents !== undefined && (
            <Field>
              <FieldLabel htmlFor="copy-refund">Refund deadline</FieldLabel>
              <Input
                id="copy-refund"
                aria-invalid={refundDeadline === undefined}
                type="datetime-local"
                max="9999-12-31T23:59:59.999"
                step="any"
                disabled={busy}
                value={refund ?? refundDeadline ?? ''}
                onChange={(event) => {
                  setRefund(event.target.value)
                  setReviewed(false)
                }}
              />
              <FieldDescription>
                Leave blank for refunds until the event starts.
              </FieldDescription>
            </Field>
          )}
          {invalidDeadline && (
            <div role="alert" className="flex flex-col gap-2">
              Enter a valid deadline with a year from 0001 to 9999, or clear the
              invalid deadlines.
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  if (decklistDeadline === undefined) setDecklist('')
                  if (refundDeadline === undefined) setRefund('')
                  if (registrationClosesAt === undefined) setCloses('')
                  setReviewed(false)
                }}
              >
                Clear invalid deadlines
              </Button>
            </div>
          )}
          <Field orientation="horizontal">
            <Checkbox
              id="copy-reviewed"
              disabled={busy}
              checked={reviewed}
              onCheckedChange={(checked) => setReviewed(checked === true)}
            />
            <FieldLabel htmlFor="copy-reviewed">
              I reviewed the deadlines for this date.
            </FieldLabel>
          </Field>
        </>
      )}
      <CopyFooter busy={busy} stale={stale} disabled={disabled} />
    </form>
  )
}
