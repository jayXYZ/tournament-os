import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Minus, Plus, Undo2 } from 'lucide-react'
import { useBroadcastObservation } from '@paper-pairings/core'
import {
  MAX_GAME_DRAWS,
  requiredGameWins,
} from '@paper-pairings/shared/match-structure'
import { scoreLine, seatLabel } from '../contracts'
import { Confirm } from '../confirm'
import { Observations } from './observations'
import { Correction } from './correction'
import type { Claim, Operator, Request, Seat } from '../contracts'
import type { Signal } from '../use-signal'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

type Props = {
  signal: Signal
  claim: Claim
  context: Request['context']
  view: Operator
  lost: (error?: unknown) => void
  submitted: (id: string) => void
}

// Remounted on any change of visit, account, grant or writer. Seat order
// never follows a camera swap. Only the small camera annotation moves.
export function ScoreControls({
  signal,
  claim,
  context,
  view,
  lost,
  submitted,
}: Props) {
  const write = useBroadcastObservation()
  const [buffer] = useState(
    () =>
      new Observations(view, {
        claim,
        context,
        active: signal.active,
        lost,
        send: (args, active) => {
          submitted(args.commandId)
          return write(args, active)
        },
      }),
  )
  useLayoutEffect(buffer.start, [buffer])
  useLayoutEffect(() => buffer.receive(view), [buffer, view])
  const { score, pending, locked } = useSyncExternalStore(
    buffer.subscribe,
    buffer.read,
    buffer.read,
  )
  // The server only returns acknowledgements for this writer generation.
  // The first staff command is always orientation. A hidden claim, failed
  // request or producer swap cannot substitute for its acknowledgement.
  const first = context.kind === 'staff' && !view.lastAcknowledgement
  const [question, setQuestion] = useState<number | null>(() =>
    context.kind === 'staff' && !first && !view.cameraLeft && !view.proposedLeft
      ? view.orientationRevision
      : null,
  )
  const choosing = first || question === view.orientationRevision
  const questionRevision = choosing ? view.orientationRevision : null
  const step = useRef<HTMLHeadingElement>(null)
  useLayoutEffect(() => {
    if (context.kind === 'staff') step.current?.focus()
  }, [context.kind, questionRevision])
  const change = buffer.change
  const {
    seatA,
    seatB,
    labelA,
    labelB,
    bestOf,
    undoKind,
    cameraLeft,
    proposedLeft,
  } = view
  const target = requiredGameWins(bestOf)
  const finished = Math.max(score.winsA, score.winsB) >= target
  const undoLabel =
    undoKind === 'win'
      ? 'game win'
      : undoKind === 'draw'
        ? 'draw'
        : undoKind === 'correct'
          ? 'correction'
          : 'life change'
  const undo = () => change({ kind: 'undo' })
  const canUndo = !pending && view.canUndo

  if (choosing)
    return (
      <section
        key={questionRevision}
        aria-label="Camera orientation"
        className="grid min-w-0 gap-4"
      >
        <div>
          <h2 tabIndex={-1} ref={step} className="font-semibold">
            Who is on camera left?
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            As seen by viewers. The producer checks your choice before it goes
            on air. Your controls stay in A, B order.
          </p>
        </div>
        {[seatA, seatB].map((seatId) => (
          <Button
            key={seatId}
            className="h-auto min-h-16 w-full min-w-0 py-3 whitespace-normal"
            variant="outline"
            disabled={pending}
            onClick={() => {
              change({
                kind: 'orient',
                seatId,
                orientationRevision: view.orientationRevision,
              })
              setQuestion(null)
            }}
          >
            <span className="wrap-anywhere">{seatLabel(view, seatId)}</span>
          </Button>
        ))}
        {!first && (cameraLeft || proposedLeft) && (
          <Button variant="outline" onClick={() => setQuestion(null)}>
            Cancel
          </Button>
        )}
      </section>
    )

  function player(seatId: Seat, name: string, life: number, wins: number) {
    const side = seatId === seatA ? 'A' : 'B'
    const title = side + ' · ' + name
    const won = wins + 1 === target
    return (
      <section
        aria-label={'Seat ' + title}
        className={cn(
          'grid min-w-0 grid-rows-[1fr_auto_auto_auto] gap-2 rounded-xl p-2 sm:p-3',
          side === 'A' ? 'bg-iris-a3' : 'bg-gray-a3',
        )}
      >
        <div className="grid content-start gap-1 px-1">
          <h3 className="text-sm leading-tight font-semibold wrap-anywhere">
            {title}
          </h3>
          <p className="text-xs text-muted-foreground">
            {wins} {wins === 1 ? 'win' : 'wins'}
            {cameraLeft === seatId && ' · On air left'}
          </p>
        </div>
        <strong
          className={cn(
            'text-center leading-none font-semibold tracking-tight wrap-anywhere tabular-nums',
            String(life).length <= 3
              ? 'text-5xl sm:text-6xl landscape:max-sm:text-4xl'
              : 'text-2xl',
          )}
        >
          {life}
          <span className="sr-only"> life</span>
        </strong>
        <div className="grid grid-cols-2 gap-1.5">
          {([-1, 1] as const).map((delta) => {
            const Icon = delta === -1 ? Minus : Plus
            return (
              <Button
                key={delta}
                aria-label={
                  (delta === 1 ? 'Add life to ' : 'Remove life from ') + title
                }
                variant={delta === 1 ? 'outline' : 'default'}
                className="h-[clamp(3.25rem,12dvh,6rem)] touch-manipulation px-0"
                disabled={locked || finished}
                onClick={() => change({ kind: 'life', seatId, delta })}
              >
                <Icon className="size-6" aria-hidden="true" />
              </Button>
            )
          })}
        </div>
        <Confirm
          title={'Game won by ' + title + '?'}
          action="Confirm win"
          detail={
            won
              ? 'This ends observed play. Life totals will stay as shown. Official results are separate.'
              : 'This adds one win and resets both players to 20 life.'
          }
          disabled={pending || finished}
          onConfirm={() => change({ kind: 'win', seatId })}
        >
          <Button
            aria-label={'Game won by ' + title}
            variant="outline"
            className="min-h-11 px-1"
            disabled={finished}
            aria-disabled={pending || finished}
          >
            Game won
          </Button>
        </Confirm>
      </section>
    )
  }
  return (
    <div className="grid min-w-0 gap-3">
      <div className="flex flex-wrap items-center justify-between gap-1 text-sm">
        <h2 tabIndex={-1} ref={step}>
          Best of {bestOf} · {scoreLine(score)}
        </h2>
        <p
          role="status"
          aria-atomic
          className={
            pending ? 'font-medium text-iris-11' : 'text-muted-foreground'
          }
        >
          {pending ? 'Saving…' : finished ? 'Play finished' : 'Synced'}
          <span className="sr-only">
            {' '}
            · A {score.lifeA} life, B {score.lifeB} life · Games{' '}
            {scoreLine(score)}
          </span>
        </p>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:gap-3">
        {player(seatA, labelA, score.lifeA, score.winsA)}
        {player(seatB, labelB, score.lifeB, score.winsB)}
      </div>
      <div className="flex flex-wrap gap-2">
        {undoKind && undoKind !== 'life' ? (
          <Confirm
            title={'Undo ' + undoLabel + '?'}
            action="Undo change"
            detail="Restore both life totals and the game score from before this change."
            disabled={!canUndo}
            onConfirm={undo}
          >
            <Button
              variant="outline"
              className="min-h-11 grow px-2"
              aria-disabled={!canUndo}
            >
              <Undo2 aria-hidden />
              Undo {undoLabel}
            </Button>
          </Confirm>
        ) : (
          <Button
            variant="outline"
            className="min-h-11 grow px-2"
            disabled={!canUndo}
            onClick={undo}
          >
            <Undo2 aria-hidden />
            Undo {undoKind ? 'life' : ''}
          </Button>
        )}
        <Confirm
          title="Record a drawn game?"
          action="Confirm draw"
          detail="Add one draw and reset both players to 20 life."
          disabled={pending || finished || score.draws >= MAX_GAME_DRAWS}
          onConfirm={() => change({ kind: 'draw' })}
        >
          <Button
            variant="outline"
            className="min-h-11 grow px-2"
            disabled={finished || score.draws >= MAX_GAME_DRAWS}
            aria-disabled={pending || finished || score.draws >= MAX_GAME_DRAWS}
          >
            Drawn game
          </Button>
        </Confirm>
      </div>
      {context.kind === 'desk' ? (
        <Correction
          view={view}
          disabled={pending}
          save={(values) => change({ kind: 'correct', values })}
        />
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
          <p className="min-w-0 wrap-anywhere">
            {proposedLeft && proposedLeft !== cameraLeft
              ? 'Suggested left · ' + seatLabel(view, proposedLeft)
              : cameraLeft
                ? 'Camera left · ' + seatLabel(view, cameraLeft)
                : 'No side on air'}
          </p>
          <Button
            variant="ghost"
            className="min-h-11"
            disabled={pending}
            onClick={() => setQuestion(view.orientationRevision)}
          >
            Check sides
          </Button>
        </div>
      )}
    </div>
  )
}
