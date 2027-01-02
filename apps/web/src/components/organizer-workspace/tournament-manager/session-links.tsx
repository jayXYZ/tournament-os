import { Link } from '@tanstack/react-router'
import { ChevronRight } from 'lucide-react'
import type { EventSeries } from './use-event-series'
import { TournamentStatusBadge } from '@/components/tournaments'
import { formatTournamentStartShort } from '@/components/tournaments/tournament-display'

// A series' sessions, each opening in its own manager.
export function SessionLinks({
  sessions,
  current,
  page,
}: {
  sessions: EventSeries['upcoming']
  // The session being managed now.
  current?: string
  page: 'registrations' | 'settings'
}) {
  return (
    <ul className="divide-y rounded-lg border bg-card">
      {sessions.map((session) => (
        <li key={session._id}>
          <Link
            to={`/admin/tournaments/$tournamentId/${page}`}
            params={{ tournamentId: session.publicCode }}
            aria-current={session._id === current ? 'page' : undefined}
            className="flex items-center gap-3 px-4 py-3 text-sm hover:bg-muted/50 focus-visible:focus-ring"
          >
            <span className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="font-medium wrap-anywhere">{session.name}</span>
              <span className="text-muted-foreground">
                {formatTournamentStartShort(session)} ·{' '}
                {session.confirmedRegistrationCount} of {session.playerCapacity}{' '}
                players
              </span>
            </span>
            {session._id === current ? (
              <span className="text-muted-foreground">This session</span>
            ) : (
              <TournamentStatusBadge tournament={session} />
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
