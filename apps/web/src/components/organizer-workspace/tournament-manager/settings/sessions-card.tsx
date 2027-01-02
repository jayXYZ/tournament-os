import { useMutation } from 'convex/react'
import { Link } from '@tanstack/react-router'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import { SessionLinks } from '../session-links'
import { useEventSeries } from '../use-event-series'
import { AddTimesDialog } from './add-times-dialog'

import type { Doc } from '@paper-pairings/backend/convex/_generated/dataModel'
import { SectionHeader } from '@/components/shared/section-header'
import { KeepRunningDescription } from '@/components/tournaments'
import { Field, FieldContent, FieldLabel } from '@/components/ui/field'
import { Switch } from '@/components/ui/switch'
import { useClientClock } from '@/hooks/use-client-clock'
import { useBusyAction } from '@/hooks/use-busy-action'

// Belongs to the series, not this session, so it saves on its own and stays
// available once the session has started. A scheduled event shows it before it
// has a series, since adding a time is what gives it one.
export function SessionsCard({
  tournament,
}: {
  tournament: Doc<'tournaments'>
}) {
  const series = useEventSeries(tournament)
  const now = useClientClock()
  // Adding the first times gives the event a series, which then loads. The
  // dialog that added them stays mounted meanwhile.
  if (series === undefined && tournament.onDemand) return null
  // An on-demand event creates its own sessions, so it takes no start times.
  const line = series?.line
  const canRun =
    !!line &&
    (line.lifecycle === 'setup' || line.lifecycle === 'upcoming') &&
    now <= line.onDemand!.closesAt
  const canAdd =
    !tournament.onDemand && tournament.lifecycle !== 'cancelled' && !line
  if (!series && !canAdd) return null
  const sessions = series ? [...series.upcoming, ...series.playing] : []
  return (
    <section className="flex flex-col gap-4">
      <SectionHeader
        title="Sessions"
        description={
          series === undefined ? (
            'Loading sessions.'
          ) : series === null ? (
            'Run this event again at other times. Each session has its own players, rounds and payments, and lists show them as one event.'
          ) : series.newest.lifecycle === 'setup' ? (
            `Once published, every session of ${series.name} is listed on one page.`
          ) : (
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
          )
        }
      />
      {sessions.length > 0 && (
        <SessionLinks
          sessions={sessions}
          current={tournament._id}
          page="settings"
        />
      )}
      {canAdd && (
        <AddTimesDialog
          tournament={tournament}
          loading={series === undefined}
          starts={series?.upcoming.map((session) => session.startDate) ?? []}
        />
      )}
      {series && canRun && (
        <KeepRunningField tournament={tournament} repeats={series.repeats} />
      )}
    </section>
  )
}

function KeepRunningField({
  tournament,
  repeats,
}: {
  tournament: Doc<'tournaments'>
  repeats: boolean
}) {
  const setRepeats = useMutation(api.series.setRepeats)
  const { busy, run } = useBusyAction()
  return (
    <Field orientation="horizontal" data-disabled={busy}>
      <FieldContent>
        <FieldLabel htmlFor="keep-running">Keep running</FieldLabel>
        <KeepRunningDescription />
      </FieldContent>
      <Switch
        id="keep-running"
        checked={repeats}
        disabled={busy}
        onCheckedChange={(next) =>
          void run(async () => {
            await setRepeats({ tournamentId: tournament._id, repeats: next })
          }, 'Could not change Keep running.')
        }
      />
    </Field>
  )
}
