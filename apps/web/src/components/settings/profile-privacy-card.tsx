import { useId, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useMutation } from 'convex/react'
import { ExternalLink } from 'lucide-react'
import { toast } from 'sonner'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import type { Doc } from '@paper-pairings/backend/convex/_generated/dataModel'
import { SettingsSection } from '@/components/settings/settings-section'
import { Button } from '@/components/ui/button'
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
} from '@/components/ui/field'
import { Switch } from '@/components/ui/switch'
import { useBusyAction } from '@/hooks/use-busy-action'

export function ProfilePrivacyCard({
  me,
}: {
  me: Pick<
    Doc<'users'>,
    'profileVisibility' | 'historyVisibility' | 'publicCode'
  >
}) {
  const updateSettings = useMutation(api.users.updateMyProfileSettings)

  // A missing value means "public" (legacy rows); only explicit "private"
  // hides anything — mirrors the backend's read rule.
  const profileVisible = me.profileVisibility !== 'private'
  const historyVisible = me.historyVisibility !== 'private'

  return (
    <SettingsSection
      title="Profile privacy"
      description="What other players see when they open your profile."
    >
      <PrivacySwitch
        label="Public profile"
        description="When off, your profile page looks like it does not exist to everyone but you."
        on={profileVisible}
        failure="Could not update profile visibility."
        save={async (on) => {
          await updateSettings({ profileVisibility: on ? 'public' : 'private' })
          toast.success(
            on
              ? 'Your profile is now public.'
              : 'Your profile is now hidden from everyone but you.',
          )
        }}
      />
      <PrivacySwitch
        label="Show tournament history"
        description={`When off, your profile stays visible but your past tournament results are hidden from everyone but you.${
          profileVisible ? '' : ' Unavailable while your profile is private.'
        }`}
        on={historyVisible}
        disabled={!profileVisible}
        failure="Could not update history visibility."
        save={async (on) => {
          await updateSettings({ historyVisibility: on ? 'public' : 'private' })
          toast.success(
            on
              ? 'Your tournament history is now visible on your profile.'
              : 'Your tournament history is now hidden from everyone but you.',
          )
        }}
      />
      <div>
        <Button asChild type="button" variant="outline">
          <Link
            to="/users/$publicCode"
            params={{ publicCode: String(me.publicCode) }}
          >
            <ExternalLink data-icon="inline-start" />
            View public profile
          </Link>
        </Button>
      </div>
    </SettingsSection>
  )
}

// Each switch saves on its own and stays focusable while it does.
function PrivacySwitch({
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
  save: (on: boolean) => Promise<void>
}) {
  const id = useId()
  const { busy, run } = useBusyAction()
  const [next, setNext] = useState(on)
  return (
    <Field orientation="horizontal" data-disabled={disabled}>
      <FieldContent>
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        <FieldDescription id={`${id}-note`}>{description}</FieldDescription>
      </FieldContent>
      <Switch
        id={id}
        aria-describedby={`${id}-note`}
        aria-busy={busy}
        checked={busy ? next : on}
        disabled={disabled}
        onCheckedChange={(checked) => {
          if (busy) return
          setNext(checked)
          void run(() => save(checked), failure)
        }}
      />
    </Field>
  )
}
