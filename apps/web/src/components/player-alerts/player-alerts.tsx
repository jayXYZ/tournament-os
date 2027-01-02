import { Fragment, useSyncExternalStore } from 'react'
import { useLocation, useNavigate } from '@tanstack/react-router'
import { useLiveAlert, useMyAlerts } from '@paper-pairings/core'
import { AlertToast } from './alert-toast'
import { useMatchSurface } from './match-surface'
import type { MyAlertEvent } from '@paper-pairings/core'
import { useConnectionState } from '@/hooks/use-connection-state'
import { useAppAuth } from '@/lib/use-app-auth'

/**
 * Every alert a signed-in player sees on the website, mounted once at the
 * root. The organizer workspace shows and reads none: an organizer running an
 * event changes the very state these follow. To add one, write a component
 * that subscribes to its own state and returns an <AlertToast>, then render it
 * here.
 */
export function PlayerAlerts() {
  const { userId } = useAppAuth()
  const organizing = useLocation({
    select: ({ pathname }) => /^\/admin(\/|$)/i.test(pathname),
  })
  if (!userId || organizing) return null
  return (
    <Fragment key={userId}>
      <PlayingAlerts />
    </Fragment>
  )
}

// Start, pairings, round clock and missing result, for each event the player
// is in.
function PlayingAlerts() {
  const { connectionCount, isWebSocketConnected } = useConnectionState()
  const visible = useTabVisible()
  // A hidden tab keeps listening but shows nothing, so coming back needs no
  // new read and replays nothing it missed. Only a new connection asks again:
  // Convex still holds the result from before the gap, and starting from that
  // would make everything since look new.
  const events = useMyAlerts(connectionCount)
  return events?.map((event) => (
    <EventAlert
      key={event.myRegistrationId}
      event={event}
      active={visible && isWebSocketConnected}
    />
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

// Whether the tab is in view.
function useTabVisible() {
  return useSyncExternalStore(
    onVisibilityChange,
    () => !document.hidden,
    () => false,
  )
}

function onVisibilityChange(update: () => void) {
  document.addEventListener('visibilitychange', update)
  return () => document.removeEventListener('visibilitychange', update)
}
