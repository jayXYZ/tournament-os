import { useLayoutEffect, useRef } from 'react'
import { ownsControl, scoreLine } from '../contracts'
import { ScoreControls } from './score-controls'
import type { Writer } from './use-writer'
import type { Operator, Request } from '../contracts'
import type { Signal } from '../use-signal'
import { Button } from '@/components/ui/button'

export function WriterControls({
  signal,
  context,
  view,
  writer,
}: {
  signal: Signal
  context: Request['context']
  view: Operator
  writer: Writer
}) {
  const session = writer.session
  const check = useRef<HTMLHeadingElement>(null)
  const review = session && session.visit !== signal.nonce
  useLayoutEffect(() => {
    if (review && context.kind === 'staff') check.current?.focus()
  }, [review, context.kind])
  if (!session || !ownsControl(view, session.claim))
    return (
      <p role="status" className="text-sm">
        Read only. Another session controls this table. Ask an admin to grant
        control again if you need to replace it.
      </p>
    )
  if (session.visit !== signal.nonce)
    return (
      <section className="grid gap-3 text-sm">
        <div role="alert" className="grid gap-1">
          <h2 ref={check} tabIndex={-1} className="font-semibold">
            Check the table before resuming
          </h2>
          {session.problem && <p>{session.problem}</p>}
          <p>
            Unsent taps were discarded.{' '}
            {session.attempted &&
              (session.attempted === view.lastAcknowledgement?.commandId
                ? 'The last submitted change was saved.'
                : 'The last submission is unconfirmed and could still arrive.')}
          </p>
        </div>
        <div className="grid gap-1 rounded-lg bg-gray-a3 p-3 wrap-anywhere tabular-nums">
          <p>
            A · {view.labelA} · {view.observed.lifeA} life
          </p>
          <p>
            B · {view.labelB} · {view.observed.lifeB} life
          </p>
          <p>Games {scoreLine(view.observed)}</p>
        </div>
        <p>
          {context.kind === 'staff'
            ? 'If the totals differ, ask the desk to take over and correct them.'
            : 'If needed, use Correct totals after resuming.'}
        </p>
        <Button
          className="min-h-11"
          onClick={() => writer.resume(signal.nonce)}
        >
          Totals checked
        </Button>
      </section>
    )
  return (
    <ScoreControls
      key={
        signal.nonce + '-' + view.controlRevision + '-' + view.writerGeneration
      }
      signal={signal}
      claim={session.claim}
      resumed={!!session.resumed}
      view={view}
      context={context}
      lost={writer.lost}
      submitted={writer.submitted}
    />
  )
}
