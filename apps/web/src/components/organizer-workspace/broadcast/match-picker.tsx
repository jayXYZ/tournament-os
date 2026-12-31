import { useState } from 'react'
import { useMutation, useQuery } from 'convex/react'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { FunctionReturnType } from 'convex/server'
import type { Table } from './desk'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { useBusyAction } from '@/hooks/use-busy-action'

type Choices = NonNullable<
  FunctionReturnType<typeof api.broadcasts.desk.matchChoices>
>
const MAX_SHOWN = 50

export function MatchPicker({
  open,
  onOpenChange,
  table,
  tournamentId,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  table: Table
  tournamentId: Id<'tournaments'>
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <PickerContent
          table={table}
          tournamentId={tournamentId}
          onDone={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  )
}

// Mounted only while open, so the round's whole pairing list is not kept
// loaded behind the desk.
function PickerContent({
  onDone,
  table,
  tournamentId,
}: {
  onDone: () => void
  table: Table
  tournamentId: Id<'tournaments'>
}) {
  const choices = useQuery(api.broadcasts.desk.matchChoices, { tournamentId })
  const assign = useMutation(api.broadcasts.desk.assign)
  const [search, setSearch] = useState('')
  const { busy, run } = useBusyAction()
  const found = choices ? matchesFor(choices, search) : []

  return (
    <>
      <DialogHeader>
        <DialogTitle>Match for {table.label}</DialogTitle>
        <DialogDescription>
          {choices
            ? `${choices.roundName}${choices.held ? '. Players cannot see these pairings yet.' : ''}`
            : choices === null
              ? 'No round has been paired yet.'
              : 'Loading the current round.'}
        </DialogDescription>
      </DialogHeader>
      {choices === undefined && <Skeleton className="h-40" />}
      {choices && (
        <>
          <Input
            aria-label="Find a match"
            placeholder="Table number or player"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          <ul className="flex max-h-96 flex-col divide-y divide-border overflow-y-auto">
            {found.slice(0, MAX_SHOWN).map((match) => (
              <li key={match.matchId}>
                <button
                  type="button"
                  disabled={busy}
                  className="flex min-h-12 w-full items-center gap-3 px-2 py-2 text-left text-sm hover:bg-gray-a3 focus-visible:focus-ring-inset"
                  onClick={() =>
                    void run(async () => {
                      await assign({
                        featureTableId: table.featureTableId,
                        assignmentRevision: table.assignmentRevision,
                        matchId: match.matchId,
                        leftRegistrationId: match.players[0].registrationId,
                      })
                      onDone()
                    }, 'Could not put that match on the table.')
                  }
                >
                  <span className="w-10 shrink-0 font-semibold tabular-nums">
                    {match.tableNumber}
                  </span>
                  <span className="min-w-0 flex-1">
                    {match.players
                      .map(({ name }) => name ?? 'Hidden name')
                      .join(' vs ')}
                  </span>
                  {match.finished && (
                    <span className="text-xs text-muted-foreground">
                      Finished
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
          {found.length === 0 && (
            <p className="text-sm text-muted-foreground">No matches found.</p>
          )}
          {found.length > MAX_SHOWN && (
            <p className="text-sm text-muted-foreground">
              Showing the first {MAX_SHOWN}. Search to find the others.
            </p>
          )}
        </>
      )}
    </>
  )
}

// A number finds that table first, since "1" also begins 10 to 19.
export function matchesFor({ matches }: Choices, search: string) {
  const text = search.trim().toLowerCase()
  const sorted = [...matches].sort((a, b) => a.tableNumber - b.tableNumber)
  if (!text) return sorted
  if (/^\d+$/.test(text))
    return sorted.filter(({ tableNumber }) =>
      String(tableNumber).startsWith(text),
    )
  return sorted.filter(({ players }) =>
    players.some(({ name }) => name?.toLowerCase().includes(text)),
  )
}
