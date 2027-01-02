import { useState } from 'react'
import { useMutation } from 'convex/react'
import { CalendarClock, Lock, LockOpen } from 'lucide-react'
import { toast } from 'sonner'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import {
  formatOpening,
  onDemandRegistration,
  registrationClosing,
  registrationOpening,
} from '@paper-pairings/shared/event-start'
import { OpeningTimeField } from './registration-choice'
import type { Doc } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { RegistrationChoice } from './registration-choice'
import { ConfirmActionDialog } from '@/components/shared/confirm-action-dialog'
import { Button } from '@/components/ui/button'
import { useBusyAction } from '@/hooks/use-busy-action'
import { useClientClock } from '@/hooks/use-client-clock'
import { venueInput, venueTimestamp } from '@/lib/venue-time'

// Whether players can register for an upcoming event, and the controls to open
// it, close it, or set when it opens. Closing a registration-only event
// completes it, so that stays with RegistrationControls.
export function RegistrationStatusBar({
  tournament,
}: {
  tournament: Doc<'tournaments'>
}) {
  const setRegistration = useMutation(api.tournaments.lifecycle.setRegistration)
  const { busy, run } = useBusyAction()
  const now = useClientClock({ enabled: tournament.onDemand !== undefined })
  // A session from a line takes its players from there.
  if (tournament.lifecycle !== 'upcoming' || tournament.formingFrom) return null

  const { registration, registrationOpensAt, onDemand, timeZone } = tournament
  const isOpen = registration === 'open'
  const opensAt = registrationOpening(tournament, now)
  const closesAt = registrationClosing(tournament)
  // An on-demand event past its last start takes nobody, whatever this says.
  const hoursOver = onDemandRegistration(tournament, now) === 'over'
  const save = async (next: RegistrationChoice, done: string) => {
    await setRegistration({ tournamentId: tournament._id, registration: next })
    toast.success(done)
  }
  const change = (next: 'open' | 'closed', done: string) =>
    void run(() => save(next, done), 'Could not change registration.')

  return (
    <section
      aria-label="Registration status"
      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3 text-sm"
    >
      <div className="min-w-0">
        <p role="status" className="font-medium">
          {opensAt !== null
            ? `${onDemand ? 'The line opens' : 'Registration opens'} ${formatOpening(opensAt, timeZone)}`
            : onDemand
              ? hoursOver
                ? 'The last start has passed'
                : isOpen
                  ? 'Players can join the line'
                  : 'Joining is paused'
              : isOpen
                ? 'Registration is open'
                : 'Registration is closed'}
        </p>
        {closesAt === null ? null : (
          <p className="text-muted-foreground">
            It closes {formatOpening(closesAt, timeZone)}.
          </p>
        )}
        {isOpen || hoursOver ? null : (
          <p className="text-muted-foreground">
            {onDemand
              ? 'Players can’t join, and those already waiting keep their place.'
              : 'Players can’t sign up.'}{' '}
            You can still add players and decide applications
            {onDemandRegistration(tournament, now) === 'open'
              ? '.'
              : ' during the event’s hours.'}
            {tournament.automaticWaitlist ? ' The waitlist is paused.' : ''}
          </p>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        {hoursOver ? null : isOpen ? (
          tournament.format === 'registration only' ? null : (
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() =>
                change(
                  'closed',
                  onDemand ? 'Joining paused.' : 'Registration closed.',
                )
              }
            >
              <Lock data-icon="inline-start" />
              {onDemand ? 'Pause joining' : 'Close registration'}
            </Button>
          )
        ) : (
          <>
            {onDemand ? null : (
              <OpeningTimeDialog
                tournament={tournament}
                disabled={busy}
                onSave={(next) => save(next, 'Opening time saved.')}
              />
            )}
            {registrationOpensAt === undefined ? null : (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => change('closed', 'Opening time removed.')}
              >
                Remove opening time
              </Button>
            )}
            <Button
              type="button"
              disabled={busy}
              onClick={() =>
                change(
                  'open',
                  onDemand ? 'Players can join again.' : 'Registration opened.',
                )
              }
            >
              <LockOpen data-icon="inline-start" />
              {onDemand
                ? 'Let players join'
                : opensAt === null
                  ? 'Open registration'
                  : 'Open now'}
            </Button>
          </>
        )}
      </div>
    </section>
  )
}

function OpeningTimeDialog({
  tournament,
  disabled,
  onSave,
}: {
  tournament: Doc<'tournaments'>
  disabled: boolean
  onSave: (registration: RegistrationChoice) => Promise<void>
}) {
  const { registrationOpensAt, timeZone } = tournament
  const saved =
    registrationOpensAt === undefined
      ? ''
      : venueInput(registrationOpensAt, timeZone)
  const [opensAt, setOpensAt] = useState(saved)
  return (
    <ConfirmActionDialog
      trigger={
        <Button type="button" variant="outline" disabled={disabled}>
          <CalendarClock data-icon="inline-start" />
          {saved ? 'Change opening time' : 'Set opening time'}
        </Button>
      }
      onOpenChange={(open) => {
        if (open) setOpensAt(saved)
      }}
      icon={<CalendarClock />}
      title="When should registration open?"
      description="Players see this time on the event page. Opening or closing registration yourself cancels it."
      actionLabel="Save"
      actionDisabled={!opensAt}
      failureMessage="Could not set the opening time."
      onConfirm={() => onSave({ opensAt: venueTimestamp(opensAt, timeZone) })}
    >
      <OpeningTimeField
        tournament={tournament}
        value={opensAt}
        onChange={setOpensAt}
      />
    </ConfirmActionDialog>
  )
}
