import { useState } from 'react'
import { useMutation } from 'convex/react'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { playerLabel } from './desk'
import type { FormEvent } from 'react'
import type { Player, Table } from './desk'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { useBusyAction } from '@/hooks/use-busy-action'

const fields = [
  { field: 'name', label: 'Name' },
  { field: 'deck', label: 'Deck' },
  { field: 'record', label: 'Record' },
] as const

// Overlay text for one player in this match. It never touches the event's own
// records, and the next match starts from the live values again.
export function PlayerTextDialog({
  manual,
  open,
  onOpenChange,
  player,
  table,
}: {
  /** Whether the match was typed in, so there is no live value to go back to. */
  manual: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
  player: Player
  table: Table
}) {
  const save = useMutation(api.broadcasts.desk.setPlayerDisplay)
  // A missing field follows the live value. An empty one is hidden.
  const [opened] = useState(player.display)
  const [display, setDisplay] = useState(opened)
  const { busy, run } = useBusyAction()

  function submit(event: FormEvent) {
    event.preventDefault()
    // Leaves the other fields to whoever else is editing them.
    const changes = Object.fromEntries(
      fields
        .filter(({ field }) => display[field] !== opened[field])
        .map(({ field }) => [field, display[field] ?? null]),
    )
    void run(async () => {
      await save({
        featureTableId: table.featureTableId,
        assignmentRevision: table.assignmentRevision,
        registrationId: player.registrationId,
        changes,
      })
      onOpenChange(false)
    }, 'Could not save the overlay text.')
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>Overlay text for {playerLabel(player)}</DialogTitle>
            <DialogDescription>
              Only this match on this table changes. Leave a box empty to hide
              it on the overlay.
            </DialogDescription>
          </DialogHeader>
          <FieldGroup>
            {fields.map(({ field, label }) => {
              const typed = display[field] ?? (manual ? '' : undefined)
              const live = player.live[field]
              const id = `overlay-${field}-${player.registrationId}`
              return (
                <Field key={field}>
                  <FieldLabel htmlFor={id}>{label}</FieldLabel>
                  <Input
                    id={id}
                    disabled={typed === undefined}
                    maxLength={80}
                    value={typed ?? live ?? ''}
                    placeholder={typed === undefined ? 'None' : 'Hidden'}
                    onChange={(event) =>
                      setDisplay({ ...display, [field]: event.target.value })
                    }
                  />
                  {!manual && (
                    <label className="flex min-h-8 items-center gap-2 text-sm">
                      <Checkbox
                        checked={typed === undefined}
                        onCheckedChange={(checked) =>
                          setDisplay({
                            ...display,
                            [field]: checked ? undefined : (live ?? ''),
                          })
                        }
                      />
                      Use the event’s {label.toLowerCase()}
                    </label>
                  )}
                </Field>
              )
            })}
          </FieldGroup>
          <DialogFooter>
            <Button type="submit" disabled={busy}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
