import { useState } from 'react'
import { useMutation } from 'convex/react'
import { toast } from 'sonner'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import type { Doc } from '@paper-pairings/backend/convex/_generated/dataModel'
import { SectionHeader } from '@/components/shared/section-header'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { isTournamentEnded } from '@/components/tournaments'
import { useBusyAction } from '@/hooks/use-busy-action'

export function ResultReminders({
  tournament,
}: {
  tournament: Doc<'tournaments'>
}) {
  const [enabled, toggle] = useState(tournament.reminderMinutes !== undefined)
  const [value, set] = useState(String(tournament.reminderMinutes ?? 0))
  const schedule = useMutation(api.push.schedule)
  const { busy, run } = useBusyAction()
  const minutes = enabled ? Number(value) : null
  const valid =
    !enabled || (/^\d+$/.test(value) && Number.isSafeInteger(minutes))
  return (
    <section className="grid gap-4">
      <SectionHeader
        title="Outstanding results"
        description="Remind players who opt in once after their table’s adjusted deadline. Paused clocks and empty tables wait. Expiry never awards a result."
      />
      <fieldset
        className="grid gap-3 text-sm"
        disabled={busy || isTournamentEnded(tournament.lifecycle)}
      >
        <label className="flex items-center gap-3">
          <Switch checked={enabled} onCheckedChange={toggle} />
          Schedule result reminders
        </label>
        {enabled && (
          <label>
            Whole minutes after the deadline
            <Input
              className="mt-1 max-w-32"
              inputMode="numeric"
              value={value}
              onChange={(e) => set(e.target.value)}
              aria-invalid={!valid}
            />
          </label>
        )}
        {!valid && <p role="alert">Enter zero or more whole minutes.</p>}
        <Button
          className="w-fit"
          disabled={!valid || minutes === (tournament.reminderMinutes ?? null)}
          onClick={() =>
            void run(async () => {
              await schedule({ tournamentId: tournament._id, minutes })
              toast.success('Reminder schedule saved.')
            }, 'Could not save reminder schedule.')
          }
        >
          Save schedule
        </Button>
      </fieldset>
    </section>
  )
}
