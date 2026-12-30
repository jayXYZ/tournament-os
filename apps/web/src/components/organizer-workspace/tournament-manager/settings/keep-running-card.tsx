import { useMutation } from 'convex/react'
import { Link } from '@tanstack/react-router'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import { useEventSeries } from '../use-event-series'

import type { Doc } from '@paper-pairings/backend/convex/_generated/dataModel'
import { SectionHeader } from '@/components/shared/section-header'
import { KeepRunningDescription } from '@/components/tournaments'
import { Field, FieldContent, FieldLabel } from '@/components/ui/field'
import { Switch } from '@/components/ui/switch'
import { useBusyAction } from '@/hooks/use-busy-action'

// Belongs to the series, not this session, so it saves on its own and stays
// available once the session has started.
export function KeepRunningCard({
  tournament,
}: {
  tournament: Doc<'tournaments'>
}) {
  const series = useEventSeries(tournament)
  const setRepeats = useMutation(api.series.setRepeats)
  const { busy, run } = useBusyAction()
  if (!series || (!tournament.onDemand && !series.repeats)) return null
  return (
    <section className="flex flex-col gap-4">
      <SectionHeader
        title="Sessions"
        description={
          <>
            Every session of {series.name} is listed on{' '}
            <Link
              to="/series/$code"
              params={{ code: series.publicCode }}
              className="underline underline-offset-4"
            >
              one page
            </Link>
            .
          </>
        }
      />
      <Field orientation="horizontal" data-disabled={busy}>
        <FieldContent>
          <FieldLabel htmlFor="keep-running">Keep running</FieldLabel>
          <KeepRunningDescription />
        </FieldContent>
        <Switch
          id="keep-running"
          checked={series.repeats}
          disabled={busy}
          onCheckedChange={(repeats) =>
            void run(async () => {
              await setRepeats({ tournamentId: tournament._id, repeats })
            }, 'Could not change Keep running.')
          }
        />
      </Field>
    </section>
  )
}
