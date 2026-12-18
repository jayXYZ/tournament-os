import { useRef, useState } from 'react'
import { useMutation, useQuery } from 'convex/react'
import { Minus, Pause, Play, Plus } from 'lucide-react'
import { toast } from 'sonner'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import {
  DEFAULT_ROUND_DURATION_MS,
  MAX_ROUND_DURATION_MS,
  MIN_ROUND_DURATION_MS,
  durationMsToMinutes,
  formatTimer,
  minutesToDurationMs,
} from '@paper-pairings/shared/timer-utils'
import { mutationErrorMessage, useRoundTimer } from '@paper-pairings/core'

import { describeCurrentRound } from './next-step'
import { inProgressRound } from './pairings-board'
import { activeRoundTimer } from './round-timer-chip'
import type { FormEvent } from 'react'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { PairingsBoard } from './pairings-board'
import { SectionHeader } from '@/components/shared/section-header'
import { SectionStack } from '@/components/shared/section-stack'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { HoldButton } from '@/components/ui/hold-button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { useBusyAction } from '@/hooks/use-busy-action'
import { cn } from '@/lib/utils'

const MIN_MINUTES = durationMsToMinutes(MIN_ROUND_DURATION_MS)
const MAX_MINUTES = durationMsToMinutes(MAX_ROUND_DURATION_MS)

export function RoundTimerView({
  tournamentId,
}: {
  tournamentId: Id<'tournaments'>
}) {
  const board = useQuery(api.tournaments.rounds.getPairingsBoard, {
    tournamentId,
  })

  return (
    <section className="flex flex-col gap-4">
      {board === undefined ? (
        <div className="grid gap-4">
          <Skeleton className="h-80" />
          <Skeleton className="h-40" />
        </div>
      ) : (
        <SectionStack>
          <TimerCard key={board.tournament._id} board={board} />
          <RoundLengthCard
            key={`${board.tournament._id}-length`}
            tournament={board.tournament}
          />
        </SectionStack>
      )}
    </section>
  )
}

function TimerCard({ board }: { board: PairingsBoard }) {
  const timerStatus = useRef<HTMLParagraphElement>(null)
  const startTimer = useMutation(api.tournaments.timer.startTimer)
  const pauseTimer = useMutation(api.tournaments.timer.pauseTimer)
  const resumeTimer = useMutation(api.tournaments.timer.resumeTimer)
  const adjustTimer = useMutation(api.tournaments.timer.adjustTimer)
  const clearTimer = useMutation(api.tournaments.timer.clearTimer)

  const tournamentId = board.tournament._id
  const currentRound = inProgressRound(board) ?? null
  const pairingsPublished = currentRound?.pairingsPublishedAt !== undefined
  const timer = activeRoundTimer(board)
  const revision = board.tournament.progressionRevision ?? 0
  const { phase, remainingMs, formatted } = useRoundTimer(timer)
  const overtime = remainingMs < 0

  const savedMinutes = String(
    durationMsToMinutes(
      board.tournament.roundDurationMs ?? DEFAULT_ROUND_DURATION_MS,
    ),
  )
  const [draftMinutes, setDraftMinutes] = useState(savedMinutes)
  // Re-sync the draft when the saved default changes (e.g. via RoundLengthCard).
  const [prevSavedMinutes, setPrevSavedMinutes] = useState(savedMinutes)
  if (savedMinutes !== prevSavedMinutes) {
    setPrevSavedMinutes(savedMinutes)
    setDraftMinutes(savedMinutes)
  }
  const { busy, run } = useBusyAction()
  const parsedMinutes = Number.parseInt(draftMinutes, 10)
  const minutesValid =
    Number.isInteger(parsedMinutes) &&
    parsedMinutes >= MIN_MINUTES &&
    parsedMinutes <= MAX_MINUTES

  // Rethrow so HoldButton skips its success state on failure (see hold-button).
  async function handleReset() {
    try {
      if (!timer) return
      await clearTimer({
        tournamentId,
        expectedTimer: { roundId: timer.roundId, revision },
      })
    } catch (error) {
      toast.error(mutationErrorMessage(error, 'Could not reset the timer.'))
      throw error
    }
  }

  const disabled = currentRound === null || !pairingsPublished || busy

  return (
    <section className="flex flex-col gap-4">
      <SectionHeader
        title={currentRound ? currentRound.roundName : 'No round in progress'}
        description="Everyone viewing the event page or player controller sees this timer live."
      />
      <div className="flex flex-col items-center gap-6 py-6">
        <div className="flex flex-col items-center gap-1">
          <p
            aria-live="off"
            className={cn(
              'text-6xl font-semibold tabular-nums tracking-tight sm:text-7xl',
              phase === 'idle' && 'text-muted-foreground/50',
              overtime && 'text-destructive',
            )}
          >
            {phase === 'idle'
              ? formatTimer(
                  minutesToDurationMs(minutesValid ? parsedMinutes : 0),
                )
              : formatted}
          </p>
          <p
            ref={timerStatus}
            tabIndex={-1}
            className="text-sm text-muted-foreground"
          >
            {phase === 'idle'
              ? currentRound
                ? pairingsPublished
                  ? 'Timer not started'
                  : 'Publish pairings to make the timer available.'
                : 'The timer becomes available while a round is in progress.'
              : phase === 'paused'
                ? overtime
                  ? 'Paused in overtime'
                  : 'Paused'
                : overtime
                  ? 'Time in round'
                  : timer
                    ? `of a ${formatTimer(timer.durationMs)} round`
                    : ''}
          </p>
        </div>

        {phase === 'idle' ? (
          <div className="flex items-end gap-2">
            <Field className="w-24">
              <FieldLabel htmlFor="timer-minutes">Minutes</FieldLabel>
              <Input
                id="timer-minutes"
                type="number"
                inputMode="numeric"
                min={MIN_MINUTES}
                max={MAX_MINUTES}
                value={draftMinutes}
                onChange={(event) => setDraftMinutes(event.target.value)}
                disabled={disabled}
              />
            </Field>
            <Button
              type="button"
              disabled={disabled || !minutesValid}
              onClick={() =>
                void run(
                  () =>
                    startTimer({
                      tournamentId,
                      expectedTimer: { roundId: currentRound!._id, revision },
                      durationMs: minutesToDurationMs(parsedMinutes),
                    }),
                  'Could not start the timer.',
                )
              }
            >
              <Play />
              Start
            </Button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-center gap-2">
            {phase === 'paused' ? (
              <Button
                type="button"
                disabled={disabled}
                onClick={() =>
                  void run(
                    () => resumeTimer({ tournamentId }),
                    'Could not resume the timer.',
                  )
                }
              >
                <Play />
                Resume
              </Button>
            ) : (
              <Button
                type="button"
                disabled={disabled}
                onClick={() =>
                  void run(
                    () => pauseTimer({ tournamentId }),
                    'Could not pause the timer.',
                  )
                }
              >
                <Pause />
                Pause
              </Button>
            )}
            {[-1, 1, 5].map((deltaMinutes) => (
              <AdjustButton
                key={deltaMinutes}
                deltaMinutes={deltaMinutes}
                disabled={disabled}
                onAdjust={(deltaMs) =>
                  run(
                    () => adjustTimer({ tournamentId, deltaMs }),
                    'Could not adjust the timer.',
                  )
                }
              />
            ))}
            <HoldButton
              fallbackFocusRef={timerStatus}
              actionLabel="Reset timer"
              targetLabel={`${board.tournament.name} · ${describeCurrentRound(board)}`}
              holdTarget={JSON.stringify([timer?.roundId, revision])}
              variant="destructive"
              disabled={disabled}
              onConfirm={handleReset}
              successLabel="Timer reset"
            >
              Hold to reset
            </HoldButton>
          </div>
        )}
      </div>
    </section>
  )
}

