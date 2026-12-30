import { useMutation } from 'convex/react'
import { Ban } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import { useEventSeries } from '../use-event-series'

import type { Doc } from '@paper-pairings/backend/convex/_generated/dataModel'
import { ConfirmActionDialog } from '@/components/shared/confirm-action-dialog'
import { Button } from '@/components/ui/button'

export function CancelTournamentButton({
  tournament,
}: {
  tournament: Doc<'tournaments'>
}) {
  const cancelTournament = useMutation(
    api.tournaments.lifecycle.cancelTournament,
  )

  const series = useEventSeries(tournament)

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
              tournament.lifecycle !== 'in_progress' &&
              !tournament.draftStarted &&
              tournament.confirmedRegistrationCount < tournament.playerCapacity
                ? ' If no other session is open, Keep running turns off too.'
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
