import {
  Navigate,
  Outlet,
  createFileRoute,
  useChildMatches,
} from '@tanstack/react-router'
import { useQuery } from 'convex/react'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { AdminViewsLayout } from '@/components/organizer-workspace/admin-views-layout'
import { FixedTableNotices } from '@/components/organizer-workspace/tournament-manager/fixed-table-notices'
import { PlayerDialogProvider } from '@/components/organizer-workspace/tournament-manager/player/player-dialog'
import { PrintedRounds } from '@/components/organizer-workspace/tournament-manager/printing/printed-rounds'
import { ManagedTournamentProvider } from '@/components/organizer-workspace/tournament-manager/tournament-manager-context'
import { TournamentManagerSubnav } from '@/components/organizer-workspace/tournament-manager/tournament-manager-subnav'
import { TournamentProgressBar } from '@/components/organizer-workspace/tournament-manager/tournament-progress-bar'
import { Skeleton } from '@/components/ui/skeleton'

export const Route = createFileRoute('/admin/tournaments/$tournamentId')({
  component: TournamentManagerLayout,
})

function TournamentManagerLayout() {
  // The URL param is the public tournament code, not the Convex id.
  const { tournamentId: publicCode } = Route.useParams()
  const managed = useQuery(api.tournaments.lifecycle.getManagedTournament, {
    publicCode,
  })
  // The overview has its own live status band and timeline. Keep exactly
  // one advance button mounted, including on deep links and trailing slashes.
  const registrationOnly = managed?.tournament.format === 'registration only'
  const competitionRoute = useChildMatches({
    select: (matches) =>
      matches.some((match) =>
        [
          '/admin/tournaments/$tournamentId/pairings',
          '/admin/tournaments/$tournamentId/timer',
          '/admin/tournaments/$tournamentId/standings',
        ].includes(match.routeId),
      ),
  })
  const isOverview = useChildMatches({
    select: (matches) =>
      matches.some(
        (match) => match.routeId === '/admin/tournaments/$tournamentId/',
      ),
  })

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <FixedTableNotices key={managed?.tournament._id}>
        {managed && (
          <TournamentManagerSubnav
            registrationOnly={registrationOnly}
            publicCode={publicCode}
            tournamentId={managed.tournament._id}
            actions={
              !registrationOnly && !isOverview ? (
                <TournamentProgressBar
                  tournamentId={managed.tournament._id}
                  publicCode={publicCode}
                />
              ) : null
            }
          />
        )}

        <AdminViewsLayout
          organizationId={managed?.tournament.organizationId ?? null}
        >
          {managed === undefined ? (
            <Skeleton className="h-72" />
          ) : managed === null ? (
            <p className="text-sm text-muted-foreground">
              Tournament not found.
            </p>
          ) : (
            <ManagedTournamentProvider
              value={{
                publicCode,
                tournamentId: managed.tournament._id,
                tournament: managed.tournament,
              }}
            >
              {/* Inside the tournament context: the dialog reads the event's
                  settings from it. Keyed so it never outlives its event. */}
              <PlayerDialogProvider key={managed.tournament._id}>
                {registrationOnly ? (
                  competitionRoute ? (
                    <Navigate
                      to="/admin/tournaments/$tournamentId"
                      params={{ tournamentId: publicCode }}
                      replace
                    />
                  ) : (
                    <Outlet />
                  )
                ) : (
                  <PrintedRounds
                    key={managed.tournament._id}
                    tournamentId={managed.tournament._id}
                  >
                    <Outlet />
                  </PrintedRounds>
                )}
              </PlayerDialogProvider>
            </ManagedTournamentProvider>
          )}
        </AdminViewsLayout>
      </FixedTableNotices>
    </div>
  )
}
