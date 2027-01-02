import { useMutation } from 'convex/react'
import { Ban } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import { hasOpenSeat } from '@paper-pairings/shared/event-start'
import { useEventSeries } from '../use-event-series'

import type { EventSeries } from '../use-event-series'
import type { ManagedTournament } from '@/components/organizer-workspace/managed-event'
import { ConfirmActionDialog } from '@/components/shared/confirm-action-dialog'
import { Button } from '@/components/ui/button'
import { useClientClock } from '@/hooks/use-client-clock'

// Cancelling a session with room stops a series that has no other (the
// backend's sessionTakenAway): room now, or once the series opens. One with
// registration closed still counts.
function couldBeLastWithRoom(
  tournament: ManagedTournament,
  repeatHours: EventSeries['repeatHours'],
  now: number,
) {
  return (
    tournament.lifecycle === 'setup' ||
    (tournament.onDemand !== undefined &&
      !tournament.inviteOnly &&
      !!repeatHours &&
      hasOpenSeat(
        { ...tournament, registration: 'open' },
        tournament.confirmedRegistrationCount,
        Math.max(now, repeatHours.opensAt),
      ))
  )
}

export function CancelTournamentButton({
  tournament,
}: {
  tournament: ManagedTournament
}) {
  const cancelTournament = useMutation(
    api.tournaments.lifecycle.cancelTournament,
  )

  const series = useEventSeries(tournament)
  const now = useClientClock({ enabled: !!series?.repeats })

  return (
    <ConfirmActionDialog
      trigger={
        <Button type="button" variant="outline">
          <Ban data-icon="inline-start" />
          Cancel event
        </Button>
      }
      icon={<Ban />}
      destructive
      title={`Cancel ${tournament.name}?`}
      description={
        tournament.format === 'registration only'
          ? 'Registration ends and downloads stop. The roster remains in your workspace. This cannot be undone.'
          : `The event ends immediately and no further rounds can be played. Registered players will see the event as cancelled. This cannot be undone.${
              series?.repeats &&
              couldBeLastWithRoom(tournament, series.repeatHours, now)
                ? ' If no other session has room, Keep running turns off too.'
                : ''
            }`
      }
      cancelLabel="Keep event"
      actionLabel="Cancel event"
      failureMessage="Could not cancel tournament."
      onConfirm={async () => {
        await cancelTournament({ tournamentId: tournament._id })
        toast.success('Tournament cancelled.')
      }}
    />
  )
}
