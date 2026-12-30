import { useMutation } from 'convex/react'
import { Globe } from 'lucide-react'
import { toast } from 'sonner'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { useEventSeries } from '../use-event-series'
import type { Doc } from '@paper-pairings/backend/convex/_generated/dataModel'
import { ConfirmActionDialog } from '@/components/shared/confirm-action-dialog'
import { Button } from '@/components/ui/button'

export function PublishTournamentButton({
  tournament,
}: {
  tournament: Doc<'tournaments'>
}) {
  const publishTournament = useMutation(
    api.tournaments.lifecycle.publishTournament,
  )

  const series = useEventSeries(tournament)

  if (tournament.lifecycle !== 'setup') {
    return null
  }

  // Publishing one start time publishes them all.
  const sessions = tournament.onDemand
    ? 1
    : (series?.upcoming.filter(
        ({ lifecycle, onDemand }) => lifecycle === 'setup' && !onDemand,
      ).length ?? 1)
  const roster = tournament.format === 'registration only'
  return (
    <ConfirmActionDialog
      trigger={
        <Button type="button" variant="outline" disabled={series === undefined}>
          <Globe data-icon="inline-start" />
          Publish
        </Button>
      }
      icon={<Globe />}
      title={
        series && sessions > 1
          ? `Publish ${sessions} sessions of ${series.name}?`
          : `Publish ${tournament.name}?`
      }
      description="Publishing opens registration. Who can see the event is controlled by its visibility setting: public events appear in listings, unlisted events are reachable by link, and private events stay hidden."
      actionLabel="Publish"
      failureMessage={
        roster ? 'Could not publish event.' : 'Could not publish tournament.'
      }
      onConfirm={async () => {
        await publishTournament({ tournamentId: tournament._id })
        toast.success(
          sessions > 1
            ? `${sessions} sessions published.`
            : roster
              ? 'Event published.'
              : 'Tournament published.',
        )
      }}
    />
  )
}
