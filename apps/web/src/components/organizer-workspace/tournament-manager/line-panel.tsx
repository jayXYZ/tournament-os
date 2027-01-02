import { useMutation } from 'convex/react'
import { Users } from 'lucide-react'
import { toast } from 'sonner'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { SessionLinks } from './session-links'
import { CancelTournamentButton } from './settings/cancel-tournament-button'
import { useEventSeries } from './use-event-series'
import type { ManagedTournament } from '@/components/organizer-workspace/managed-event'
import { ConfirmActionDialog } from '@/components/shared/confirm-action-dialog'
import { SectionHeader } from '@/components/shared/section-header'
import { Button } from '@/components/ui/button'

// What an on-demand event's roster opens with: how many are waiting, and the
// sessions created from the line.
export function LinePanel({ tournament }: { tournament: ManagedTournament }) {
  const series = useEventSeries(tournament)
  const createSession = useMutation(api.series.createSession)
  const { confirmedRegistrationCount: waiting, playerCapacity: size } =
    tournament
  const open = tournament.lifecycle === 'upcoming'
  const seated = Math.min(waiting, size)
  const sessions = series ? [...series.upcoming, ...series.playing] : []
  return (
    <section className="flex flex-col gap-4">
      <SectionHeader
        title={
          open
            ? waiting < size
              ? `${waiting} of ${size} players for the next session`
              : `${waiting} players in line`
            : 'The line is closed'
        }
        description={
          open
            ? 'Players get seats in the order they joined. Each session opens by itself once enough are waiting, and runs from its own page.'
            : 'Nobody is waiting. Sessions already created carry on.'
        }
        actions={
          open && (
            <div className="flex flex-wrap gap-2">
              <ConfirmActionDialog
                trigger={
                  <Button type="button" disabled={waiting < 2}>
                    <Users data-icon="inline-start" />
                    Create session now
                  </Button>
                }
                icon={<Users />}
                title={`Create a session for ${seated} players?`}
                description={
                  seated < size
                    ? `The next ${size - seated} to join take its empty seats. It starts by itself once it’s full, or you can start it from its own page.`
                    : 'The first players in line get seats in it.'
                }
                actionLabel="Create session"
                failureMessage="Could not create a session."
                onConfirm={async () => {
                  await createSession({ tournamentId: tournament._id })
                  toast.success('Session created.')
                }}
              />
              <CancelTournamentButton tournament={tournament} />
            </div>
          )
        }
      />
      {sessions.length > 0 && (
        <SessionLinks sessions={sessions} page="registrations" />
      )}
    </section>
  )
}
