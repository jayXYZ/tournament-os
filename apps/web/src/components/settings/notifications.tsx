import { useId } from 'react'
import { useMutation, useQuery } from 'convex/react'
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
import { useBusyAction } from '@/hooks/use-busy-action'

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
const allOn = { tournament: true, pairing: true, round: true, reminder: true }

// The website only shows alerts inside an open event page. Push, its lock
// screen preview and quiet hours belong to the phone, so the mobile app is
// the only place to change them.
export function AccountNotifications() {
  return (
    <SettingsSection
      title="Notifications"
      description="Alerts shown while you have an event open, here or in the mobile app. Set up push notifications in the mobile app."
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
        description="Turn off alerts for this event only."
      />
      <AlertSwitches key={ownerId} ownerId={ownerId} />
    </section>
  )
}

function AlertSwitches({ ownerId }: { ownerId?: NotificationOwner }) {
  const id = useId()
  const data = useQuery(api.push.settings, { ownerId })
  const save = useMutation(api.push.save)
  const override = useMutation(api.push.override)
  const { busy, run } = useBusyAction()

  if (!data)
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {data === null ? 'Notifications are unavailable.' : 'Loading…'}
      </p>
    )

  const { settings, configured } = data
  const limits = data.limits ?? { inApp: allOn, push: allOn }

  // Push choices are sent back as they were.
  function toggle(alert: keyof typeof allOn, on: boolean) {
    void run(
      () =>
        ownerId
          ? override({
              ownerId,
              channels: { ...limits, inApp: { ...limits.inApp, [alert]: on } },
            })
          : save({
              settings: {
                ...settings,
                // A first save also fixes the zone quiet hours will use.
                zone: configured
                  ? settings.zone
                  : Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
                inApp: { ...settings.inApp, [alert]: on },
              },
            }),
      'Could not update notifications.',
    )
  }

  return (
    <>
      {alerts.map(([alert, label, description]) => {
        const blocked = !!ownerId && !settings.inApp[alert]
        const disabled = busy || blocked
        return (
          <Field key={alert} orientation="horizontal" data-disabled={disabled}>
            <FieldContent>
              <FieldLabel htmlFor={`${id}-${alert}`}>{label}</FieldLabel>
              <FieldDescription id={`${id}-${alert}-note`}>
                {blocked ? 'Off in your account settings.' : description}
              </FieldDescription>
            </FieldContent>
            <Switch
              id={`${id}-${alert}`}
              aria-describedby={`${id}-${alert}-note`}
              checked={
                settings.inApp[alert] && (!ownerId || limits.inApp[alert])
              }
              disabled={disabled}
              onCheckedChange={(on) => toggle(alert, on)}
            />
          </Field>
        )
      })}
    </>
  )
}
