import { useState } from 'react'
import { useMutation, useQuery } from 'convex/react'
import { toast } from 'sonner'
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
  const cancelled = board.tournament.lifecycle === 'cancelled'
  const preview = useQuery(
    previewStandings,
    !cancelled && latest?._id === roundId ? { roundId } : 'skip',
  )
  const release = useMutation(releaseStandings)
  const { busy, run } = useBusyAction()
  // Keep the reviewed copy pinned. A reactive update must never silently
  // transfer an open confirmation to a replacement table.
  const [review, setReview] =
    useState<FunctionReturnType<typeof previewStandings>>(null)

  return (
    <div className="flex flex-1 flex-wrap items-center gap-3">
      <div className="text-sm">
        <p className="font-medium">
          {released?.standingsRelease?.final
            ? 'Final standings released'
            : released
              ? `Last release after round ${released.roundNumber}`
              : 'No standings released'}
        </p>
        <p className="text-muted-foreground">
          {cancelled
            ? 'Cancellation closed publication.'
            : latest?._id !== roundId
              ? `Select round ${latest?.roundNumber} to check publication.`
              : preview
                ? 'Changes are held for staff review.'
                : preview === undefined
                  ? 'Checking publication…'
                  : 'No changes to release.'}
        </p>
      </div>
      {preview && (
        <Button type="button" onClick={() => setReview(preview)}>
          Review standings
        </Button>
      )}
      <Dialog
        open={!!review}
        onOpenChange={(open) => {
          if (!open) setReview(null)
        }}
      >
        {review && (
          <DialogContent className="max-h-[90dvh] grid-rows-[auto_minmax(0,1fr)_auto] sm:max-w-2xl">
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
                . Held pairings stay private.
              </DialogDescription>
            </DialogHeader>
            <div className="overflow-y-auto">
              {review.rows.length ? (
                <StandingsRows rows={review.rows} />
              ) : (
                'No players hold a placement.'
              )}
            </div>
            <DialogFooter>
              {review.token !== preview?.token && (
                <p role="alert">Standings changed. Close and review again.</p>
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
