import { Fragment, useEffect, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import {
  mutationErrorMessage,
  useCheckInSelf,
  useLiveAlert,
  useMyAlerts,
} from '@paper-pairings/core'
import { useConvexConnectionState } from 'convex/react'
import { toast } from 'sonner'
import { AlertToast } from './alert-toast'
import { useMatchSurface } from './match-surface'
import { useSeatCardSeen } from './seat-surface'
import type { MyAlertEvent } from '@paper-pairings/core'
import { useAppAuth } from '@/lib/use-app-auth'

/**
 * Every alert a signed-in player sees on the website, mounted once at the
 * root. To add one, write a component that subscribes to its own state and
 * returns an <AlertToast>, then render it here.
 */
export function PlayerAlerts() {
  const { userId } = useAppAuth()
  if (!userId) return null
  return (
    <Fragment key={userId}>
      <PlayingAlerts />
    </Fragment>
  )
}

// Start, pairings, round clock and missing result, for each event the player
// is in.
function PlayingAlerts() {
  const { connectionCount, isWebSocketConnected } = useConvexConnectionState()
  const visible = useTabVisible()
  // A hidden tab stops listening. Coming back sets a new baseline, as a
  // reconnect does, so nothing it missed is replayed.
  const events = useMyAlerts(visible ? Math.max(1, connectionCount) : null)
  return events?.map((event) => (
    <Fragment key={event.myRegistrationId}>
      <EventAlert event={event} active={visible && isWebSocketConnected} />
      {event.kind !== 'match' && event.checkIn && (
        <SeatAlert event={event} due={event.checkIn} />
      )}
    </Fragment>
  ))
}

function EventAlert({
  event,
  active,
}: {
  event: MyAlertEvent
  active: boolean
}) {
  const navigate = useNavigate()
  const surface = useMatchSurface(event.myRegistrationId)
  const { alert, dismiss } = useLiveAlert(
    event,
    active,
    surface?.onMatch ?? false,
  )
  const matchId = event.kind === 'match' ? event.match._id : ''
  return (
    <AlertToast
      alert={
        alert && {
          id: [event.myRegistrationId, alert.kind, matchId].join('/'),
          kind: alert.kind,
          text: alert.text,
          detail: event.tournament.name,
          announceOnly: !alert.toast,
          action: {
            label: 'View match',
            run: () =>
              surface
                ? surface.open()
                : void navigate({
                    to: '/tournaments/$tournamentId/play',
                    params: { tournamentId: event.publicCode },
                  }),
          },
        }
      }
      onClose={dismiss}
    />
  )
}

// An on-demand event gave the player a seat. Unlike the others this is no
// passing notice: it stays until they check in, lose the seat or close it, and
// a page opened later still shows it. Quiet hours don't apply, since the
// player is waiting for it.
function SeatAlert({
  event,
  due,
}: {
  event: MyAlertEvent
  due: NonNullable<Exclude<MyAlertEvent, { kind: 'match' }>['checkIn']>
}) {
  const navigate = useNavigate()
  const checkIn = useCheckInSelf()
  const seen = useSeatCardSeen(due.tournamentId)
  return (
    <AlertToast
      alert={{
        id: `${event.myRegistrationId}/seat/${due.tournamentId}/${due.by}`,
        kind: 'session',
        text: `You have a seat in ${event.tournament.name}`,
        detail: `Check in by ${formatClock(due.by)} to keep it.`,
        deadline: due.by,
        persist: true,
        announceOnly: seen,
        action: {
          label: 'Check in',
          run: () => {
            checkIn({ tournamentId: due.tournamentId }).catch(
              (error: unknown) =>
                toast.error(
                  mutationErrorMessage(error, 'Could not check you in.'),
                ),
            )
            // The page says who they are waiting for, or why it failed.
            void navigate({
              to: '/tournaments/$tournamentId',
              params: { tournamentId: event.publicCode },
            })
          },
        },
      }}
    />
  )
}

// On the player's own clock, which is the one they are watching.
function formatClock(at: number) {
  return new Intl.DateTimeFormat('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  }).format(at)
}

function useTabVisible() {
  const [visible, setVisible] = useState(
    () => typeof document !== 'undefined' && !document.hidden,
  )
  useEffect(() => {
    const update = () => setVisible(!document.hidden)
    document.addEventListener('visibilitychange', update)
    return () => document.removeEventListener('visibilitychange', update)
  }, [])
  return visible
}
