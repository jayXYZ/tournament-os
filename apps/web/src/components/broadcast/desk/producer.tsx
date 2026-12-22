import { useLayoutEffect, useRef } from 'react'
import { useQuery_experimental as useObservation } from 'convex/react'
import { ArrowRight, Square } from 'lucide-react'
import { broadcast } from '../contracts'
import { useCommand, useSignal } from '../use-signal'
import { useWriter } from '../controller/use-writer'
import { useDeskAccount } from './account'
import { Notice, WithdrawalNotices, useSafetyActions } from './session'
import { Monitor } from './monitors'
import { Setup, StartProduction } from './setup'
import { OperatorPanel } from './operator'
import { TableInfo } from './design'
import { Selection } from './picker'
import type { Safety } from './session'
import type { Station } from './station'
import type { Desk, Source, Target } from '../contracts'
import type { Signal } from '../use-signal'
import type { Writer } from '../controller/use-writer'
import { Button } from '@/components/ui/button'

type EventInfo = { tournamentId: Target['tournamentId']; name: string }

export function Producer(props: EventInfo) {
  const account = useDeskAccount()
  return (
    <ProducerSession
      key={account.subject + ':' + props.tournamentId}
      {...props}
    />
  )
}

function ProducerSession({ tournamentId, name }: EventInfo) {
  const account = useDeskAccount()
  const signal = useSignal(account.subject)
  const memory = useWriter(signal, account)
  const result = useObservation({
    query: broadcast.console,
    args: signal.ready ? { tournamentId, nonce: signal.nonce } : 'skip',
  })
  const desk = result.status === 'success' ? result.data : null
  const safety = useSafetyActions(signal, desk, tournamentId)
  const action = useCommand(signal)
  const lastSource = useRef(desk?.source?.sourceId)
  const { busy, dismiss } = action
  useLayoutEffect(() => {
    if (!desk || busy || lastSource.current === desk.source?.sourceId) return
    lastSource.current = desk.source?.sourceId
    dismiss()
  }, [desk, busy, dismiss])
  // Rotating the URL remounts the desk but preserves the server's writer.
  // Require a totals check before resuming any interrupted local session.
  const visit = {
    ...signal,
    nonce: signal.nonce + '-' + (desk?.source?.sourceId ?? ''),
  }
  const writer: Writer = {
    ...memory,
    claim: (claim) => memory.claim(claim, visit.nonce),
  }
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
          safety={safety}
          action={action}
          name={name}
          tournamentId={tournamentId}
          signal={visit}
        />
      )}
    </div>
  )
}

// Keep focused controls visible when tabbing backwards past a wrapped
// toolbar. Short landscape viewports need the entire scroll area.
function useToolbar() {
  const bar = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const element = bar.current
    const scroller = element?.closest<HTMLElement>('[data-slot="admin-view"]')
    if (!scroller || !element) return
    const original = scroller.style.scrollPaddingTop
    const resize = () => {
      const height = element.offsetHeight
      const sticky = height * 2 < scroller.clientHeight
      element.style.position = sticky ? 'sticky' : 'relative'
      scroller.style.scrollPaddingTop = sticky ? height + 8 + 'px' : original
    }
    const observer = new ResizeObserver(resize)
    observer.observe(scroller)
    observer.observe(element)
    resize()
    return () => {
      observer.disconnect()
      scroller.style.scrollPaddingTop = original
    }
  }, [])
  return bar
}

