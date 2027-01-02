import { useMemo } from 'react'
import { useMutation, useQuery } from 'convex/react'
import { Undo2 } from 'lucide-react'
import { toast } from 'sonner'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { displayPlayerName } from '@paper-pairings/core'
import { PlayerNameButton } from './player/player-dialog'
import type { FunctionReturnType } from 'convex/server'
import type { PairingsBoard } from './pairings-board'
import { ConfirmActionDialog } from '@/components/shared/confirm-action-dialog'
import { SectionHeader } from '@/components/shared/section-header'
import { TableLoadingSkeleton } from '@/components/shared/table-loading-skeleton'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

type DraftSeat = FunctionReturnType<
  typeof api.tournaments.draft.listDraftSeats
>['seats'][number]

// Every pod and seat in a phase's draft, for calling players to their tables.
// Drops made in the Registrations view strike through here live. The seat
// itself stays, because the seats around it decide the pairings.
export function DraftSeatingCard({
  phase,
  ended,
  undoesStart,
  onDemand,
  revision,
}: {
  phase: Pick<
    PairingsBoard['phases'][number]['phase'],
    '_id' | 'phaseStatus' | 'draftStatus'
  >
  // The event was cancelled or completed, so this is only a record.
  ended: boolean
  undoesStart: boolean
  onDemand: boolean
  // The tournament's progressionRevision, which an undo is checked against.
  revision: number
}) {
  const seating = useQuery(api.tournaments.draft.listDraftSeats, {
    phaseId: phase._id,
  })
  const undoDraft = useMutation(api.tournaments.draft.undoDraft)

  const pods = useMemo(() => {
    const byNumber = new Map<number, Array<DraftSeat>>()
    for (const seat of seating?.seats ?? []) {
      const pod = byNumber.get(seat.podNumber)
      if (pod) pod.push(seat)
      else byNumber.set(seat.podNumber, [seat])
    }
    return [...byNumber]
  }, [seating])

  return (
    <section className="flex flex-col gap-4">
      <SectionHeader
        title={
          <span className="inline-flex items-center gap-2">
            Draft seats
            {ended && phase.draftStatus !== 'completed' ? (
              <Badge variant="secondary">Ended</Badge>
            ) : phase.draftStatus === 'drafting' ? (
              <Badge>Drafting</Badge>
            ) : phase.draftStatus === 'building' ? (
              <Badge>Deck building</Badge>
            ) : (
              <Badge variant="secondary">Completed</Badge>
            )}
          </span>
        }
        description="Seats run clockwise, so the first pack passes to the next seat number. Drop no-shows from the Registrations view. Their seat stays empty, and you can reinstate them."
        actions={
          // A phase with a round has to be rewound before its draft can go.
          phase.phaseStatus === 'upcoming' && !ended ? (
            <ConfirmActionDialog
              // Closes the dialog when the event moves on underneath it.
              key={revision}
              trigger={
                <Button type="button" variant="outline">
                  <Undo2 data-icon="inline-start" />
                  Undo draft
                </Button>
              }
              icon={<Undo2 />}
              destructive
              title="Undo this draft?"
              description={`All pods and seats are removed.${undoesStart ? ' You can add players again, and open registration if you want more to sign up. Personal invitations, waitlist places and unpaid checkouts that ended do not come back.' : ''}${onDemand ? ' The event no longer starts by itself when it fills, or ends after its last start.' : ''} Seating the draft again may give players different pods and seats.`}
              cancelLabel="Keep seats"
              actionLabel="Undo draft"
              failureMessage="Could not undo the draft."
              onConfirm={async () => {
                await undoDraft({
                  phaseId: phase._id,
                  expectedRevision: revision,
                })
                toast.success('Draft undone.')
              }}
            />
          ) : undefined
        }
      />
      {seating === undefined ? (
        <TableLoadingSkeleton />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {pods.map(([podNumber, seats]) => (
            <section
              key={podNumber}
              aria-labelledby={`pod-${podNumber}`}
              className="min-w-0 rounded-lg border p-4"
            >
              <h3 id={`pod-${podNumber}`} className="font-semibold">
                Pod {podNumber}
              </h3>
              {/* Every seat stays on the page for browser Find, which is how
                  staff look one up. The browser skips the layout of pods out
                  of view, and a screen reader can still jump between their
                  headings. The padding leaves room for focus outlines. */}
              <ol className="-mx-1 mt-2 flex flex-col px-1 [contain-intrinsic-block-size:auto_17rem] [content-visibility:auto]">
                {seats.map((seat) => {
                  const left = seat.registrationStatus !== 'active'
                  return (
                    <li
                      key={seat._id}
                      className="flex min-w-0 items-center gap-3 border-t py-1.5 first:border-t-0"
                    >
                      <span className="w-14 shrink-0 text-sm text-muted-foreground tabular-nums">
                        Seat {seat.seatNumber}
                      </span>
                      <PlayerNameButton
                        registrationId={seat.registrationId}
                        name={displayPlayerName(seat.playerName)}
                        className={cn(
                          'min-w-0 truncate font-medium',
                          left && 'text-muted-foreground line-through',
                        )}
                      />
                      {left ? (
                        <Badge variant="outline" className="ml-auto capitalize">
                          {seat.registrationStatus}
                        </Badge>
                      ) : null}
                    </li>
                  )
                })}
              </ol>
            </section>
          ))}
        </div>
      )}
    </section>
  )
}
