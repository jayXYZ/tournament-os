import { useRef, useState } from 'react'
import { useMutation, useQuery } from 'convex/react'
import { toast } from 'sonner'
import { displayPlayerName, formatRecord } from '@paper-pairings/core'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import type { FunctionReturnType } from 'convex/server'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { PairingsBoard } from './pairings-board'
import { StandingsRows } from '@/components/shared/standings-rows'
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
import { useBusyAction } from '@/hooks/use-busy-action'

const { previewStandings, releaseStandings } = api.tournaments.rounds

export function StandingsReview({
  board,
  roundId,
}: {
  board: PairingsBoard
  roundId: Id<'tournamentRounds'>
}) {
  const rounds = board.phases
    .flatMap((phase) => phase.rounds)
    .filter((round) => round.roundStatus === 'completed')
  const released = rounds.filter((round) => round.standingsRelease).at(-1)
  const latest = rounds.at(-1)
  const unavailable =
    board.tournament.lifecycle === 'cancelled'
      ? 'Cancellation closed publication.'
      : !latest
        ? 'No completed round is available for review.'
        : latest._id !== roundId
          ? `Select round ${latest.roundNumber} to check publication.`
          : null
  const preview = useQuery(previewStandings, unavailable ? 'skip' : { roundId })
  const release = useMutation(releaseStandings)
  const { busy, run } = useBusyAction()
  const trigger = useRef<HTMLButtonElement>(null)
  const status = useRef<HTMLParagraphElement>(null)
  // Keep the reviewed copy pinned. A reactive update must never silently
  // transfer an open confirmation to a replacement table.
  const [review, setReview] =
    useState<FunctionReturnType<typeof previewStandings>>(null)

  return (
    <div className="flex flex-1 flex-wrap items-center gap-3">
      <div className="text-sm">
        <p
          ref={status}
          tabIndex={-1}
          role="status"
          className="font-medium focus-visible:focus-ring"
        >
          {released?.standingsRelease?.final
            ? 'Final standings released'
            : released
              ? `Last release after round ${released.roundNumber}`
              : 'No standings released'}
        </p>
        <p className="text-muted-foreground">
          {unavailable ??
            (preview
              ? 'Changes are held for staff review.'
              : preview === undefined
                ? 'Checking publication…'
                : 'No changes to release.')}
        </p>
      </div>
      <Dialog
        open={!!review}
        onOpenChange={(open) => setReview(open ? (preview ?? null) : null)}
      >
        {preview && (
          <DialogTrigger asChild>
            <Button
              type="button"
              ref={trigger}
              className="focus-visible:outline-iris-11"
            >
              Review standings
            </Button>
          </DialogTrigger>
        )}
        {review && (
          <DialogContent
            className="max-h-[90dvh] grid-rows-[auto_minmax(0,1fr)_auto] sm:max-w-2xl"
            onCloseAutoFocus={(event) => {
              // A successful release removes the trigger before focus returns.
              if (trigger.current) return
              event.preventDefault()
              status.current?.focus()
            }}
          >
            <DialogHeader>
              <DialogTitle>
                {review.final
                  ? 'Final standings'
                  : `Standings after round ${review.roundNumber}`}
              </DialogTitle>
              <DialogDescription>
                Release these results to{' '}
                {board.tournament.standingsAudience === 'registered'
                  ? 'registered players'
                  : 'event page visitors'}
                . Only organizers see real names here when players use a
                username. Published results use each player’s listed name and
                can appear on eligible profiles after the event closes. Held
                pairings stay private.
              </DialogDescription>
            </DialogHeader>
            <div
              role="region"
              aria-label="Standings preview"
              tabIndex={0}
              className="overflow-y-auto rounded-md focus-visible:focus-ring focus-visible:outline-iris-11"
            >
              <StandingsRows rows={review.rows} />
              {review.unranked.length > 0 && (
                <section className="mt-4 space-y-2 text-sm">
                  <h3
                    tabIndex={0}
                    className="font-medium focus-visible:focus-ring"
                  >
                    Unranked profile records
                  </h3>
                  <p className="text-muted-foreground">
                    Disqualified players have no placement. Their records can
                    appear on eligible profiles after the event closes.
                  </p>
                  <ul>
                    {review.unranked.map((row, index) => (
                      <li key={index} className="flex justify-between gap-2">
                        <span className="min-w-0 break-words">
                          {displayPlayerName(row.name)}
                        </span>
                        <span className="shrink-0 tabular-nums">
                          {formatRecord(
                            row.matchWins,
                            row.matchLosses,
                            row.matchDraws,
                          )}{' '}
                          · {row.matchPoints} pts
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </div>
            <DialogFooter>
              {!busy &&
                (unavailable ||
                  (preview !== undefined &&
                    review.token !== preview?.token)) && (
                  <p role="alert">
                    {unavailable ??
                      'Standings changed. Close and review again.'}
                  </p>
                )}
              <Button
                type="button"
                variant="outline"
                onClick={() => setReview(null)}
              >
                Close
              </Button>
              <Button
                type="button"
                disabled={busy || review.token !== preview?.token}
                onClick={() =>
                  void run(async () => {
                    await release({ roundId, expectedToken: review.token })
                    setReview(null)
                    toast.success('Standings released')
                  }, 'Could not release standings.')
                }
              >
                {review.final ? 'Release final standings' : 'Release standings'}
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </div>
  )
}
