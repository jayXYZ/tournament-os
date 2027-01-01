import { useId, useRef, useState } from 'react'
import { ConvexError } from 'convex/values'
import { toast } from 'sonner'
import { mutationErrorMessage, useLivePlayerWrite } from '@paper-pairings/core'
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
} from '@/components/ui/field'
import { Switch } from '@/components/ui/switch'
import { useAppAuth } from '@/lib/use-app-auth'

// A setting that saves as it is switched. It stays focusable while it saves,
// and goes back if the save fails. Offline that is at once: a queued change
// would look saved and be lost with the tab.
export function LiveSwitch({
  label,
  description,
  on,
  disabled = false,
  failure,
  save,
}: {
  label: string
  description: string
  on: boolean
  disabled?: boolean
  failure: string
  save: (
    write: ReturnType<typeof useLivePlayerWrite>,
    next: boolean,
  ) => Promise<unknown>
}) {
  const id = useId()
  const { userId } = useAppAuth()
  const write = useLivePlayerWrite(userId ?? null)
  const saving = useRef(false)
  const [pending, setPending] = useState<boolean | null>(null)

  async function toggle(next: boolean) {
    if (saving.current) return
    saving.current = true
    setPending(next)
    try {
      await save(write, next)
    } catch (error) {
      // Only the server's own refusals: a live write's transport errors talk
      // about the event.
      const fallback = `${failure} Check your connection and try again.`
      toast.error(
        error instanceof ConvexError
          ? mutationErrorMessage(error, fallback)
          : fallback,
      )
    } finally {
      saving.current = false
      setPending(null)
    }
  }

  return (
    <Field orientation="horizontal" data-disabled={disabled}>
      <FieldContent>
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        <FieldDescription id={`${id}-note`}>{description}</FieldDescription>
      </FieldContent>
      <Switch
        id={id}
        aria-describedby={`${id}-note`}
        aria-busy={pending !== null}
        checked={pending ?? on}
        disabled={disabled}
        onCheckedChange={(next) => void toggle(next)}
      />
    </Field>
  )
}
