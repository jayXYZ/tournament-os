import { onDemandStartLabel } from '@paper-pairings/shared/event-start'
import type { onDemandRegistration } from '@paper-pairings/shared/event-start'
import type { Doc } from '@paper-pairings/backend/convex/_generated/dataModel'

import type { StatusTone } from '@/components/shared/status-dot'
import type { DataTableFilterOption } from '@/components/ui/data-table-toolbar'
import {
  StatusDot,
  statusDotToneClassName,
} from '@/components/shared/status-dot'

export type TournamentLifecycle = Doc<'tournaments'>['lifecycle']
export type TournamentVisibility = Doc<'tournaments'>['visibility']

const tournamentLifecycles: Record<
  TournamentLifecycle,
  { label: string; tone: StatusTone }
> = {
  setup: { label: 'Setup', tone: 'muted' },
  registration: { label: 'Open for registration', tone: 'accent' },
  in_progress: { label: 'In progress', tone: 'live' },
  completed: { label: 'Completed', tone: 'neutral' },
  cancelled: { label: 'Cancelled', tone: 'danger' },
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
export function isTournamentEnded(lifecycle: TournamentLifecycle) {
  return endedTournamentLifecycles.includes(lifecycle)
}

export function TournamentLifecycleBadge({
  lifecycle,
  draftStarted = false,
  registration = 'open',
  suspended = false,
}: {
  lifecycle: TournamentLifecycle
  // A first draft closes registration before the event is in progress.
  draftStarted?: boolean
  // Where the time stands in an on-demand event's hours.
  registration?: ReturnType<typeof onDemandRegistration>
  // The organizer is suspended. A finished event keeps its outcome.
  suspended?: boolean
}) {
  const status =
    suspended && !isTournamentEnded(lifecycle)
      ? ({ label: 'Suspended', tone: 'danger' } as const)
      : draftStarted && lifecycle === 'registration'
        ? ({ label: 'Draft underway', tone: 'live' } as const)
        : lifecycle === 'registration' && registration !== 'open'
          ? ({
              label:
                registration === 'early'
                  ? 'Registration not open yet'
                  : 'Registration closed',
              tone: 'muted',
            } as const)
          : tournamentLifecycles[lifecycle]
  return <StatusDot tone={status.tone}>{status.label}</StatusDot>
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
