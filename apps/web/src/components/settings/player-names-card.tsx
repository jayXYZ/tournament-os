import { useLivePlayerWrite, usePlayerNamesForm } from '@paper-pairings/core'
import { toast } from 'sonner'
import type { PlayerNames } from '@paper-pairings/shared/player-name'
import { PlayerNamesForm } from '@/components/settings/player-names-form'
import { SectionHeader } from '@/components/shared/section-header'
import { Button } from '@/components/ui/button'
import { useAppAuth } from '@/lib/use-app-auth'

export function PlayerNamesCard({ names }: { names: PlayerNames }) {
  const { userId } = useAppAuth()
  const form = usePlayerNamesForm({
    write: useLivePlayerWrite(userId ?? null),
    initial: names,
    onSaved: () => toast.success('Your player name is saved.'),
  })
  return (
    <section className="flex flex-col gap-4">
      <SectionHeader
        title="Player name"
        description="Changes reach your entries and current standings right away. Pairings already made keep your previous name."
      />
      <PlayerNamesForm form={form}>
        <div>
          <Button type="submit" disabled={form.busy}>
            {form.busy ? 'Saving…' : 'Save player name'}
          </Button>
        </div>
      </PlayerNamesForm>
    </section>
  )
}
