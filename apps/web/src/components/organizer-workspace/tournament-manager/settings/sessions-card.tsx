import { useMutation } from 'convex/react'
import { Link } from '@tanstack/react-router'
import { ChevronRight } from 'lucide-react'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import { useEventSeries } from '../use-event-series'
import { AddTimesDialog } from './add-times-dialog'

import type { Doc } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { EventSeries } from '../use-event-series'
import { SectionHeader } from '@/components/shared/section-header'
import {
  KeepRunningDescription,
  TournamentLifecycleBadge,
} from '@/components/tournaments'
import { formatTournamentStartShort } from '@/components/tournaments/tournament-display'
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
  const scheduled = !tournament.onDemand
  // Adding the first times gives the event a series, which then loads. The
  // dialog that added them stays mounted meanwhile.
  if (series === undefined && !scheduled) return null
  // A series is on demand or scheduled, so one kind waiting rules out the other.
  const waits = (onDemand: boolean) =>
    !!series?.upcoming.some((session) => !!session.onDemand === onDemand)
  // It ends with the hours of the newest on-demand session, over or not, which
  // the next one copies.
  const hours = series?.repeatHours
  // A scheduled session can still turn it off after that, to add times.
  const canRun =
    (!!hours && now <= hours.closesAt && (series.repeats || !waits(false))) ||
    ((scheduled || !hours) && !!series?.repeats)
  const canAdd =
    scheduled &&
    tournament.lifecycle !== 'cancelled' &&
    !series?.repeats &&
    !waits(true)
  if (!series && !canAdd) return null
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
      {series && scheduled && series.upcoming.length > 0 && (
        <UpcomingSessions series={series} current={tournament._id} />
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

function UpcomingSessions({
  series,
  current,
}: {
  series: EventSeries
  current: string
}) {
  return (
    <ul className="divide-y rounded-lg border bg-card">
      {series.upcoming.map((session) => (
        <li key={session._id}>
          <Link
            to="/admin/tournaments/$tournamentId/settings"
            params={{ tournamentId: session.publicCode }}
            aria-current={session._id === current ? 'page' : undefined}
            className="flex items-center gap-3 px-4 py-3 text-sm hover:bg-muted/50 focus-visible:focus-ring"
          >
            <span className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="font-medium">
                {formatTournamentStartShort(session)}
              </span>
              <span className="wrap-anywhere text-muted-foreground">
                {session.name} · {session.confirmedRegistrationCount} of{' '}
                {session.playerCapacity} players
              </span>
            </span>
            {session._id === current ? (
              <span className="text-muted-foreground">This session</span>
            ) : (
              <TournamentLifecycleBadge lifecycle={session.lifecycle} />
            )}
            <ChevronRight
              className="size-4 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
          </Link>
        </li>
      ))}
    </ul>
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
