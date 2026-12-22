import { useState } from 'react'
import { mutationErrorMessage } from '@paper-pairings/core'
import { ownsControl, scoreLine } from '../contracts'
import { ScoreControls } from './score-controls'
import type { Claim, Operator, Request } from '../contracts'
import type { Signal } from '../use-signal'
import { Button } from '@/components/ui/button'

type Session = {
  claim: Claim
  visit: string
  attempted?: string
  problem?: string
}

// Only the component for this account and event holds the writer token.
// A fresh read after a gap cannot by itself arm the controls again.
export function useWriter(signal: Signal) {
  const [session, set] = useState<Session | null>(null)
  return {
    session,
    claim: (claim: Claim) => set({ claim, visit: signal.nonce }),
    submitted: (attempted: string) =>
      set((last) => last && { ...last, attempted }),
    lost: (error?: unknown) => {
      set(
        (last) =>
          last && {
            ...last,
            visit: '',
            problem: mutationErrorMessage(
              error,
              'Could not confirm the last change.',
            ),
          },
      )
      signal.refresh()
    },
  }
}
export type Writer = ReturnType<typeof useWriter>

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
          <h2 className="font-semibold">Check the table before resuming</h2>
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
          onClick={() => writer.claim(session.claim)}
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
      view={view}
      context={context}
      lost={writer.lost}
      submitted={writer.submitted}
    />
  )
}
