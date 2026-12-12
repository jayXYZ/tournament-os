import { useState } from 'react'
import { describeResultPreview, useReportResult } from '@paper-pairings/core'
import {
  MAX_GAME_DRAWS,
  matchDrawError,
  maxGameWinsGiven,
} from '@paper-pairings/shared/match-structure'
import { Minus, Plus } from 'lucide-react'
import { toast } from 'sonner'

import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { BestOf } from '@paper-pairings/shared/match-structure'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { useBusyAction } from '@/hooks/use-busy-action'

export function ReportResultDialog({
  tournamentId,
  registrationId,
  matchId,
  bestOf,
  allowDraws,
  opponentName,
  open,
  onOpenChange,
  onSubmitted,
}: {
  tournamentId: Id<'tournaments'>
  registrationId: Id<'tournamentRegistrations'>
  matchId: Id<'tournamentMatches'>
  bestOf: BestOf
  /** Whether equal game wins is a legal result in this phase. */
  allowDraws: boolean
  opponentName: string
  open: boolean
  onOpenChange: (open: boolean) => void
  onSubmitted: () => void
}) {
  const reportResult = useReportResult({ tournamentId, registrationId })
  const { busy, run } = useBusyAction()
  const [myGameWins, setMyGameWins] = useState(0)
  const [opponentGameWins, setOpponentGameWins] = useState(0)
  const [gameDraws, setGameDraws] = useState(0)
  // Each side's ceiling depends on the other's count, so a scoreline the
  // backend would reject (2–2 in a best-of-3) can't be entered.
  const myMaxGameWins = maxGameWinsGiven(bestOf, opponentGameWins)
  const opponentMaxGameWins = maxGameWinsGiven(bestOf, myGameWins)
  // Equal counts can't be made unreachable by the caps (0–0 is where entry
  // starts), so where the phase forbids draws the submit waits for a
  // decisive scoreline and the preview line says why.
  const drawError = matchDrawError(allowDraws, myGameWins, opponentGameWins)

  async function handleSubmit() {
    await run(async () => {
      await reportResult({ matchId, myGameWins, opponentGameWins, gameDraws })
      onSubmitted()
      onOpenChange(false)
      toast.success('Result reported.')
    }, 'Could not report the result.')
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!busy) {
          onOpenChange(nextOpen)
        }
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Report match result</DialogTitle>
          <DialogDescription>
            Enter the games each player won. The result counts immediately; your
            organizer can correct it if something is wrong.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3">
          <GameWinsStepper
            label="You"
            value={myGameWins}
            max={myMaxGameWins}
            onChange={setMyGameWins}
            disabled={busy}
          />
          <GameWinsStepper
            label={opponentName}
            value={opponentGameWins}
            max={opponentMaxGameWins}
            onChange={setOpponentGameWins}
            disabled={busy}
          />
          <GameWinsStepper
            label="Drawn games"
            value={gameDraws}
            max={MAX_GAME_DRAWS}
            onChange={setGameDraws}
            disabled={busy}
          />
          <p
            role="status"
            className="text-center text-sm font-medium text-muted-foreground"
          >
            {drawError ??
              describeResultPreview(
                myGameWins,
                opponentGameWins,
                gameDraws,
                opponentName,
              )}
          </p>
        </div>

        <DialogFooter>
          <Button
            type="button"
            size="lg"
            disabled={busy || drawError !== null}
            onClick={() => void handleSubmit()}
          >
            {busy ? <Spinner data-icon="inline-start" /> : null}
            Submit result
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function GameWinsStepper({
  label,
  value,
  max,
  onChange,
  disabled,
}: {
  label: string
  value: number
  max: number
  onChange: (value: number) => void
  disabled: boolean
}) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2">
      <p className="min-w-0 truncate text-sm font-medium">{label}</p>
      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label={`Fewer game wins for ${label}`}
          disabled={disabled || value <= 0}
          onClick={() => onChange(value - 1)}
        >
          <Minus />
        </Button>
        <span className="w-6 text-center text-lg font-semibold tabular-nums">
          {value}
        </span>
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label={`More game wins for ${label}`}
          disabled={disabled || value >= max}
          onClick={() => onChange(value + 1)}
        >
          <Plus />
        </Button>
      </div>
    </div>
  )
}
