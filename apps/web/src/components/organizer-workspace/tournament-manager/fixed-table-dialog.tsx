import { useId, useState } from 'react'
import { useMutation } from 'convex/react'
import { toast } from 'sonner'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import { mutationErrorMessage } from '@paper-pairings/core'
import { useFixedTableNotices } from './fixed-table-notices'
import type { Doc } from '@paper-pairings/backend/convex/_generated/dataModel'
import { decklistTag } from '@/components/shared/decklist-window'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'

export function FixedTableDialog({
  registration,
  name,
  close,
  restoreFocus,
  clearOnly = false,
}: {
  registration: Doc<'tournamentRegistrations'>
  name: string
  close: () => void
  restoreFocus: () => void
  clearOnly?: boolean
}) {
  const notices = useFixedTableNotices()
  const save = useMutation(api.tournaments.registrations.setFixedTable)
  const id = useId()
  const [expectedTable] = useState(registration.fixedTable ?? null)
  const [value, setValue] = useState(expectedTable?.toString() ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // The subscription can reflect our own save before its promise resolves.
  const stale = !busy && (registration.fixedTable ?? null) !== expectedTable

  async function submit(table: number | null) {
    if (busy || stale) return
    setBusy(true)
    setError('')
    try {
      const moved = await save({
        registrationId: registration._id,
        expectedTable,
        table,
      })
      notices?.report(null)
      if (!clearOnly && expectedTable !== null)
        notices?.remind(decklistTag(registration._id))
      toast.success(
        moved
          ? 'Held tables changed. Replace printed sheets and slips.'
          : 'Request updated. Current tables are unchanged.',
      )
      close()
    } catch (cause) {
      setError(mutationErrorMessage(cause, 'Could not update the fixed table.'))
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close()
      }}
    >
      <DialogContent
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          restoreFocus()
        }}
      >
        <DialogHeader>
          <DialogTitle>
            Fixed table for {name} {decklistTag(registration._id)}
          </DialogTitle>
          <DialogDescription>
            {clearOnly ? (
              'Remove the staff request. Existing match tables stay unchanged.'
            ) : (
              <>
                Choose an accessible table for held and future rounds. Other
                held matches may move. Released tables stay as printed. Only
                staff can see the request.
              </>
            )}
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            void submit(Number(value))
          }}
        >
          {!clearOnly && (
            <Field>
              <FieldLabel htmlFor={id}>Table number</FieldLabel>
              <Input
                id={id}
                type="number"
                inputMode="numeric"
                required
                min={1}
                max={9999}
                value={value}
                disabled={busy || stale}
                onChange={(event) => setValue(event.target.value)}
              />
            </Field>
          )}
          {stale || error ? (
            <p role="alert" className="text-sm text-destructive">
              {stale
                ? 'The request changed. Reopen this player to review it.'
                : error}
            </p>
          ) : null}
          <DialogFooter>
            {expectedTable !== null ? (
              <Button
                type="button"
                variant="outline"
                disabled={busy || stale}
                onClick={() => void submit(null)}
              >
                Clear request
              </Button>
            ) : null}
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={close}
            >
              Cancel
            </Button>
            {!clearOnly && (
              <Button
                type="submit"
                disabled={
                  busy || stale || !value || Number(value) === expectedTable
                }
              >
                Save fixed table
              </Button>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
