import { Fragment, useEffect, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { useLiveAlert, useMyAlerts } from '@paper-pairings/core'
import { useConvexConnectionState } from 'convex/react'
import { AlertToast } from './alert-toast'
import { useMatchSurface } from './match-surface'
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
  const visit = useTabVisit()
  // A hidden tab stops listening. Coming back sets a new baseline, as a
  // reconnect does, so nothing it missed is replayed. Both numbers only grow,
  // so each baseline is a new subscription. Repeating an earlier one could
  // start from the result Convex still holds for it.
  const events = useMyAlerts(visit === null ? null : visit + connectionCount)
  return events?.map((event) => (
    <EventAlert
      key={event.myRegistrationId}
      event={event}
      active={visit !== null && isWebSocketConnected}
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

let visits = 0

// A new number each time the tab comes into view, and null while it is hidden.
function useTabVisit() {
  const [visit, setVisit] = useState(() =>
    typeof document === 'undefined' || document.hidden ? null : ++visits,
  )
  useEffect(() => {
    const update = () => setVisit(document.hidden ? null : ++visits)
    document.addEventListener('visibilitychange', update)
    return () => document.removeEventListener('visibilitychange', update)
  }, [])
  return visit
}
