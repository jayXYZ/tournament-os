import { useMutation } from 'convex/react'
import { Download, Lock } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import { PublishTournamentButton } from './settings/publish-tournament-button'
import type { Doc } from '@paper-pairings/backend/convex/_generated/dataModel'
import { ConfirmActionDialog } from '@/components/shared/confirm-action-dialog'
import { SectionHeader } from '@/components/shared/section-header'
import { Button } from '@/components/ui/button'
import { useBusyAction } from '@/hooks/use-busy-action'

// What a registration-only event's roster opens with: how full it is, and the
// actions that open, close and export it.
export function RegistrationControls({
  tournament,
}: {
  tournament: Doc<'tournaments'>
}) {
  const close = useMutation(api.tournaments.lifecycle.closeRegistration)
  const { lifecycle, _id: tournamentId } = tournament
  return (
    <section className="flex flex-col gap-3">
      <SectionHeader
        title={`${tournament.confirmedRegistrationCount} of ${tournament.playerCapacity} registered`}
        description={
          lifecycle === 'setup'
            ? 'Review visibility and approval in Settings before publishing.'
            : lifecycle === 'registration'
              ? 'Registration stays open until you close it. Review pending and waitlisted entries first.'
              : lifecycle === 'completed'
                ? 'Registration is closed. The confirmed roster is available for download.'
                : 'Event cancelled. The roster is read-only and downloads are disabled.'
        }
      />
      <div className="flex flex-wrap gap-2">
        <PublishTournamentButton tournament={tournament} />
        {lifecycle === 'registration' && (
          <ConfirmActionDialog
            key={tournament.confirmedRegistrationCount}
            trigger={
              <Button>
                <Lock />
                Close registration
              </Button>
            }
            title={`Close registration for ${tournament.name}?`}
            description={`Confirmed entries will stay on the roster (${tournament.confirmedRegistrationCount} total). This permanently stops sign-ups, withdrawals and staff changes to admission. Entries without a display name will appear as Name withheld in downloads.`}
            actionLabel="Close registration"
            failureMessage="Could not close registration."
            onConfirm={async () => {
              await close({
                tournamentId,
                expectedCount: tournament.confirmedRegistrationCount,
              })
              toast.success('Registration closed.')
            }}
          />
        )}
        <RosterDownload tournament={tournament} />
      </div>
    </section>
  )
}

export function RosterDownload({
  tournament,
}: {
  tournament: Doc<'tournaments'>
}) {
  const download = useMutation(api.tournaments.registrations.exportRoster)
  const { busy, run } = useBusyAction()
  if (
    tournament.format !== 'registration only' ||
    (tournament.lifecycle !== 'registration' &&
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
