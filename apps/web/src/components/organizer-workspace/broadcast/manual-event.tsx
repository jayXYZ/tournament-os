import { useState } from 'react'
import { useMutation } from 'convex/react'
import { Minus, Pause, Play, Plus } from 'lucide-react'
import { toast } from 'sonner'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { useRoundTimer } from '@paper-pairings/core'
import { bestOfOptions } from '@paper-pairings/shared/match-structure'
import {
  DEFAULT_ROUND_DURATION_MS,
  MAX_ROUND_DURATION_MS,
  MIN_ROUND_DURATION_MS,
  durationMsToMinutes,
  isValidRoundDurationMs,
  minutesToDurationMs,
} from '@paper-pairings/shared/timer-utils'
import type { FormEvent } from 'react'
import type { FunctionArgs } from 'convex/server'
import type { Desk } from './desk'
import type { ManagedBroadcast } from './managed-broadcast'
import { ConfirmActionDialog } from '@/components/shared/confirm-action-dialog'
import { Button } from '@/components/ui/button'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useBusyAction } from '@/hooks/use-busy-action'
import { cn } from '@/lib/utils'

type Props = {
  broadcastId: ManagedBroadcast['broadcastId']
  event: NonNullable<Desk['manualEvent']>
}

// Stands in for an event that is not run here: its name, round and clock.
export function ManualEvent({
  broadcastId,
  event,
  offline,
}: Props & { offline: boolean }) {
  return (
    <section
      aria-label="Event details"
      className="flex flex-col gap-4 rounded-lg border border-border p-4"
    >
      <div>
        <h2 className="text-sm font-semibold">Event details</h2>
        <p className="text-sm text-muted-foreground">
          For an event you run somewhere else. Type its details here and its
          matches below. Standings, the bracket and decks need an event from
          here.
        </p>
      </div>
      <Details broadcastId={broadcastId} event={event} />
      <Clock broadcastId={broadcastId} event={event} offline={offline} />
    </section>
  )
}

type Edits = Partial<Omit<Props['event'], 'timer'>>

// What was typed, except where it says the same as `values`.
const without = (edits: Edits, values: Edits) =>
  Object.fromEntries(
    Object.entries(edits)
      .map(([key, value]) => [
        key,
        typeof value === 'string' ? value.trim() : value,
      ])
      .filter(([key, value]) => value !== values[key as keyof Edits]),
  ) as Edits

