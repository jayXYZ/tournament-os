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
import { usePairingsBoard } from '@/components/organizer-workspace/tournament-manager/use-pairings-board'

export function StartingTable({
  tournament,
}: {
  tournament: Doc<'tournaments'>
}) {
  const save = useMutation(api.tournaments.lifecycle.setStartingTable)
  const { busy, run } = useBusyAction()
  // A convention event with no number starts after the tables in use.
  const automatic = tournament.conventionId !== undefined
  const saved = tournament.startingTable ?? null
  const current = saved ?? (automatic ? null : 1)
  const [value, setValue] = useState(String(current ?? ''))
  const table = automatic && value === '' ? null : Number(value)
  const valid =
    table === null || (Number.isInteger(table) && table >= 1 && table <= 9999)
  const disabled = busy || isTournamentEnded(tournament.lifecycle)
  const board = usePairingsBoard(
    automatic && saved === null ? tournament.publicCode : null,
  )

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        if (disabled || !valid || table === current) return
        void run(async () => {
          await save({
            tournamentId: tournament._id,
            expectedTable: saved,
            // A standalone event back at 1 stays automatic if it later
            // joins a convention.
            table: !automatic && table === 1 ? null : table,
          })
          toast.success(
            table === null
              ? 'The starting table is automatic.'
              : `New rounds will start at table ${table}.`,
          )
        }, 'Could not save the starting table.')
      }}
    >
      <Field>
        <FieldLabel htmlFor="starting-table">Starting table</FieldLabel>
        <FieldDescription>
          New rounds and player meetings count up from here. Rounds skip fixed
          tables. Existing rounds and meeting seats stay the same. Turn off
          automatic publication to move matches before release.
          {automatic &&
            ' Leave blank to use the first free run of tables that fits this event, around other running events at this convention. The number is set when the player meeting or first round starts.'}
        </FieldDescription>
        <div className="flex flex-wrap gap-2">
          <Input
            id="starting-table"
            aria-invalid={!valid}
            aria-describedby={valid ? undefined : 'starting-table-error'}
            className="max-w-32"
            type="number"
            inputMode="numeric"
            min={1}
            max={9999}
            required={!automatic}
            placeholder={
              !automatic
                ? undefined
                : board?.nextStartingTable
                  ? `Auto (${board.nextStartingTable})`
                  : 'Auto'
            }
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
