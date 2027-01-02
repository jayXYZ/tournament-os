import { useQuery } from 'convex/react'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import type { NotificationOwner } from '@paper-pairings/core'
import { LiveSwitch } from '@/components/settings/live-switch'
import { SettingsSection } from '@/components/settings/settings-section'
import { SectionHeader } from '@/components/shared/section-header'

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

// The website shows alerts on any page while it is open. Push and its lock
// screen preview belong to the phone. Quiet hours silence these alerts too but
// are also set there, so here they are only mentioned.
export function AccountNotifications() {
  return (
    <SettingsSection
      title="Notifications"
      description="Alerts shown while you have this site open, or an event open in the mobile app. Set up push notifications in the mobile app."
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
        description="Alerts for this event, shown on any page while you have this site open. Turning one off here leaves your other events alone."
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
          <LiveSwitch
            key={alert}
            label={label}
            description={
              blocked ? 'Off in your account settings.' : description
            }
            on={settings.inApp[alert] && (limits?.inApp[alert] ?? true)}
            disabled={blocked}
            failure="Could not update notifications."
            save={(write, on) =>
              write(api.push.setAlert, {
                ownerId,
                alert,
                on,
                zone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
              })
            }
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
