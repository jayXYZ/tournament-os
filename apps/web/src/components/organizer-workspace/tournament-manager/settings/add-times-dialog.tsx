import { useState } from 'react'
import { useMutation } from 'convex/react'
import { CalendarPlus, Plus, X } from 'lucide-react'
import { toast } from 'sonner'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import type { Doc } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { FormEvent } from 'react'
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
import { FieldLegend, FieldSet } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { useBusyAction } from '@/hooks/use-busy-action'
import {
  formatWallTime,
  parseWallTime,
  venueInput,
  venueTimestamp,
} from '@/lib/venue-time'

// The time that keeps the gap between the last two, or none to keep.
export function followingTime(times: Array<string>) {
  // Undefined while a field is empty or its year is still being typed.
  const [previous, last] = times.slice(-2).map(parseWallTime)
  if (previous === undefined || last === undefined || previous >= last)
    return ''
  return formatWallTime(last + (last - previous))
}

export function AddTimesDialog({
  tournament,
  loading,
  starts,
}: {
  tournament: Doc<'tournaments'>
  // The other sessions aren't known yet.
  loading: boolean
  // When the event's other sessions start.
  starts: Array<number>
}) {
  const addTimes = useMutation(api.series.addTimes)
  const { busy, run } = useBusyAction()
  const [open, setOpen] = useState(false)
  const [times, setTimes] = useState<Array<string>>([])
  const { timeZone } = tournament
  const scheduled = [...new Set([tournament.startDate, ...starts])]
    .sort((a, b) => a - b)
    .map((start) => venueInput(start, timeZone))

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    await run(async () => {
      await addTimes({
        tournamentId: tournament._id,
        startDates: times.map((time) => venueTimestamp(time, timeZone)),
      })
      setOpen(false)
      toast.success(
        times.length === 1
          ? 'Session added.'
          : `${times.length} sessions added.`,
      )
    }, 'Could not add start times.')
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (busy || (next && loading)) return
        if (next) setTimes([followingTime(scheduled)])
        setOpen(next)
      }}
    >
      <DialogTrigger asChild>
        {/* Not disabled, so it can take focus back from the dialog. */}
        <Button
          type="button"
          variant="outline"
          aria-disabled={loading}
          className="self-start aria-disabled:opacity-50"
        >
          <CalendarPlus data-icon="inline-start" />
          Add start times
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>Add start times</DialogTitle>
            <DialogDescription>
              Each time is a new session with this one’s settings.{' '}
              {tournament.lifecycle === 'setup'
                ? 'Publishing any session publishes them all.'
                : tournament.lifecycle === 'upcoming' &&
                    tournament.registration === 'closed'
                  ? tournament.registrationOpensAt === undefined
                    ? 'Registration starts closed, like this one’s, until you open it.'
                    : 'Registration opens at the same time as this one’s.'
                  : 'Registration opens as soon as you add it.'}{' '}
              {tournament.registrationClosesAt === undefined
                ? ''
                : 'Registration closes as long before each start as this one’s does, unless that time has passed. '}
              Later changes to this session won’t reach the others.
            </DialogDescription>
          </DialogHeader>
          <FieldSet disabled={busy}>
            <FieldLegend variant="label">Start times ({timeZone})</FieldLegend>
            {times.map((time, index) => (
              <div key={index} className="flex items-center gap-2">
                <Input
                  type="datetime-local"
                  aria-label={`Start time ${index + 1}`}
                  value={time}
                  onChange={(event) =>
                    setTimes(
                      times.map((value, other) =>
                        other === index ? event.target.value : value,
                      ),
                    )
                  }
                  required
                />
                {times.length > 1 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove start time ${index + 1}`}
                    onClick={() =>
                      setTimes(times.filter((_, other) => other !== index))
                    }
                  >
                    <X />
                  </Button>
                )}
              </div>
            ))}
            <Button
              type="button"
              variant="ghost"
              className="self-start"
              onClick={() =>
                setTimes([...times, followingTime([...scheduled, ...times])])
              }
            >
              <Plus data-icon="inline-start" />
              Another time
            </Button>
          </FieldSet>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => setOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy && <Spinner data-icon="inline-start" />}
              Add {times.length === 1 ? 'session' : `${times.length} sessions`}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
