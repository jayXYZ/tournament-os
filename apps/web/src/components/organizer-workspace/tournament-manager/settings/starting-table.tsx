import { useState } from 'react'
import { useMutation } from 'convex/react'
import { toast } from 'sonner'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import type { Doc } from '@paper-pairings/backend/convex/_generated/dataModel'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { isTournamentEnded } from '@/components/tournaments'
import { useBusyAction } from '@/hooks/use-busy-action'

export function StartingTable({
  tournament,
}: {
  tournament: Doc<'tournaments'>
}) {
  const save = useMutation(api.tournaments.lifecycle.setStartingTable)
  const { busy, run } = useBusyAction()
  const current = tournament.startingTable ?? 1
  const [value, setValue] = useState(String(current))
  const table = Number(value)
  const valid = Number.isInteger(table) && table >= 1 && table <= 9999
  const disabled = busy || isTournamentEnded(tournament.lifecycle)

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        if (disabled || !valid || table === current) return
        void run(async () => {
          await save({
            tournamentId: tournament._id,
            expectedTable: current,
            table,
          })
          toast.success(`New rounds will start at table ${table}.`)
        }, 'Could not save the starting table.')
      }}
    >
      <Field>
        <FieldLabel htmlFor="starting-table">Starting table</FieldLabel>
        <FieldDescription>
          New Swiss and bracket rounds count up from here, skipping fixed
          tables. Existing rounds and meeting seats stay the same. Turn off
          automatic publication to move matches before release.
        </FieldDescription>
        <div className="flex flex-wrap gap-2">
          <Input
            id="starting-table"
            aria-invalid={!valid}
            aria-describedby={valid ? undefined : 'starting-table-error'}
            className="max-w-28"
            type="number"
            inputMode="numeric"
            min={1}
            max={9999}
            required
            disabled={disabled}
            value={value}
            onChange={(event) => setValue(event.target.value)}
          />
          <Button
            type="submit"
            disabled={disabled || !valid || table === current}
          >
            Save starting table
          </Button>
        </div>
        {!valid && (
          <p id="starting-table-error" role="alert">
            Enter a whole number from 1 to 9999.
          </p>
        )}
      </Field>
    </form>
  )
}