function AdjustButton({
  deltaMinutes,
  disabled,
  onAdjust,
}: {
  deltaMinutes: number
  disabled: boolean
  onAdjust: (deltaMs: number) => Promise<void>
}) {
  return (
    <Button
      type="button"
      variant="outline"
      disabled={disabled}
      onClick={() => void onAdjust(minutesToDurationMs(deltaMinutes))}
    >
      {deltaMinutes < 0 ? <Minus /> : <Plus />}
      {Math.abs(deltaMinutes)} min
    </Button>
  )
}

function RoundLengthCard({
  tournament,
}: {
  tournament: PairingsBoard['tournament']
}) {
  const setRoundDuration = useMutation(api.tournaments.timer.setRoundDuration)
  const [minutes, setMinutes] = useState(
    String(
      durationMsToMinutes(
        tournament.roundDurationMs ?? DEFAULT_ROUND_DURATION_MS,
      ),
    ),
  )
  const { busy, run } = useBusyAction()
  const parsed = Number.parseInt(minutes, 10)
  const valid =
    Number.isInteger(parsed) && parsed >= MIN_MINUTES && parsed <= MAX_MINUTES

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    await run(async () => {
      await setRoundDuration({
        tournamentId: tournament._id,
        durationMs: minutesToDurationMs(parsed),
      })
      toast.success('Round length saved.')
    }, 'Could not save round length.')
  }

  return (
    <section className="flex flex-col gap-4">
      <SectionHeader
        title="Round length"
        description="Pre-fills the timer when you start a round."
      />
      <div>
        <form onSubmit={handleSubmit} className="flex items-end gap-2">
          <Field className="w-24">
            <FieldLabel htmlFor="round-length-minutes">Minutes</FieldLabel>
            <Input
              id="round-length-minutes"
              type="number"
              inputMode="numeric"
              min={MIN_MINUTES}
              max={MAX_MINUTES}
              value={minutes}
              onChange={(event) => setMinutes(event.target.value)}
              disabled={busy}
            />
          </Field>
          <Button type="submit" variant="outline" disabled={busy || !valid}>
            Save
          </Button>
        </form>
        <FieldDescription className="mt-2">
          Between {MIN_MINUTES} minutes and {MAX_MINUTES / 60} hours.
        </FieldDescription>
      </div>
    </section>
  )
}
