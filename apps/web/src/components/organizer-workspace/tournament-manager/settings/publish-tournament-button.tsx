import { useState } from 'react'
import { useMutation } from 'convex/react'
import { Globe } from 'lucide-react'
import { toast } from 'sonner'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { formatOpening } from '@paper-pairings/shared/event-start'
import { useEventSeries } from '../use-event-series'
import {
  RegistrationChoiceField,
  isComplete,
  openNow,
  toRegistrationChoice,
} from '../registration-choice'
import type { ReactElement } from 'react'
import type { Doc } from '@paper-pairings/backend/convex/_generated/dataModel'
import { ConfirmActionDialog } from '@/components/shared/confirm-action-dialog'
import { Button } from '@/components/ui/button'

// Publishes an event, asking when players can register for it.
export function PublishTournamentButton({
  tournament,
  trigger,
}: {
  tournament: Pick<
    Doc<'tournaments'>,
    | '_id'
    | 'name'
    | 'lifecycle'
    | 'format'
    | 'seriesId'
    | 'onDemand'
    | 'startDate'
    | 'timeZone'
    | 'registrationClosesAt'
  >
  trigger?: ReactElement
}) {
  const publishTournament = useMutation(
    api.tournaments.lifecycle.publishTournament,
  )

  const [registration, setRegistration] = useState(openNow)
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
        trigger ?? (
          <Button
            type="button"
            variant="outline"
            disabled={series === undefined}
          >
            <Globe data-icon="inline-start" />
            Publish
          </Button>
        )
      }
      onOpenChange={(open) => {
        if (open) setRegistration(openNow)
      }}
      icon={<Globe />}
      title={
        series && sessions > 1
          ? `Publish ${sessions} sessions of ${series.name}?`
          : `Publish ${tournament.name}?`
      }
      description={`Who can see the event is controlled by its visibility setting: public events appear in listings, unlisted events are reachable by link, and private events stay hidden. Choose when players can register${sessions > 1 ? ' for every session' : ''}. ${roster ? 'Once registration opens, closing it completes the event for good.' : 'You can change this later.'}`}
      actionLabel="Publish"
      actionDisabled={series === undefined || !isComplete(registration)}
      failureMessage={
        roster ? 'Could not publish event.' : 'Could not publish tournament.'
      }
      onConfirm={async () => {
        await publishTournament({
          tournamentId: tournament._id,
          registration: toRegistrationChoice(registration, tournament.timeZone),
        })
        toast.success(
          sessions > 1
            ? `${sessions} sessions published.`
            : roster
              ? 'Event published.'
              : 'Tournament published.',
        )
      }}
    >
      <RegistrationChoiceField
        tournament={tournament}
        value={registration}
        onChange={setRegistration}
      />
      {/* The saved time: one still being typed in Settings isn't published. */}
      {tournament.onDemand || roster ? null : (
        <p className="text-sm text-muted-foreground">
          {sessions > 1 ? 'This session’s registration' : 'Registration'}{' '}
          {tournament.registrationClosesAt === undefined
            ? 'has no closing time.'
            : `closes ${formatOpening(tournament.registrationClosesAt, tournament.timeZone)}.`}
        </p>
      )}
    </ConfirmActionDialog>
  )
}
