import { useLivePlayerWrite, usePlayerNamesForm } from '@paper-pairings/core'
import { toast } from 'sonner'
import type { PlayerNames } from '@paper-pairings/shared/player-name'
import { PlayerNamesForm } from '@/components/settings/player-names-form'
import { SettingsSection } from '@/components/settings/settings-section'
import { Button } from '@/components/ui/button'
import { useAppAuth } from '@/lib/use-app-auth'

export function PlayerNamesCard({ names }: { names: PlayerNames }) {
  const { userId } = useAppAuth()
  const form = usePlayerNamesForm({
    write: useLivePlayerWrite(userId ?? null),
    initial: names,
    onSaved: () => toast.success('Your player name is saved.'),
  })
  // Names reach live standings, so half-typed ones wait for a Save. It is
  // offered only once there is something to save.
  const { draft } = form
  const edited =
    draft.username !== names.username ||
    draft.firstName !== names.firstName ||
    draft.lastName !== names.lastName ||
    draft.listedAs !== names.listedAs
  return (
    <SettingsSection
      title="Player name"
      description="Changes reach your entries and current standings right away. Pairings already made keep your previous name."
    >
      <PlayerNamesForm form={form}>
        {edited && (
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={form.busy}>
              {form.busy ? 'Saving…' : 'Save player name'}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={form.busy}
              onClick={() => form.change(names)}
            >
              Cancel
            </Button>
          </div>
        )}
      </PlayerNamesForm>
    </SettingsSection>
  )
}