function Details({ broadcastId, event }: Props) {
  const save = useMutation(api.broadcasts.desk.setManualEvent)
  const saved = {
    name: event.name,
    round: event.round,
    bestOf: event.bestOf,
  }
  // Only what this producer typed. The rest follows whoever else saves. The
  // fields are locked while saving, so an edit is never about an older value.
  const [edits, setEdits] = useState<Edits>({})
  const [seen, setSeen] = useState(saved)
  const { busy, run } = useBusyAction()
  // When someone else saves, a field that was put back, or only had a space
  // added, takes their value. Sent later, it would undo it.
  if (Object.keys(without(saved, seen)).length > 0) {
    setSeen(saved)
    setEdits(without(edits, seen))
  }
  const entered = { ...saved, ...edits }
  const changes = without(edits, saved)

  function submit(submitted: FormEvent) {
    submitted.preventDefault()
    void run(async () => {
      await save({ broadcastId, ...changes })
      setEdits({})
      toast.success('Event details saved')
    }, 'Could not save the event details.')
  }

  return (
    <form
      onSubmit={submit}
      className="grid items-end gap-3 sm:grid-cols-[2fr_1fr_auto_auto]"
    >
      <Field>
        <FieldLabel htmlFor="manual-event-name">Event name</FieldLabel>
        <Input
          id="manual-event-name"
          maxLength={80}
          readOnly={busy}
          value={entered.name}
          onChange={({ target }) => setEdits({ ...edits, name: target.value })}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor="manual-event-round">Round</FieldLabel>
        <Input
          id="manual-event-round"
          maxLength={80}
          placeholder="Round 1"
          readOnly={busy}
          value={entered.round}
          onChange={({ target }) => setEdits({ ...edits, round: target.value })}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor="manual-event-best-of">Match length</FieldLabel>
        <Select
          disabled={busy}
          value={String(entered.bestOf)}
          onValueChange={(value) => {
            const bestOf = bestOfOptions.find(
              (option) => String(option) === value,
            )
            if (bestOf) setEdits({ ...edits, bestOf })
          }}
        >
          <SelectTrigger id="manual-event-best-of" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {bestOfOptions.map((option) => (
              <SelectItem key={option} value={String(option)}>
                Best of {option}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Button
        type="submit"
        variant="outline"
        disabled={busy || Object.keys(changes).length === 0}
      >
        Save details
      </Button>
    </form>
  )
}

function Clock({
  broadcastId,
  event: { timer },
  offline,
}: Props & { offline: boolean }) {
  const change = useMutation(api.broadcasts.desk.changeManualClock)
  const { formatted, remainingMs } = useRoundTimer(timer)
  const [minutes, setMinutes] = useState(
    String(durationMsToMinutes(DEFAULT_ROUND_DURATION_MS)),
  )
  const { busy, run } = useBusyAction()
  const durationMs = minutesToDurationMs(Number(minutes))
  const press = (
    action: FunctionArgs<
      typeof api.broadcasts.desk.changeManualClock
    >['action'],
  ) =>
    void run(
      () => change({ broadcastId, action }),
      'Could not change the clock.',
    )

  if (!timer)
    return (
      <form
        className="flex items-end gap-2"
        onSubmit={(submitted) => {
          submitted.preventDefault()
          press({ kind: 'start', durationMs })
        }}
      >
        <Field className="w-32">
          <FieldLabel htmlFor="manual-clock-minutes">Clock minutes</FieldLabel>
          <Input
            id="manual-clock-minutes"
            type="number"
            inputMode="numeric"
            min={durationMsToMinutes(MIN_ROUND_DURATION_MS)}
            max={durationMsToMinutes(MAX_ROUND_DURATION_MS)}
            value={minutes}
            onChange={({ target }) => setMinutes(target.value)}
          />
        </Field>
        <Button
          type="submit"
          variant="outline"
          disabled={
            busy ||
            !Number.isInteger(Number(minutes)) ||
            !isValidRoundDurationMs(durationMs)
          }
        >
          <Play data-icon="inline-start" />
          Start clock
        </Button>
      </form>
    )
  const { startedAt } = timer
  return (
    <div className="flex flex-wrap items-center gap-2">
      <p
        className={cn(
          'mr-2 text-3xl font-semibold tabular-nums',
          remainingMs < 0 && 'text-destructive',
        )}
      >
        {formatted}
      </p>
      {timer.kind === 'running' ? (
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => press({ kind: 'pause', startedAt })}
        >
          <Pause data-icon="inline-start" />
          Pause clock
        </Button>
      ) : (
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => press({ kind: 'resume', startedAt })}
        >
          <Play data-icon="inline-start" />
          Resume clock
        </Button>
      )}
      {[-1, 1].map((amount) => (
        <Button
          key={amount}
          type="button"
          variant="outline"
          aria-label={amount > 0 ? 'Add a minute' : 'Take off a minute'}
          disabled={busy}
          onClick={() =>
            press({
              kind: 'adjust',
              startedAt,
              deltaMs: minutesToDurationMs(amount),
            })
          }
        >
          {amount > 0 ? <Plus /> : <Minus />}1 min
        </Button>
      ))}
      <ConfirmActionDialog
        // Closes if another producer changes the clock, or offline.
        key={`${startedAt}-${offline}`}
        trigger={
          <Button type="button" variant="ghost" disabled={busy}>
            Remove clock
          </Button>
        }
        title="Remove the clock?"
        description="It disappears from the overlays. You can start a new one."
        actionLabel="Remove clock"
        onConfirm={async () => {
          await change({ broadcastId, action: { kind: 'clear', startedAt } })
        }}
        failureMessage="Could not remove the clock."
      />
    </div>
  )
}
