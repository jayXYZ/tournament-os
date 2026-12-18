import { useId, useState } from 'react'
import { useMutation } from 'convex/react'
import { ArrowLeftRight } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import { mutationErrorMessage } from '@paper-pairings/core'
import { toScoreSlip } from './pairing-row'
import type { PairingRow } from './pairing-row'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import { ScoreSlipPlayers } from '@/components/shared/score-slip'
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
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'

type Props = {
  roundId: Id<'tournamentRounds'>
  revision: number
  pairings: Array<PairingRow>
}

export function ChangeTableDialog(props: Props) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) setOpen(next)
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" variant="outline">
          <ArrowLeftRight data-icon="inline-start" />
          Change table
        </Button>
      </DialogTrigger>
      {open && (
        <ChangeTableForm
          {...props}
          busy={busy}
          setBusy={setBusy}
          close={() => setOpen(false)}
        />
      )}
    </Dialog>
  )
}

function ChangeTableForm({
  roundId,
  revision,
  pairings,
  close,
  busy,
  setBusy,
}: Props & {
  close: () => void
  busy: boolean
  setBusy: (busy: boolean) => void
}) {
  const save = useMutation(api.tournaments.rounds.changeTable)
  const [expectedRevision] = useState(revision)
  const [current, setCurrent] = useState('')
  const [target, setTarget] = useState('')
  const [error, setError] = useState('')
  const from = Number(current)
  const to = Number(target)
  const source = pairings.find((row) => row.match.tableNumber === from)
  const destination = pairings.find((row) => row.match.tableNumber === to)
  const stale = expectedRevision !== revision
  function validate() {
    if (stale)
      return 'Pairings changed. Reopen this dialog to review the tables.'
    for (const value of [current, target]) {
      if (!value) continue
      const number = Number(value)
      if (!Number.isInteger(number) || number < 1 || number > 9999)
        return 'Enter whole numbers from 1 to 9999.'
    }
    if (current && !source) return 'Choose a numbered match in this round.'
    if (current && from === to) return 'Choose a different destination table.'
    for (const row of [source, destination]) {
      if (row && row.match.matchStatus !== 'upcoming')
        return `Table ${row.match.tableNumber} has a result or award and cannot move.`
    }
    return null
  }
  const refusal = validate()

  async function submit() {
    if (!source || !target || busy || refusal) return
    setError('')
    setBusy(true)
    try {
      await save({
        roundId,
        matchId: source.match._id,
        from,
        to,
        expectedRevision,
        expectedOccupant: destination?.match._id ?? null,
      })
      toast.success(
        destination
          ? `Swapped tables ${from} and ${to}.`
          : `Moved table ${from} to ${to}.`,
        {
          description: 'Replace printed sheets and slips before release.',
        },
      )
      close()
    } catch (cause) {
      setError(mutationErrorMessage(cause, 'Could not change tables.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <DialogContent
      data-sentry-block
      className="max-h-[90dvh] grid-cols-1 overflow-y-auto print:hidden"
    >
      <DialogHeader>
        <DialogTitle>Change table</DialogTitle>
        <DialogDescription>
          Move an unscored match or swap two matches. Opponents and bracket
          seats stay together. Fixed tables, byes and awards cannot move.
          Players see the final tables at release.
        </DialogDescription>
      </DialogHeader>
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <TableField
          label="Current table"
          value={current}
          row={source}
          disabled={busy || stale}
          onChange={(value) => {
            setError('')
            setCurrent(value)
          }}
        />
        <TableField
          label="Destination table"
          value={target}
          row={destination}
          disabled={busy || stale}
          free={!!target && !refusal && !destination}
          onChange={(value) => {
            setError('')
            setTarget(value)
          }}
        />
        {(refusal || error) && !busy && (
          <p role="alert" className="text-sm text-destructive">
            {refusal ?? error}
          </p>
        )}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={close}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={busy || !!refusal || !source || !target}
          >
            {destination ? 'Swap tables' : 'Move match'}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  )
}

function TableField({
  label,
  value,
  row,
  disabled,
  free,
  onChange,
}: {
  label: string
  value: string
  row?: PairingRow
  disabled: boolean
  free?: boolean
  onChange: (value: string) => void
}) {
  const id = useId()
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        id={id}
        type="number"
        inputMode="numeric"
        required
        min={1}
        max={9999}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      />
      <div className="wrap-anywhere text-sm" aria-live="polite">
        {row && <ScoreSlipPlayers row={toScoreSlip(row)} layout="inline" />}
        {free && 'Free in this round'}
      </div>
    </Field>
  )
}
