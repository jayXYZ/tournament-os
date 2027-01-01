import { Link } from '@tanstack/react-router'
import { ExternalLink } from 'lucide-react'
import { toast } from 'sonner'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import type { Doc } from '@paper-pairings/backend/convex/_generated/dataModel'
import { LiveSwitch } from '@/components/settings/live-switch'
import { SettingsSection } from '@/components/settings/settings-section'
import { Button } from '@/components/ui/button'

export function ProfilePrivacyCard({
  me,
}: {
  me: Pick<
    Doc<'users'>,
    'profileVisibility' | 'historyVisibility' | 'publicCode'
  >
}) {
  // A missing value means "public" (legacy rows); only explicit "private"
  // hides anything — mirrors the backend's read rule.
  const profileVisible = me.profileVisibility !== 'private'
  const historyVisible = me.historyVisibility !== 'private'

  return (
    <SettingsSection
      title="Profile privacy"
      description="What other players see when they open your profile."
    >
      <LiveSwitch
        label="Public profile"
        description="When off, your profile page looks like it does not exist to everyone but you."
        on={profileVisible}
        failure="Could not update profile visibility."
        save={async (write, on) => {
          await write(api.users.updateMyProfileSettings, {
            profileVisibility: on ? 'public' : 'private',
          })
          toast.success(
            on
              ? 'Your profile is now public.'
              : 'Your profile is now hidden from everyone but you.',
          )
        }}
      />
      <LiveSwitch
        label="Show tournament history"
        description={`When off, your profile stays visible but your past tournament results are hidden from everyone but you.${
          profileVisible ? '' : ' Unavailable while your profile is private.'
        }`}
        on={historyVisible}
        disabled={!profileVisible}
        failure="Could not update history visibility."
        save={async (write, on) => {
          await write(api.users.updateMyProfileSettings, {
            historyVisibility: on ? 'public' : 'private',
          })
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
