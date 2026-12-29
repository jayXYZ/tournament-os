import { useMutation } from 'convex/react'
import { toast } from 'sonner'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { StartingTable } from './starting-table'
import type { Doc } from '@paper-pairings/backend/convex/_generated/dataModel'
import { SectionHeader } from '@/components/shared/section-header'
import { isTournamentEnded } from '@/components/tournaments'
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
} from '@/components/ui/field'
import { Switch } from '@/components/ui/switch'
import { useBusyAction } from '@/hooks/use-busy-action'

export function PairingsPublicationCard({
  tournament,
}: {
  tournament: Doc<'tournaments'>
}) {
  const updatePairingsAutoPublish = useMutation(
    api.tournaments.lifecycle.updatePairingsAutoPublish,
  )
  const { busy, run } = useBusyAction()
  const disabled = busy || isTournamentEnded(tournament.lifecycle)

  async function handleChange(autoPublishPairings: boolean) {
    await run(async () => {
      await updatePairingsAutoPublish({
        tournamentId: tournament._id,
        autoPublishPairings,
      })
      toast.success(
        autoPublishPairings
          ? 'New pairings will publish automatically.'
          : 'New pairings will wait for organizer approval.',
      )
    }, 'Could not update pairing publication.')
  }

  return (
    <section className="flex flex-col gap-4">
      <SectionHeader
        title="Pairing publication"
        description="Choose whether players see each new round as soon as its pairings are generated."
      />
      <div>
        <Field orientation="horizontal" data-disabled={disabled}>
          <FieldContent>
            <FieldLabel htmlFor="settings-auto-publish-pairings">
              Publish pairings automatically
            </FieldLabel>
            <FieldDescription>
              When off, the dashboard advance button will ask you to publish
              each round after reviewing it. This only affects newly generated
              rounds.
            </FieldDescription>
          </FieldContent>
          <Switch
            id="settings-auto-publish-pairings"
            checked={tournament.autoPublishPairings}
            disabled={disabled}
            onCheckedChange={(checked) => void handleChange(checked)}
            aria-label="Publish pairings automatically"
          />
        </Field>
      </div>
      <StartingTable
        key={`${tournament._id}-${tournament.conventionId}-${tournament.startingTable}`}
        tournament={tournament}
      />
    </section>
  )
}
