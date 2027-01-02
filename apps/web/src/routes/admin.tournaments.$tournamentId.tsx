import { useMemo } from 'react'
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
import { usePreloadPairingsBoard } from '@/components/organizer-workspace/tournament-manager/use-pairings-board'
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
  const tournament = managed?.tournament
  const context = useMemo(
    () =>
      tournament && { publicCode, tournamentId: tournament._id, tournament },
    [publicCode, tournament],
  )
  const registrationOnly = managed?.tournament.format === 'registration only'
  // An on-demand event's sessions play. The event itself is their line.
  const line = managed?.tournament.onDemand !== undefined
  const rosterOnly = registrationOnly || line
  const hasNextStep =
    !registrationOnly && !(line && managed.tournament.lifecycle !== 'setup')
  usePreloadPairingsBoard(managed !== null && hasNextStep ? publicCode : null)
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

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <FixedTableNotices key={managed?.tournament._id}>
        {managed && (
          <TournamentManagerSubnav
            rosterOnly={rosterOnly}
            publicCode={publicCode}
            tournamentId={managed.tournament._id}
            lifecycle={managed.tournament.lifecycle}
            actions={
              hasNextStep ? (
                <TournamentProgressBar publicCode={publicCode} />
              ) : null
            }
          />
        )}

        <AdminViewsLayout
          organizationId={managed?.tournament.organizationId ?? null}
        >
          {managed === undefined ? (
            <Skeleton className="h-72" />
          ) : !context ? (
            <p className="text-sm text-muted-foreground">
              Tournament not found.
            </p>
          ) : (
            <ManagedTournamentProvider value={context}>
              {/* Inside the tournament context: the dialog reads the event's
                  settings from it. Keyed so it never outlives its event. */}
              <PlayerDialogProvider key={context.tournamentId}>
                {rosterOnly && competitionRoute ? (
                  <Navigate
                    to="/admin/tournaments/$tournamentId"
                    params={{ tournamentId: publicCode }}
                    replace
                  />
                ) : registrationOnly ? (
                  <Outlet />
                ) : (
                  <PrintedRounds
                    key={context.tournamentId}
                    publicCode={publicCode}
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
