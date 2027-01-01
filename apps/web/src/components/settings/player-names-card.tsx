import { useRef, useState } from 'react'
import { useLivePlayerWrite, usePlayerNamesForm } from '@paper-pairings/core'
import { tidyName } from '@paper-pairings/shared/player-name'
import { toast } from 'sonner'
import type {
  PlayerNames,
  PlayerNamesDraft,
} from '@paper-pairings/shared/player-name'
import { PlayerNamesForm } from '@/components/settings/player-names-form'
import { SettingsSection } from '@/components/settings/settings-section'
import { Button } from '@/components/ui/button'
import { useAppAuth } from '@/lib/use-app-auth'

// Saving drops extra spaces, so they aren't an edit.
const same = (draft: PlayerNamesDraft, names: PlayerNames) =>
  tidyName(draft.username) === names.username &&
  tidyName(draft.firstName) === names.firstName &&
  tidyName(draft.lastName) === names.lastName &&
  draft.listedAs === names.listedAs

export function PlayerNamesCard({ names }: { names: PlayerNames }) {
  const { userId } = useAppAuth()
  // Save and Cancel leave with the edit, so hand their focus to the form,
  // unless the user has already moved on to something else.
  const container = useRef<HTMLDivElement>(null)
  const keepFocus = () => {
    const active = document.activeElement
    if (
      !active ||
      active === document.body ||
      container.current?.contains(active)
    )
      container.current?.focus({ preventScroll: true })
  }
  const form = usePlayerNamesForm({
    write: useLivePlayerWrite(userId ?? null),
    initial: names,
    onSaved: () => {
      toast.success('Your player name is saved.')
      keepFocus()
    },
  })
  // The names can also change on another device. Follow them unless there are
  // edits here to keep.
  const [known, setKnown] = useState(names)
  if (!same(known, names)) {
    setKnown(names)
    if (same(form.draft, known)) form.change(names)
  }
  // Names reach live standings, so half-typed ones wait for a Save. It is
  // offered only once there is something to save.
  const edited = form.busy || !same(form.draft, names)
  return (
    <SettingsSection
      title="Player name"
      description="Changes reach your entries and current standings right away. Pairings already made keep your previous name."
    >
      <div ref={container} tabIndex={-1} className="outline-none">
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
                onClick={() => {
                  form.change(names)
                  keepFocus()
                }}
              >
                Cancel
              </Button>
            </div>
          )}
        </PlayerNamesForm>
      </div>
    </SettingsSection>
  )
}
