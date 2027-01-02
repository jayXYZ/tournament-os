import { Link } from '@tanstack/react-router'
import { describeSession } from '@paper-pairings/core'
import { ChevronRight } from 'lucide-react'
import type { SeriesPage, SeriesSession } from '@paper-pairings/core'
import { TournamentLifecycleBadge } from '@/components/tournaments'
import { formatTournamentStartShort } from '@/components/tournaments/tournament-display'
import { useClientClock } from '@/hooks/use-client-clock'
import { formatCents } from '@/lib/money'

// A series' sessions as the viewer sees them, grouped by what they can do.
export function useSessionGroups({
  sessions,
  suspended,
}: Pick<SeriesPage, 'sessions' | 'suspended'>) {
  const now = useClientClock()
  const rows = sessions.map((session) => ({
    session,
    ...describeSession(session, now, suspended),
  }))
  const inGroup = (group: (typeof rows)[number]['group']) =>
    rows.filter((row) => row.group === group)
  return {
    mine: inGroup('mine'),
    open: inGroup('open'),
    others: inGroup('other'),
  }
}

export function Sessions({
  title,
  rows,
  inviteCode,
}: {
  title: string
  rows: Array<{ session: SeriesSession } & ReturnType<typeof describeSession>>
  inviteCode?: string
}) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-sm font-medium">{title}</h2>
      <ul className="divide-y rounded-lg border bg-card">
        {rows.map(({ session, group, note }) => (
          <li key={session._id}>
            <Link
              to="/tournaments/$tournamentId"
              params={{ tournamentId: session.publicCode }}
              search={{ invite: inviteCode }}
              className="flex items-center gap-3 px-4 py-3 text-sm hover:bg-muted/50 focus-visible:focus-ring"
            >
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="font-medium wrap-anywhere">
                  {session.name}
                </span>
                <span className="text-muted-foreground">
                  {formatTournamentStartShort(session)}
                </span>
                <span className="text-muted-foreground">
                  {session.registeredCount} of {session.playerCapacity} players
                  {session.entryFeeCents
                    ? ` · ${formatCents(session.entryFeeCents)} entry`
                    : ''}
                </span>
              </div>
              {note ? (
                <span className="text-right">{note}</span>
              ) : group === 'open' ? null : (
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
    </section>
  )
}
