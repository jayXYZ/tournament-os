import { useState } from 'react'
import { useMutation } from 'convex/react'
import { toast } from 'sonner'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import { toScoreSlip } from './pairing-row'
import type { FormEvent } from 'react'
import type { PairingRow } from './pairing-row'
import { ScoreSlipPlayers } from '@/components/shared/score-slip'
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
import { Spinner } from '@/components/ui/spinner'
import { useBusyAction } from '@/hooks/use-busy-action'

export function TableStatusDialog({
  row,
  onClose,
  onCloseAutoFocus,
}: {
  row: PairingRow
  onClose: () => void
  onCloseAutoFocus: (event: Event) => void
}) {
  const { match } = row
  const setTableEmpty = useMutation(api.tournaments.rounds.setTableEmpty)
  const { busy, run } = useBusyAction()
  const [note, setNote] = useState('')
  // Pin the action and revision together. A live change should never turn
  // a mark into a reopen underneath the staff member's pointer.
  const [opened] = useState(() => ({
    roundId: match.tournamentRoundId,
    matchId: match._id,
    empty: !match.tableEmpty,
    expectedRevision: match.tableStatusRevision ?? 0,
  }))
  const stale =
    match.matchStatus !== 'upcoming' ||
    opened.expectedRevision !== (match.tableStatusRevision ?? 0)
  const action = opened.empty ? 'Mark table empty' : 'Reopen table'

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (stale || busy) return
    void run(async () => {
      await setTableEmpty({ ...opened, note: note.trim() || undefined })
      onClose()
      toast.success(opened.empty ? 'Table marked empty.' : 'Table reopened.')
    }, 'Could not update the table status.')
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose()
      }}
    >
      <DialogContent
        data-sentry-block
        onCloseAutoFocus={onCloseAutoFocus}
        className="max-h-[90dvh] grid-cols-1 overflow-y-auto sm:max-w-md print:hidden"
      >
        <form onSubmit={submit} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{action}</DialogTitle>
            <DialogDescription>
              {opened.empty
                ? 'Use this when both players have left without reporting. Either player or staff can still report the result. The round waits for it.'
                : 'Return this table to active play. The clock and reporting options stay the same.'}
            </DialogDescription>
          </DialogHeader>
          <div className="wrap-anywhere">
            Table {match.tableNumber} ·{' '}
            <ScoreSlipPlayers row={toScoreSlip(row)} layout="inline" />
          </div>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor={`table-note-${match._id}`}>
                Staff note (optional)
              </FieldLabel>
              <Input
                id={`table-note-${match._id}`}
                value={note}
                onChange={(event) => setNote(event.target.value)}
                maxLength={500}
                disabled={busy || stale}
              />
            </Field>
          </FieldGroup>
          {stale && !busy && (
            <p role="alert">
              This table changed. Close this dialog and review the pairing.
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={onClose}
              disabled={busy}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={busy || stale}>
              {busy && <Spinner data-icon="inline-start" />}
              {action}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
