import {
  awaitsOnDemandStart,
  onDemandStartLabel,
  registrationStatus,
} from '@paper-pairings/shared/event-start'
import type { RegistrationStatus } from '@paper-pairings/shared/event-start'
import type { Doc } from '@paper-pairings/backend/convex/_generated/dataModel'

import type { StatusTone } from '@/components/shared/status-dot'
import type { DataTableFilterOption } from '@/components/ui/data-table-toolbar'
import {
  StatusDot,
  statusDotToneClassName,
} from '@/components/shared/status-dot'
import { useClientClock } from '@/hooks/use-client-clock'

export type TournamentLifecycle = Doc<'tournaments'>['lifecycle']
type ConventionLifecycle = Doc<'conventions'>['lifecycle']
export type TournamentVisibility = Doc<'tournaments'>['visibility']

const tournamentLifecycles: Record<
  TournamentLifecycle,
  { label: string; tone: StatusTone }
> = {
  setup: { label: 'Setup', tone: 'muted' },
  upcoming: { label: 'Upcoming', tone: 'accent' },
  in_progress: { label: 'In progress', tone: 'live' },
  completed: { label: 'Completed', tone: 'neutral' },
  cancelled: { label: 'Cancelled', tone: 'danger' },
}

const registrationStatuses: Record<
  RegistrationStatus,
  { label: string; tone: StatusTone }
> = {
  open: { label: 'Open for registration', tone: 'accent' },
  early: { label: 'Registration not open yet', tone: 'muted' },
  closed: { label: 'Registration closed', tone: 'muted' },
}

// Every lifecycle in workflow order: the Status chip's options and the
// values the URL codec accepts, so the two can never disagree.
export const tournamentLifecycleValues = Object.keys(
  tournamentLifecycles,
) as Array<TournamentLifecycle>

// One filter chip option per lifecycle, each carrying the badge's dot so the
// popover reads like the Status column.
export const tournamentLifecycleFilterOptions: Array<DataTableFilterOption> =
  tournamentLifecycleValues.map((lifecycle) => ({
    value: lifecycle,
    label: tournamentLifecycles[lifecycle].label,
    dotClassName: statusDotToneClassName[tournamentLifecycles[lifecycle].tone],
  }))

// The lifecycles an organizer is still working: what the manage table shows
// until they widen the Status filter to finished events. Ended is the one
// hand-written split and active is its complement, so the two always
// partition every lifecycle. The manage list is read per lifecycle, the
// active ones always and the ended ones only while the chip reaches them.
export const endedTournamentLifecycles: Array<TournamentLifecycle> = [
  'completed',
  'cancelled',
]
export const activeTournamentLifecycles: Array<TournamentLifecycle> =
  tournamentLifecycleValues.filter((lifecycle) => !isTournamentEnded(lifecycle))

const shortDateFormatters = new Map<string, Intl.DateTimeFormat>()
const viewerZone = Intl.DateTimeFormat().resolvedOptions().timeZone

export function formatTournamentDateShort(
  timestamp: number,
  timeZone = viewerZone,
) {
  let formatter = shortDateFormatters.get(timeZone)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZoneName: 'short',
    })
    shortDateFormatters.set(timeZone, formatter)
  }
  return formatter.format(timestamp)
}

export function formatTournamentDateLong(timestamp: number, timeZone: string) {
  const date = new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(timestamp)
  return `${date} (${timeZone})`
}

type TournamentStart = Pick<
  Doc<'tournaments'>,
  'startDate' | 'timeZone' | 'onDemand'
>

// When a tournament starts: its time, or the hours of one waiting to fill.
export function formatTournamentStartShort(tournament: TournamentStart) {
  return (
    onDemandStartLabel(tournament, 'short') ??
    formatTournamentDateShort(tournament.startDate, tournament.timeZone)
  )
}

export function formatTournamentStartLong(tournament: TournamentStart) {
  return (
    onDemandStartLabel(tournament, 'long') ??
    formatTournamentDateLong(tournament.startDate, tournament.timeZone)
  )
}

export function toDatetimeLocalValue(timestamp: number) {
  const offsetMs = new Date(timestamp).getTimezoneOffset() * 60_000
  return new Date(timestamp - offsetMs).toISOString().slice(0, 16)
}

// Whether the tournament's lifecycle is over — completed or cancelled.
export function isTournamentEnded(
  lifecycle: TournamentLifecycle | ConventionLifecycle,
) {
  return lifecycle === 'completed' || lifecycle === 'cancelled'
}

export function TournamentLifecycleBadge({
  lifecycle,
  registration,
  suspended = false,
}: {
  // Conventions show this badge too, and still have a registration stage.
  lifecycle: TournamentLifecycle | ConventionLifecycle
  // An upcoming event says whether players can register instead of "Upcoming".
  registration?: RegistrationStatus
  // The organizer is suspended. A finished event keeps its outcome.
  suspended?: boolean
}) {
  const status =
    suspended && !isTournamentEnded(lifecycle)
      ? ({ label: 'Suspended', tone: 'danger' } as const)
      : lifecycle === 'registration'
        ? registrationStatuses.open
        : lifecycle === 'upcoming' && registration
          ? registrationStatuses[registration]
          : tournamentLifecycles[lifecycle]
  return <StatusDot tone={status.tone}>{status.label}</StatusDot>
}

// A tournament's status. While it is upcoming, that is whether players can
// register.
export function TournamentStatusBadge({
  tournament,
  suspended,
}: {
  tournament: Pick<
    Doc<'tournaments'>,
    'lifecycle' | 'registration' | 'registrationOpensAt' | 'onDemand'
  > &
    Partial<Pick<Doc<'tournaments'>, 'formingFrom'>> & { forming?: true }
  suspended?: boolean
}) {
  const now = useClientClock({ enabled: awaitsOnDemandStart(tournament) })
  // A line ends by closing. Its sessions may still be playing.
  if (tournament.onDemand && tournament.lifecycle === 'cancelled')
    return <StatusDot tone="neutral">Closed</StatusDot>
  if (
    !suspended &&
    tournament.lifecycle === 'upcoming' &&
    (tournament.forming || tournament.formingFrom)
  )
    return <StatusDot tone="accent">Checking in</StatusDot>
  return (
    <TournamentLifecycleBadge
      lifecycle={tournament.lifecycle}
      registration={registrationStatus(tournament, now)}
      suspended={suspended}
    />
  )
}

export const tournamentVisibilities: Record<
  TournamentVisibility,
  { label: string; description: string }
> = {
  public: { label: 'Public', description: 'Shown in public listings' },
  unlisted: { label: 'Unlisted', description: 'Anyone with the link' },
  private: {
    label: 'Private',
    description: 'Invite links and organizers only',
  },
}

export function TournamentVisibilityBadge({
  visibility,
}: {
  visibility: TournamentVisibility
}) {
  return (
    <StatusDot tone="muted">
      {tournamentVisibilities[visibility].label}
    </StatusDot>
  )
}
