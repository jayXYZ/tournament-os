import { useNotificationSettings } from '@paper-pairings/core'
import { useState } from 'react'
import type { NotificationOwner } from '@paper-pairings/core'
import { SectionHeader } from '@/components/shared/section-header'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'

export function Notifications({
  ownerId,
  convention = false,
}: {
  ownerId?: NotificationOwner
  convention?: boolean
}) {
  const [open, setOpen] = useState(false)
  return (
    <section className="grid w-full gap-4">
      <SectionHeader
        title="Notifications"
        description={
          convention
            ? 'Conventions have no optional alerts yet. These choices are saved for this convention only. Each tournament has separate settings.'
            : ownerId
              ? 'Turn off account alerts for this event. Match and reporting controls stay available.'
              : 'Set defaults for all events. Enable this phone in the mobile app to receive push alerts.'
        }
      />
      <Button
        variant="outline"
        className="w-fit"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {open ? 'Close settings' : 'Manage notifications'}
      </Button>
      {open && <Editor key={ownerId} ownerId={ownerId} />}
    </section>
  )
}
function Editor({ ownerId }: { ownerId?: NotificationOwner }) {
  const form = useNotificationSettings(ownerId)
  if (!form)
    return (
      <p role="status">
        {form === null ? 'Settings unavailable.' : 'Loading settings…'}
      </p>
    )
  const { settings, change, groups, message, submit, dirty, busy, overridden } =
    form
  const { quiet } = settings
  return (
    <fieldset className="grid gap-4 text-sm" disabled={busy}>
      {!ownerId && (
        <>
          <Toggle
            label="Allow push notifications"
            checked={settings.enabled}
            onChange={(enabled) => change({ enabled })}
          />
          <Toggle
            label="Show table and opponent’s first name on the lock screen"
            checked={settings.detailed}
            onChange={(detailed) => change({ detailed })}
          />
          <label>
            Time zone (IANA)
            <Input
              value={settings.zone}
              onChange={(e) => change({ zone: e.target.value })}
            />
          </label>
          <Toggle
            label="Quiet hours"
            checked={!!quiet}
            onChange={(on) =>
              change({ quiet: on ? { from: '22:00', to: '08:00' } : null })
            }
          />
          {quiet && (
            <div className="flex flex-wrap gap-3">
              {(['from', 'to'] as const).map((k) => (
                <label key={k}>
                  {k === 'from' ? 'From' : 'Until'}
                  <Input
                    type="time"
                    value={quiet[k]}
                    onChange={(e) =>
                      change({ quiet: { ...quiet, [k]: e.target.value } })
                    }
                  />
                </label>
              ))}
            </div>
          )}
        </>
      )}
      {ownerId && (
        <p className="text-muted-foreground">
          Account time zone · {settings.zone}
          {quiet && ` · Quiet from ${quiet.from} to ${quiet.to}`}
        </p>
      )}
      {groups.map((group) => (
        <div key={group.label} className="grid gap-3">
          <h3 className="font-semibold">{group.label}</h3>
          {group.rows.map((row) => (
            <Toggle
              key={row.label}
              label={row.label}
              description={row.source}
              checked={row.on}
              disabled={row.blocked}
              onChange={row.change}
            />
          ))}
        </div>
      ))}
      <p className="text-muted-foreground">
        Result reminders also need an organizer schedule. These settings never
        change email, admission or payment updates.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button disabled={!dirty} onClick={() => void submit()}>
          Save notifications
        </Button>
        {ownerId && (
          <Button
            variant="outline"
            disabled={!dirty && !overridden}
            onClick={() => void submit(true)}
          >
            Use account defaults
          </Button>
        )}
      </div>
      <p role="status">{message}</p>
    </fieldset>
  )
}
function Toggle({
  label,
  description,
  checked,
  disabled,
  onChange,
}: {
  label: string
  description?: string
  checked: boolean
  disabled?: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <label className="flex items-center justify-between gap-3">
      <span>
        {label}
        {description && (
          <span className="block text-xs text-muted-foreground">
            {description}
          </span>
        )}
      </span>
      <Switch
        checked={checked}
        disabled={disabled}
        onCheckedChange={onChange}
      />
    </label>
  )
}
