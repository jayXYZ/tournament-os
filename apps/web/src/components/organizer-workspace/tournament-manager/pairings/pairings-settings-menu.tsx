import { useState } from 'react'
import { useMutation } from 'convex/react'
import { FlaskConical, RotateCcw, Settings2 } from 'lucide-react'
import { toast } from 'sonner'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { PairingsBoard } from '../pairings-board'
import { ConfirmActionDialog } from '@/components/shared/confirm-action-dialog'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Spinner } from '@/components/ui/spinner'
import { useBusyAction } from '@/hooks/use-busy-action'

export function PairingsSettingsMenu({
  board,
  roundId,
  onRewound,
}: {
  board: PairingsBoard | undefined
  roundId: Id<'tournamentRounds'> | null
  onRewound: () => void
}) {
  const generateTestRoundResults = useMutation(
    api.tournaments.testing.generateTestRoundResults,
  )
  const { busy, run } = useBusyAction()
  const [confirmingRewind, setConfirmingRewind] = useState(false)
  const rewindLatestRound = useMutation(
    api.tournaments.rounds.rewindLatestRound,
  )

  const keepsDraft = board?.phases.at(0)?.phase.draftStatus !== undefined

  // Simulated results are result entries: only into an event in play
  // (model/testing.ts generateTestResults refuses a cancelled one).
  const canSimulate =
    board !== undefined &&
    board.tournament.isTestEvent &&
    board.tournament.lifecycle === 'in_progress' &&
    roundId !== null

  async function handleSimulateResults() {
    if (!board || !roundId) {
      return
    }

    await run(async () => {
      await generateTestRoundResults({
        tournamentId: board.tournament._id,
        roundId,
      })
      // Large rounds finish in batches after this returns.
      toast.success('Entering simulated results.')
    }, 'Could not simulate match results.')
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label="Pairings settings"
          >
            {busy ? <Spinner /> : <Settings2 />}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuGroup>
            <DropdownMenuItem
              disabled={!canSimulate || busy}
              onSelect={() => void handleSimulateResults()}
            >
              <FlaskConical />
              Simulate Match Results
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={!board?.rewind.eligible || busy}
              title={board?.rewind.reason ?? undefined}
              variant="destructive"
              onSelect={() => setConfirmingRewind(true)}
            >
              <RotateCcw />
              Unpublish pairings and rewind
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>

      <ConfirmActionDialog
        open={confirmingRewind}
        onOpenChange={setConfirmingRewind}
        icon={<RotateCcw />}
        destructive
        title={`Unpublish round ${board?.rewind.removedRoundNumber} pairings?`}
        description={
          <>
            {board?.rewind.reopenedRoundNumber === null
              ? keepsDraft
                ? 'These pairings will be permanently removed. Draft seats stay as they are.'
                : 'These pairings will be permanently removed. Registration stays closed until you open it.'
              : `These pairings will be permanently removed so you can correct round ${board?.rewind.reopenedRoundNumber} and recalculate its standings.`}{' '}
            {board?.rewind.reopenedRoundNumber === null &&
              board.tournament.onDemand &&
              'The event no longer starts by itself when it fills, or ends after its last start. '}
            The round timer will stop. Tell players that updated pairings are
            coming before generating them again. Replace printed copies for any
            affected rounds.
          </>
        }
        cancelLabel="Keep pairings"
        actionLabel="Unpublish and rewind"
        failureMessage="Could not unpublish pairings."
        onConfirm={async () => {
          if (!board) {
            throw new Error('Pairings are no longer available.')
          }
          if (!board.rewind.eligible) {
            throw new Error(
              board.rewind.reason ??
                'These pairings can no longer be unpublished.',
            )
          }
          await rewindLatestRound({ tournamentId: board.tournament._id })
          onRewound()
          toast.success(
            board.rewind.reopenedRoundNumber === null
              ? keepsDraft
                ? 'Pairings unpublished. Draft seats were kept.'
                : 'Pairings unpublished. Registration is still closed.'
              : `Pairings unpublished. Round ${board.rewind.reopenedRoundNumber} reopened.`,
          )
        }}
      />
    </>
  )
}
