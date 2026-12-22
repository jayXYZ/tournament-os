import { useViewerAuthGate } from '@paper-pairings/core'
import { useQuery_experimental as useObservation } from 'convex/react'
import { ArrowRight, Square } from 'lucide-react'
import { broadcast } from '../contracts'
import { useCommand, useSignal } from '../use-signal'
import { useWriter } from '../controller/writer'
import { Monitor } from './monitors'
import { Setup, StartProduction } from './setup'
import { OperatorPanel } from './operator'
import { TableInfo } from './design'
import { Selection } from './picker'
import type { Station } from './station'
import type { Desk, Source, Target } from '../contracts'
import type { Signal } from '../use-signal'
import type { Writer } from '../controller/writer'
import { useAppAuth } from '@/lib/use-app-auth'
import { Button } from '@/components/ui/button'
import { UnverifiedViewerEmpty } from '@/components/shared/viewer-unverified'

type EventInfo = { tournamentId: Target['tournamentId']; name: string }

export function Producer({ tournamentId, name }: EventInfo) {
  const auth = useAppAuth()
  const viewer = useViewerAuthGate(auth)
  if (viewer === 'unverified') return <UnverifiedViewerEmpty />
  if (!auth.userId)
    return <p role="status">Sign in to use the producer desk.</p>
  return (
    <ProducerSession
      key={auth.userId + '-' + tournamentId}
      tournamentId={tournamentId}
      name={name}
      verified={viewer === 'ready'}
      subject={auth.userId}
    />
  )
}

function ProducerSession({
  tournamentId,
  name,
  subject,
  verified,
}: EventInfo & { subject: string; verified: boolean }) {
  const signal = useSignal(subject, verified)
  const result = useObservation({
    query: broadcast.console,
    args: signal.ready ? { tournamentId, nonce: signal.nonce } : 'skip',
  })
  const desk = result.status === 'success' ? result.data : null
  // Rotating the URL remounts the desk but preserves the server's writer.
  // Require a totals check before resuming any interrupted local session.
  const visit = {
    ...signal,
    nonce: signal.nonce + '-' + (desk?.source?.sourceId ?? ''),
  }
  const writer = useWriter(visit)
  return (
    <div
      data-sentry-block
      className="grid min-w-0 gap-5 [--ring:var(--iris-11)]"
    >
      {!desk?.source && (
        <div>
          <p className="text-sm text-muted-foreground wrap-anywhere">{name}</p>
          <h1 className="text-2xl font-semibold">Broadcast</h1>
        </div>
      )}
      {!signal.ready ? (
        <p role="status">
          {signal.status} · If the output is unsafe, hide the source in OBS now.
        </p>
      ) : result.status === 'pending' ? (
        <p role="status">Checking broadcast…</p>
      ) : !desk ? (
        <div role="alert">
          Desk unavailable. Check your access and hide the source in OBS if
          needed.{' '}
          <Button variant="outline" onClick={signal.refresh}>
            Check again
          </Button>
        </div>
      ) : !desk.source ? (
        <StartProduction
          desk={desk}
          signal={signal}
          tournamentId={tournamentId}
        />
      ) : (
        <LiveDesk
          key={visit.nonce}
          desk={desk}
          source={desk.source}
          writer={writer}
          name={name}
          tournamentId={tournamentId}
          signal={visit}
        />
      )}
    </div>
  )
}

function LiveDesk({
  name,
  tournamentId,
  desk,
  source,
  writer,
  signal,
}: EventInfo & {
  desk: Desk
  source: Source
  writer: Writer
  signal: Signal
}) {
  const action = useCommand(signal)
  const clear = useCommand(signal)
  const target = { tournamentId, sourceId: source.sourceId }
  const station: Station = { desk, source, target, action, signal }
  const { preview, program, control, draftRevision } = desk
  const { programRevision } = source
  const ready =
    preview.graphic.kind !== 'blank' &&
    !preview.issue &&
    (preview.graphic.kind !== 'match' || preview.assignment?.trackable)
  const other =
    program.assignment?.assignmentId !== preview.assignment?.assignmentId
      ? program.assignment
      : null
  const controlled =
    control?.assignment?.assignmentId !== preview.assignment?.assignmentId &&
    control?.assignment?.assignmentId !== program.assignment?.assignmentId
      ? control?.assignment
      : null
  return (
    <div className="grid min-w-0 gap-5">
      <div className="sticky top-0 z-20 grid gap-2 border-b bg-background py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h1 className="text-xl font-semibold">Broadcast</h1>
            <p className="max-w-sm truncate text-sm text-muted-foreground">
              {name}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Setup station={station} />
            <Button
              variant="brand"
              disabled={!ready || action.busy || clear.busy}
              onClick={() =>
                void action.run(broadcast.take, {
                  ...target,
                  draftRevision,
                  programRevision,
                })
              }
            >
              Take
              <ArrowRight aria-hidden />
            </Button>
            <Button
              variant="destructive"
              className="focus-visible:outline-red-11"
              disabled={clear.busy}
              onClick={() => void clear.run(broadcast.clear, target)}
            >
              <Square aria-hidden />
              Clear
            </Button>
          </div>
        </div>
        {action.error && (
          <p role="alert" className="text-sm text-red-a11">
            {action.error}
          </p>
        )}
        {clear.error && (
          <p role="alert" className="text-sm text-red-a11">
            Clear unconfirmed. Hide the source in OBS. {clear.error}
          </p>
        )}
      </div>
      <div className="grid min-w-0 gap-5 md:grid-cols-2">
        <Monitor value={preview} />
        <Monitor value={program} live />
      </div>
      <Selection station={station} />
      <div className="grid min-w-0 gap-6 border-t pt-5 md:grid-cols-2">
        <div className="grid min-w-0 content-start gap-5">
          {preview.assignment ? (
            <TableInfo station={station} row={preview.assignment} preview />
          ) : (
            <div className="grid gap-1">
              <h2 className="font-semibold">
                {preview.choice.kind === 'test'
                  ? 'Test signal'
                  : 'Prepare a table'}
              </h2>
              <p className="text-sm text-muted-foreground">
                {preview.choice.kind === 'test'
                  ? 'Take this sample to check placement in OBS. Clear the output when finished.'
                  : 'Choose a released match or load the test signal to check your source.'}
              </p>
            </div>
          )}
          {other && (
            <div className="grid gap-2 border-t pt-4">
              <h2 className="text-sm text-muted-foreground">
                On air selection
              </h2>
              <TableInfo station={station} row={other} />
            </div>
          )}
          {controlled && (
            <div className="grid gap-2 border-t pt-4">
              <h2 className="text-sm text-muted-foreground">
                Controlled table
              </h2>
              <TableInfo station={station} row={controlled} />
            </div>
          )}
        </div>
        <OperatorPanel station={station} writer={writer} />
      </div>
    </div>
  )
}
