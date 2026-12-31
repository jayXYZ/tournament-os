import { useState } from 'react'
import { useMutation } from 'convex/react'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import type { FormEvent } from 'react'
import type { Table } from './desk'
import { Button } from '@/components/ui/button'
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

const EMPTY = { name: '', deck: '', record: '' }
const fields = [
  { field: 'name', label: 'Name' },
  { field: 'deck', label: 'Deck' },
  { field: 'record', label: 'Record' },
] as const
const sides = ['Left', 'Right'] as const

// Types in a match for an event that is not run here. It always starts a new
// one. The pencil beside a player corrects the match on the table. What was
// typed stays while a lost connection keeps this closed.
export function MatchEntry({
  open,
  onOpenChange,
  table,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  table: Table
}) {
  const enter = useMutation(api.broadcasts.desk.enterMatch)
  const [players, setPlayers] = useState([EMPTY, EMPTY])
  const { busy, run } = useBusyAction()

  function change(next: boolean) {
    if (!next) setPlayers([EMPTY, EMPTY])
    onOpenChange(next)
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      await enter({
        featureTableId: table.featureTableId,
        assignmentRevision: table.assignmentRevision,
        players,
      })
      change(false)
    }, 'Could not put that match on the table.')
  }

  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>Match for {table.label}</DialogTitle>
            <DialogDescription>
              {table.match
                ? 'Replaces the match on this table and starts at 20 life. To correct a name, use the pencil beside the player instead.'
                : 'The overlay shows it at once, at 20 life. Leave a deck or record empty to hide it.'}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 sm:grid-cols-2">
            {sides.map((side, index) => (
              <FieldGroup key={side}>
                {fields.map(({ field, label }) => {
                  const id = `enter-${side}-${field}`
                  return (
                    <Field key={field}>
                      <FieldLabel htmlFor={id}>
                        {side} player’s {label.toLowerCase()}
                      </FieldLabel>
                      <Input
                        id={id}
                        maxLength={80}
                        required={field === 'name'}
                        value={players[index][field]}
                        onChange={({ target }) =>
                          setPlayers(
                            players.map((player, at) =>
                              at === index
                                ? { ...player, [field]: target.value }
                                : player,
                            ),
                          )
                        }
                      />
                    </Field>
                  )
                })}
              </FieldGroup>
            ))}
          </div>
          <DialogFooter>
            <Button
              type="submit"
              disabled={busy || players.some(({ name }) => !name.trim())}
            >
              Show match
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
