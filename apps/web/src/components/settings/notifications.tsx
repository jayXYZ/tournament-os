import { useId, useRef, useState } from 'react'
import { useQuery } from 'convex/react'
import { ConvexError } from 'convex/values'
import { toast } from 'sonner'
import { mutationErrorMessage, useLivePlayerWrite } from '@paper-pairings/core'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import type { NotificationOwner } from '@paper-pairings/core'
import { SettingsSection } from '@/components/settings/settings-section'
import { SectionHeader } from '@/components/shared/section-header'
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
} from '@/components/ui/field'
import { Switch } from '@/components/ui/switch'
import { useAppAuth } from '@/lib/use-app-auth'

const alerts = [
  ['tournament', 'Tournament start', 'The organizer starts the event.'],
  ['pairing', 'New pairings', 'Your table for the next round is posted.'],
  ['round', 'Round clock', 'The clock starts for your round.'],
  [
    'reminder',
    'Missing result',
    'Your match still needs a result. Only at events where the organizer turns on reminders.',
  ],
] as const

// The website only shows alerts on an open player page. Push and its lock
// screen preview belong to the phone. Quiet hours silence these alerts too but
// are also set there, so here they are only mentioned.
export function AccountNotifications() {
  return (
    <SettingsSection
      title="Notifications"
      description="Alerts shown while you have an event's player page open, here or in the mobile app. Set up push notifications in the mobile app."
    >
      <AlertSwitches />
    </SettingsSection>
  )
}

export function EventNotifications({
  ownerId,
}: {
  ownerId: NotificationOwner
}) {
  return (
    <section className="grid w-full gap-4">
      <SectionHeader
        title="Notifications"
        description="Alerts shown while you have this page open. Turning one off here leaves your other events alone."
      />
      <AlertSwitches key={ownerId} ownerId={ownerId} />
    </section>
  )
}

function AlertSwitches({ ownerId }: { ownerId?: NotificationOwner }) {
  const data = useQuery(api.push.settings, { ownerId })
  if (!data)
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {data === null ? 'Notifications are unavailable.' : 'Loading…'}
      </p>
    )
  const { settings, limits } = data
  return (
    <>
      {alerts.map(([alert, label, description]) => {
        const blocked = !!ownerId && !settings.inApp[alert]
        return (
          <AlertSwitch
            key={alert}
            alert={alert}
            ownerId={ownerId}
            label={label}
            description={
              blocked ? 'Off in your account settings.' : description
            }
            on={settings.inApp[alert] && (limits?.inApp[alert] ?? true)}
            blocked={blocked}
          />
        )
      })}
      {settings.quiet && (
        <p className="text-sm text-muted-foreground">
          Quiet hours from {settings.quiet.from} to {settings.quiet.to} (
          {settings.zone}) silence these too. Change them in the mobile app.
        </p>
      )}
    </>
  )
}

// Each switch saves on its own and stays focusable while it does.
function AlertSwitch({
  alert,
  ownerId,
  label,
  description,
  on,
  blocked,
}: {
  alert: (typeof alerts)[number][0]
  ownerId?: NotificationOwner
  label: string
  description: string
  on: boolean
  blocked: boolean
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
      await write(api.push.setAlert, {
        ownerId,
        alert,
        on: next,
        zone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
      })
    } catch (error) {
      // Only the server's own refusals: a live write's transport errors talk
      // about the event.
      const fallback =
        'Could not update notifications. Check your connection and try again.'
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
    <Field orientation="horizontal" data-disabled={blocked}>
      <FieldContent>
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        <FieldDescription id={`${id}-note`}>{description}</FieldDescription>
      </FieldContent>
      <Switch
        id={id}
        aria-describedby={`${id}-note`}
        aria-busy={pending !== null}
        checked={pending ?? on}
        disabled={blocked}
        onCheckedChange={(next) => void toggle(next)}
      />
    </Field>
  )
}
