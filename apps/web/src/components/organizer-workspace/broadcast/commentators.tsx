import { useState } from 'react'
import { useMutation } from 'convex/react'
import { toast } from 'sonner'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import type { FormEvent } from 'react'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { ManagedBroadcast } from './managed-broadcast'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useBusyAction } from '@/hooks/use-busy-action'

const MAX_COMMENTATORS = 4

// The rows that will be saved, as the server stores them.
const filledRows = (rows: ManagedBroadcast['commentators']) =>
  rows
    .map(({ detail, name }) => ({
      name: name.trim(),
      detail: detail?.trim() || undefined,
    }))
    .filter(({ detail, name }) => name || detail)

// Always one empty row to type the next name in. The desk remounts this when the
// saved names change, so the fields are locked while saving: anything typed then
// would be lost.
export function Commentators({
  broadcastId,
  saved,
  tournamentId,
}: {
  broadcastId: ManagedBroadcast['broadcastId']
  saved: ManagedBroadcast['commentators']
  tournamentId: Id<'tournaments'> | null
}) {
  const save = useMutation(api.broadcasts.desk.setCommentators)
  // A row being retyped stays in place while it is empty.
  const [entered, setEntered] = useState(saved)
  const { busy, run } = useBusyAction()
  const filled = filledRows(entered)
  const rows =
    filled.length === entered.length && entered.length < MAX_COMMENTATORS
      ? [...entered, { name: '' }]
      : entered
  const change = (index: number, field: 'name' | 'detail', value: string) =>
    setEntered(
      rows.map((row, at) => (at === index ? { ...row, [field]: value } : row)),
    )

  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      await save({ broadcastId, tournamentId, commentators: filled })
      toast.success('Commentators saved')
    }, 'Could not save the commentators.')
  }

  return (
    <form onSubmit={submit} className="flex max-w-xl flex-col gap-3">
      <div>
        <h2 className="text-sm font-semibold">Commentators</h2>
        <p className="text-sm text-muted-foreground">
          The second line shows under the name on commentary overlays.
        </p>
      </div>
      {rows.map((row, index) => (
        <div key={index} className="grid gap-2 sm:grid-cols-2">
          <Input
            aria-label={`Commentator ${index + 1}`}
            placeholder="Name"
            readOnly={busy}
            value={row.name}
            onChange={(event) => change(index, 'name', event.target.value)}
            maxLength={60}
          />
          <Input
            aria-label={`Commentator ${index + 1} second line`}
            placeholder="Handle or pronouns"
            readOnly={busy}
            value={row.detail ?? ''}
            onChange={(event) => change(index, 'detail', event.target.value)}
            maxLength={60}
          />
        </div>
      ))}
      <Button
        type="submit"
        variant="outline"
        className="self-start"
        disabled={
          busy || JSON.stringify(filled) === JSON.stringify(filledRows(saved))
        }
      >
        Save commentators
      </Button>
    </form>
  )
}
