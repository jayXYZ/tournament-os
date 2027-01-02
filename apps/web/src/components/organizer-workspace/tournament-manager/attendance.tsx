import { useId, useRef, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useMutation } from 'convex/react'
import { toast } from 'sonner'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import type { FunctionReturnType } from 'convex/server'
import type {
  Doc,
  Id,
} from '@paper-pairings/backend/convex/_generated/dataModel'
import { Countdown } from '@/components/on-demand/countdown'
import { ConfirmActionDialog } from '@/components/shared/confirm-action-dialog'
import { decklistTag } from '@/components/shared/decklist-window'
import { SectionHeader } from '@/components/shared/section-header'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { useBusyAction } from '@/hooks/use-busy-action'

const roster = api.tournaments.registrations
type Summary = FunctionReturnType<typeof roster.getAttendance>

export function AwaitingLink({
  publicCode,
  awaiting,
}: {
  publicCode: string
  awaiting: number
}) {
  return (
    <Link
      to="/admin/tournaments/$tournamentId/registrations"
      params={{ tournamentId: publicCode }}
      search={{ status: 'awaiting_check_in' }}
      className="text-sm font-medium underline underline-offset-4"
    >
      {awaiting} awaiting check-in
    </Link>
  )
}

export function AttendanceSummary({
  tournamentId,
  summary,
  line = false,
  forming = false,
  onShowAwaiting,
}: {
  tournamentId: Id<'tournaments'>
  onShowAwaiting: () => void
  summary: Summary
  // An on-demand event's line, whose sessions check players in.
  line?: boolean
  // A session its line still sends players to.
  forming?: boolean
}) {
  const configure = useMutation(roster.setCheckInEnabled)
  const { busy, run } = useBusyAction()
  const { checkInEnabled, canConfigure, checkedIn, included, awaiting } =
    summary
  // A closed line has nobody left to check in.
  if (!canConfigure && (line || !checkInEnabled)) return null
  const needsConfirmation = checkInEnabled && checkedIn + included > 0
  const label = checkInEnabled ? 'Turn off check-in' : 'Enable check-in'
  const change = async () => {
    await configure({
      tournamentId,
      enabled: !checkInEnabled,
      confirmDisable: needsConfirmation,
    })
    toast.success(checkInEnabled ? 'Check-in turned off.' : 'Check-in enabled.')
  }
  const failure = 'Could not change check-in.'
  return (
    <section className="flex flex-col gap-2">
      <SectionHeader
        title={`Player check-in · ${checkInEnabled ? 'On' : 'Off'}`}
        description={
          line && canConfigure
            ? checkInEnabled
              ? 'Players check themselves in once they have a seat, or staff do it from the session. Anyone who runs out of time is replaced by the next player in line.'
              : 'Sessions start as soon as they are created, and no-shows are not replaced.'
            : forming && canConfigure && checkInEnabled
              ? 'Players can check themselves in. The session starts once it is full and everyone is checked in.'
              : canConfigure
                ? 'When enabled, staff must check in or explicitly include each active player before the first meeting, draft or pairing.'
                : summary.canRecord
                  ? 'Review attendance before pairing. Seats already drawn do not change.'
                  : summary.frozenAtStart
                    ? 'Attendance at the start of round one.'
                    : 'Attendance is closed.'
        }
        actions={
          canConfigure &&
          (needsConfirmation ? (
            <ConfirmActionDialog
              trigger={
                <Button variant="outline" size="sm">
                  {label}
                </Button>
              }
              title="Turn off check-in?"
              description="Play can start without attendance review. Turning it back on restores decisions for players who kept their seats. Activity history stays available."
              actionLabel={label}
              failureMessage={failure}
              onConfirm={change}
            />
          ) : (
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => void run(change, failure)}
            >
              {label}
            </Button>
          ))
        }
      />
      {!line && (checkInEnabled || checkedIn + included > 0) ? (
        <div
          id="attendance-summary"
          tabIndex={-1}
          role="status"
          aria-atomic="true"
          className="flex flex-wrap gap-x-4 gap-y-1 text-sm tabular-nums"
        >
          <span>{checkedIn} checked in</span>
          <span>{included} included by override</span>
          {summary.canRecord && awaiting > 0 ? (
            <button
              type="button"
              className="font-medium underline underline-offset-4"
              onClick={onShowAwaiting}
            >
              {awaiting} awaiting check-in
            </button>
          ) : (
            <span>
              {awaiting}{' '}
              {summary.canRecord ? 'awaiting check-in' : 'without a decision'}
            </span>
          )}
        </div>
      ) : null}
    </section>
  )
}

