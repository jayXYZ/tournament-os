import { useMutation } from 'convex/react'
import { Download, Lock } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import { PublishTournamentButton } from './settings/publish-tournament-button'
import type { ManagedTournament } from '@/components/organizer-workspace/managed-event'
import { ConfirmActionDialog } from '@/components/shared/confirm-action-dialog'
import { SectionHeader } from '@/components/shared/section-header'
import { Button } from '@/components/ui/button'
import { useBusyAction } from '@/hooks/use-busy-action'

// What a registration-only event's roster opens with: how full it is, and the
// actions that open, close and export it.
export function RegistrationControls({
  tournament,
}: {
  tournament: ManagedTournament
}) {
  const close = useMutation(api.tournaments.lifecycle.closeRegistration)
  const { lifecycle, _id: tournamentId } = tournament
  const isOpen = tournament.registration === 'open'
  // Closing a registration-only event completes it. One that isn't taking
  // players yet can be completed just the same.
  const closeLabel = isOpen ? 'Close registration' : 'Complete event'
  return (
    <section className="flex flex-col gap-3">
      <SectionHeader
        title={`${tournament.confirmedRegistrationCount} of ${tournament.playerCapacity} registered`}
        description={
          lifecycle === 'setup'
            ? 'Review visibility and approval in Settings before publishing.'
            : lifecycle === 'upcoming'
              ? `${isOpen ? 'Registration stays open until you close it, which completes the event.' : 'Complete the event when the roster is final.'} Review pending and waitlisted entries first.`
              : lifecycle === 'completed'
                ? 'Registration is closed. The confirmed roster is available for download.'
                : 'Event cancelled. The roster is read-only and downloads are disabled.'
        }
      />
      <div className="flex flex-wrap gap-2">
        <PublishTournamentButton tournament={tournament} />
        {lifecycle === 'upcoming' && (
          <ConfirmActionDialog
            key={tournament.confirmedRegistrationCount}
            trigger={
              <Button>
                <Lock />
                {closeLabel}
              </Button>
            }
            title={
              isOpen
                ? `Close registration for ${tournament.name}?`
                : `Complete ${tournament.name}?`
            }
            description={`Confirmed entries will stay on the roster (${tournament.confirmedRegistrationCount} total). This permanently stops sign-ups, withdrawals and staff changes to admission. Entries without a display name will appear as Name withheld in downloads.`}
            actionLabel={closeLabel}
            failureMessage={
              isOpen
                ? 'Could not close registration.'
                : 'Could not complete the event.'
            }
            onConfirm={async () => {
              await close({
                tournamentId,
                expectedCount: tournament.confirmedRegistrationCount,
              })
              toast.success(
                isOpen ? 'Registration closed.' : 'Event completed.',
              )
            }}
          />
        )}
        <RosterDownload tournament={tournament} />
      </div>
    </section>
  )
}

function RosterDownload({ tournament }: { tournament: ManagedTournament }) {
  const download = useMutation(api.tournaments.registrations.exportRoster)
  const { busy, run } = useBusyAction()
  if (
    tournament.format !== 'registration only' ||
    (tournament.lifecycle !== 'upcoming' &&
      tournament.lifecycle !== 'completed')
  )
    return null
  async function save() {
    const csv = await download({ tournamentId: tournament._id })
    const url = URL.createObjectURL(
      new Blob([csv], { type: 'text/csv;charset=utf-8' }),
    )
    try {
      const link = document.createElement('a')
      link.href = url
      // Distinguish downloads without putting a private event name or code on disk.
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
      link.download = `confirmed-roster-${timestamp}.csv`
      link.click()
    } finally {
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    }
  }
  return (
    <Button
      type="button"
      disabled={busy}
      variant="outline"
      title="Includes real names. Keep this file private."
      onClick={() => void run(save, 'Could not download roster.')}
    >
      <Download />
      Download confirmed roster (CSV)
    </Button>
  )
}
