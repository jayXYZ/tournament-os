import { useState } from 'react'
import { useQuery } from 'convex/react'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import { broadcast } from '../contracts'
import { Confirm } from '../confirm'
import { WriterControls } from '../controller/writer'
import { approved } from './station'
import type { Assignment } from '../contracts'
import type { Writer } from '../controller/use-writer'
import type { Station } from './station'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'

type Props = { station: Station; writer: Writer }

function select(station: Station, row: Assignment) {
  return {
    ...station.target,
    assignmentId: row.assignmentId,
    appearanceRevision: row.appearanceRevision,
    controlRevision: station.desk.controlRevision,
  }
}

function Grant({ station, row }: { station: Station; row: Assignment }) {
  const [open, setOpen] = useState(false)
  const { target, action } = station
  const staff = useQuery(
    api.tournaments.eventStaff.manage,
    open ? { tournamentId: target.tournamentId } : 'skip',
  )
  const helpers = staff?.filter((person) => person.role === 'coverage')
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button disabled={action.busy} variant="outline">
          Grant phone control
        </Button>
      </DialogTrigger>
      <DialogContent data-sentry-block>
        <DialogHeader className="mr-7">
          <DialogTitle>Grant control · Table {row.table}</DialogTitle>
          <DialogDescription>
            Choosing a helper ends the current session, even on a different
            table. Saved totals stay in place. The helper claims this table from
            their staff board.
          </DialogDescription>
        </DialogHeader>
        {staff === undefined ? (
          <p role="status">Checking helpers…</p>
        ) : !helpers?.length ? (
          <p>Assign a visiting Coverage helper in tournament Settings first.</p>
        ) : (
          <ul className="grid gap-2">
            {helpers.map((helper) => (
              <li key={helper.assignmentId}>
                <Button
                  variant="outline"
                  className="h-auto min-h-11 w-full justify-start whitespace-normal"
                  disabled={action.busy}
                  onClick={() =>
                    void action.run(
                      broadcast.grantOperator,
                      { ...select(station, row), staffId: helper.assignmentId },
                      () => setOpen(false),
                    )
                  }
                >
                  <span className="min-w-0 wrap-anywhere">
                    {helper.name}
                    {helper.account !== null ? ' · #' + helper.account : ''}
                  </span>
                </Button>
              </li>
            ))}
          </ul>
        )}
        {action.error && (
          <p role="alert" className="text-red-a11">
            {action.error}
          </p>
        )}
      </DialogContent>
    </Dialog>
  )
}

function Assign({ station, writer, row }: Props & { row: Assignment }) {
  const { action, desk } = station
  const owned =
    writer.session?.claim.controlRevision === desk.controlRevision &&
    desk.control?.assignmentId === row.assignmentId &&
    desk.control.status === 'active'
  return (
    <div className="grid gap-2">
      <p className="text-sm font-medium wrap-anywhere">
        Table {row.table} · {row.labelA} / {row.labelB}
      </p>
      <div className="flex flex-wrap gap-2">
        {!owned && (
          <Confirm
            title={'Take over Table ' + row.table + '?'}
            action="Take over"
            detail="Only this tab will be able to change observed totals. This ends the current operator’s session and keeps all saved scores."
            disabled={action.busy}
            onConfirm={() =>
              void action.run(
                broadcast.takeOver,
                select(station, row),
                writer.claim,
                { retainClaim: true },
              )
            }
          >
            <Button variant="outline" disabled={action.busy}>
              Take over at desk
            </Button>
          </Confirm>
        )}
        {desk.canConfigure && <Grant station={station} row={row} />}
      </div>
    </div>
  )
}

export function OperatorPanel({ station, writer }: Props) {
  const { desk, signal, target } = station
  const { control, controlRevision } = desk
  const { revoke } = station
  const context = { kind: 'desk' as const, tournamentId: target.tournamentId }
  const current =
    writer.session?.claim.controlRevision === controlRevision &&
    control?.role === 'desk' &&
    control.status === 'active'
  const view = useQuery(
    broadcast.controller,
    current ? { context, nonce: signal.nonce } : 'skip',
  )
  const eligible = new Map<Assignment['assignmentId'], Assignment>()
  for (const row of [
    desk.preview.assignment,
    desk.program.assignment,
    control?.assignment,
  ]) {
    if (row?.trackable && approved(row)) eligible.set(row.assignmentId, row)
  }
  return (
    <section aria-label="Operator" className="grid min-w-0 content-start gap-4">
      <div className="grid gap-1">
        <h2 className="font-semibold">Operator</h2>
        {control ? (
          <div
            className="flex flex-wrap items-center justify-between gap-2"
            key={controlRevision}
          >
            <p role="status" className="min-w-0 text-sm wrap-anywhere">
              {control.assignment &&
                'Table ' + control.assignment.table + ' · '}
              {control.role === 'desk' ? 'Desk' : 'Phone'}
              {control.operatorName && ' · ' + control.operatorName}
              {' · '}
              {control.status === 'granted'
                ? 'Awaiting claim'
                : control.status === 'active'
                  ? 'Active'
                  : 'Unavailable'}
            </p>
            {desk.canConfigure && (
              <Button
                variant="destructive"
                className="focus-visible:outline-red-11"
                disabled={revoke.busy}
                onClick={() =>
                  revoke.run(
                    {
                      ...target,
                      assignmentId: control.assignmentId,
                      controlRevision,
                    },
                    (latest) =>
                      latest.control === null &&
                      latest.controlRevision > controlRevision,
                  )
                }
              >
                Revoke control
              </Button>
            )}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            {eligible.size
              ? 'No operator. Track play here or grant control to a Coverage helper.'
              : 'No operator. Confirm both players are willing to appear before assigning control.'}
          </p>
        )}
      </div>
      {current &&
        (view ? (
          <WriterControls
            signal={signal}
            writer={writer}
            view={view}
            context={context}
          />
        ) : (
          <p role="status">
            {view === null
              ? 'Control unavailable. Check the operator and table.'
              : 'Checking control…'}
          </p>
        ))}
      {[...eligible.values()].map((row) => (
        <Assign
          key={
            row.assignmentId +
            '-' +
            controlRevision +
            '-' +
            row.appearanceRevision
          }
          row={row}
          station={station}
          writer={writer}
        />
      ))}
    </section>
  )
}