function LiveDesk({
  name,
  tournamentId,
  desk,
  source,
  writer,
  signal,
  safety,
  action,
}: EventInfo & {
  action: Station['action']
  desk: Desk
  source: Source
  writer: Writer
  safety: Safety
  signal: Signal
}) {
  const bar = useToolbar()
  const { clear, withdraw, revoke, interruption } = safety
  const approve = useCommand(signal)
  const target = { tournamentId, sourceId: source.sourceId }
  const station: Station = {
    desk,
    source,
    target,
    action,
    signal,
    approve,
    withdraw,
    revoke,
  }
  const { preview, program, control, draftRevision } = desk
  const { programRevision } = source
  const ready =
    preview.graphic.kind !== 'blank' &&
    !preview.issue &&
    (preview.graphic.kind !== 'match' || preview.assignment?.trackable)
  // Replace the button on every new draft or program. Only a confirmed
  // keyboard Take of this same draft can restore its focus.
  const take = useRef<HTMLButtonElement>(null)
  const refocus = useRef<{ draft: number; program: number } | null>(null)
  useLayoutEffect(() => {
    const request = refocus.current
    if (!request || programRevision < request.program) return
    refocus.current = null
    if (
      request.program === programRevision &&
      request.draft === draftRevision &&
      document.activeElement === document.body
    )
      take.current?.focus()
  }, [action.busy, programRevision, draftRevision])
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
      <div
        ref={bar}
        className="sticky top-0 z-20 grid gap-2 border-b bg-background py-3"
      >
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
              ref={take}
              onKeyDown={(event) => {
                if (event.repeat) event.preventDefault()
              }}
              key={draftRevision + ':' + programRevision}
              variant="brand"
              disabled={
                !ready ||
                action.busy ||
                clear.busy ||
                withdraw.blocked ||
                approve.busy
              }
              onClick={(event) => {
                const keyboard = event.detail === 0
                void action.run(
                  broadcast.take,
                  { ...target, draftRevision, programRevision },
                  (ack) => {
                    if (keyboard)
                      refocus.current = {
                        draft: draftRevision,
                        program: ack.programRevision,
                      }
                  },
                  { guard: withdraw.safeToSend },
                )
              }}
            >
              Take
              <ArrowRight aria-hidden />
            </Button>
            <Button
              variant="destructive"
              className="focus-visible:outline-red-11"
              disabled={clear.busy}
              onClick={() =>
                clear.run(
                  target,
                  (latest) =>
                    latest.program.choice.kind === 'blank' &&
                    (latest.source?.sourceId !== target.sourceId ||
                      latest.source.programRevision > programRevision),
                )
              }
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
        {safety.pending && (
          <p role="status" className="text-sm">
            Wait for confirmation before leaving Broadcast. Hide the source in
            OBS if needed.
          </p>
        )}
        <Notice
          action={interruption}
          label="Interrupted request. Hide the source in OBS."
        />
        {withdraw.blocked && !withdraw.busy && (
          <p role="status" className="text-sm">
            Take paused. Resolve the withdrawal or choose a graphic that
            respects it.
          </p>
        )}
        <WithdrawalNotices action={withdraw} />
        <Notice action={approve} label="Approval unconfirmed." />
        <Notice action={revoke} label="Revocation unconfirmed." />
        <Notice
          action={clear}
          label="Clear unconfirmed. Hide the source in OBS."
        />
      </div>
      <div className="grid min-w-0 gap-5 md:grid-cols-2">
        <Monitor value={preview} />
        <Monitor value={program} live />
      </div>
      <Selection station={station} />
      <div className="grid min-w-0 gap-6 border-t pt-5 md:grid-cols-2">
        <div className="grid min-w-0 content-start gap-5">
          {preview.assignment ? (
            <TableInfo
              key={preview.assignment.assignmentId}
              station={station}
              row={preview.assignment}
              preview
            />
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
              <TableInfo
                key={other.assignmentId}
                station={station}
                row={other}
              />
            </div>
          )}
          {controlled && (
            <div className="grid gap-2 border-t pt-4">
              <h2 className="text-sm text-muted-foreground">
                Controlled table
              </h2>
              <TableInfo
                key={controlled.assignmentId}
                station={station}
                row={controlled}
              />
            </div>
          )}
        </div>
        <OperatorPanel station={station} writer={writer} />
      </div>
    </div>
  )
}