type Registration = Doc<'tournamentRegistrations'>
type Decision = NonNullable<Registration['attendance']> | null

export function AttendanceControl({
  registration,
  name,
  editable,
}: {
  registration: Registration
  name: string
  editable: boolean
}) {
  const record = useMutation(roster.setAttendance)
  const { busy, run } = useBusyAction()
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const checkInButton = useRef<HTMLButtonElement>(null)
  const reasonId = useId()
  const triggerId = `attendance-${registration._id}`
  const {
    attendance,
    checkInBy,
    _id,
    tournamentId,
    attendanceRevision = 0,
  } = registration
  const arrived = attendance?.kind === 'checked_in'
  const override = attendance?.kind === 'override'
  const reasonChanged = reason.trim() !== (override ? attendance.reason : '')
  const canOverride = reasonChanged && reason.trim().length > 0
  const status = arrived
    ? 'Checked in'
    : override
      ? 'Included by override'
      : 'Awaiting check-in'
  const player = `${name} ${decklistTag(_id)}`
  const action = arrived
    ? 'Undo check-in'
    : override
      ? 'Review override'
      : 'Check in'
  const save = (decision: Decision) =>
    void run(async () => {
      await record({
        registrationId: _id,
        tournamentId,
        expectedRevision: attendanceRevision,
        decision,
      })
      toast.success(
        `${player} · ${decision?.kind === 'checked_in' ? 'Checked in' : decision ? 'Included by override' : 'Awaiting check-in'}`,
      )
      setOpen(false)
    }, 'Could not update attendance.')
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-xs text-muted-foreground">
        {!attendance && checkInBy !== undefined ? (
          <>
            <Countdown by={checkInBy} /> left to check in
          </>
        ) : (
          status
        )}
      </span>
      {editable ? (
        <Dialog
          open={open}
          onOpenChange={(next) => {
            if (busy) return
            if (next) setReason(override ? attendance.reason : '')
            setOpen(next)
          }}
        >
          <DialogTrigger asChild>
            <Button
              id={triggerId}
              variant="outline"
              size="sm"
              aria-label={`${action} · ${player}`}
            >
              {action}
            </Button>
          </DialogTrigger>
          <DialogContent
            className="max-h-[90dvh] overflow-y-auto"
            onOpenAutoFocus={(event) => {
              if (!attendance && checkInButton.current) {
                event.preventDefault()
                checkInButton.current.focus()
              }
            }}
            onCloseAutoFocus={(event) => {
              // Updating a filtered row can remove its trigger before Radix
              // restores focus. Fall back to the live totals in that case.
              const trigger = document.getElementById(triggerId)
              const target =
                trigger ?? document.getElementById('attendance-summary')
              if (target) {
                event.preventDefault()
                target.focus()
              }
            }}
          >
            <DialogHeader>
              <DialogTitle className="pr-6 wrap-anywhere">{player}</DialogTitle>
              <DialogDescription>
                {status}. Confirm the registration tag before updating
                attendance.
              </DialogDescription>
            </DialogHeader>
            <form
              className="grid gap-4"
              onSubmit={(event) => {
                event.preventDefault()
                if (!busy && canOverride)
                  save({ kind: 'override', reason: reason.trim() })
              }}
            >
              {arrived ? null : (
                <Field>
                  <FieldLabel htmlFor={reasonId}>
                    Reason for including without check-in
                  </FieldLabel>
                  <Input
                    id={reasonId}
                    maxLength={300}
                    value={reason}
                    disabled={busy}
                    onChange={(event) => setReason(event.target.value)}
                  />
                </Field>
              )}
              <DialogFooter className="sm:flex-wrap">
                {attendance ? (
                  <Button
                    type="button"
                    disabled={busy || reasonChanged}
                    variant="outline"
                    onClick={() => save(null)}
                  >
                    {arrived ? 'Undo check-in' : 'Undo override'}
                  </Button>
                ) : null}
                {arrived ? null : (
                  <>
                    <Button
                      disabled={busy || !canOverride}
                      variant="outline"
                      type="submit"
                    >
                      {override ? 'Update reason' : 'Include without check-in'}
                    </Button>
                    <Button
                      type="button"
                      disabled={busy || reasonChanged}
                      ref={checkInButton}
                      onClick={() => save({ kind: 'checked_in' })}
                    >
                      Check in
                    </Button>
                  </>
                )}
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      ) : null}
    </div>
  )
}
