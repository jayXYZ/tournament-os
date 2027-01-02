import { useMutation } from 'convex/react'
import { Ban } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@paper-pairings/backend/convex/_generated/api'

import type { ManagedTournament } from '@/components/organizer-workspace/managed-event'
import { ConfirmActionDialog } from '@/components/shared/confirm-action-dialog'
import { Button } from '@/components/ui/button'

export function CancelTournamentButton({
  tournament,
}: {
  tournament: ManagedTournament
}) {
  const cancelTournament = useMutation(
    api.tournaments.lifecycle.cancelTournament,
  )

  const line = tournament.onDemand !== undefined
  const label = line ? 'Close line' : 'Cancel event'
  return (
    <ConfirmActionDialog
      trigger={
        <Button type="button" variant="outline">
          <Ban data-icon="inline-start" />
          {label}
        </Button>
      }
      icon={<Ban />}
      destructive
      title={
        line
          ? `Close the line for ${tournament.name}?`
          : `Cancel ${tournament.name}?`
      }
      description={
        line
          ? `Nobody else can join and no more sessions are created. Everyone waiting is released${tournament.entryFeeCents ? ' without being charged' : ''}. Sessions already created carry on. This cannot be undone.`
          : tournament.formingFrom
            ? `This session won’t be played. Its players are released${tournament.entryFeeCents ? ' without being charged' : ''} and have to join the line again. This cannot be undone.`
            : tournament.format === 'registration only'
              ? 'Registration ends and downloads stop. The roster remains in your workspace. This cannot be undone.'
              : 'The event ends immediately and no further rounds can be played. Registered players will see the event as cancelled. This cannot be undone.'
      }
      cancelLabel={line ? 'Keep it open' : 'Keep event'}
      actionLabel={label}
      failureMessage={
        line ? 'Could not close the line.' : 'Could not cancel tournament.'
      }
      onConfirm={async () => {
        await cancelTournament({ tournamentId: tournament._id })
        toast.success(line ? 'Line closed.' : 'Tournament cancelled.')
      }}
    />
  )
}
