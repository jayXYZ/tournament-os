import {
  AuthLoading,
  Authenticated,
  Unauthenticated,
  useQuery,
} from 'convex/react'
import { LogIn, RotateCcw } from 'lucide-react'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import { EventAssignments } from './event-assignments'
import { Notifications } from '@/components/settings/notifications'

import { PlayerNamesCard } from '@/components/settings/player-names-card'
import { ProfilePrivacyCard } from '@/components/settings/profile-privacy-card'
import { LoadingCard } from '@/components/shared/loading-card'
import { SectionHeader } from '@/components/shared/section-header'
import { SiteShell, SiteShellBackLink } from '@/components/shared/site-shell'
import { Button } from '@/components/ui/button'
import { useEnsureUserRow } from '@/hooks/use-ensure-user-row'
import { useAppAuth } from '@/lib/use-app-auth'

export function PlayerSettingsPage() {
  return (
    <SiteShell
      subtitle="Account settings"
      readingColumn
      toaster
      actions={<SiteShellBackLink to="/">All tournaments</SiteShellBackLink>}
    >
      <AuthLoading>
        <SettingsLoadingCard />
      </AuthLoading>
      <Unauthenticated>
        <SignedOutSettings />
      </Unauthenticated>
      <Authenticated>
        <SettingsContent />
      </Authenticated>
    </SiteShell>
  )
}

function SettingsContent() {
  // A Clerk session can exist before its users row does (first visit);
  // account setup creates it, over this page. The root-level sign-in
  // (EnsureUserRowProvider) follows, and this page surfaces its refusal.
  const { failure: upsertFailure, retry: retryUpsert } = useEnsureUserRow()

  const me = useQuery(api.users.me)
  if (me === undefined) {
    return <SettingsLoadingCard />
  }
  if (me === null) {
    // No users row yet: the query re-renders with it once setup is saved. If
    // the sign-in was refused instead, nothing else will ever resolve this
    // state — surface it with a retry.
    return upsertFailure !== null ? (
      <AccountSetupFailedCard message={upsertFailure} onRetry={retryUpsert} />
    ) : (
      <SettingsLoadingCard />
    )
  }

  return (
    <div className="grid gap-8">
      {/* Its draft starts from the saved names, so wait for account setup. */}
      {me.playerNames && (
        <PlayerNamesCard key={me._id} names={me.playerNames} />
      )}
      <ProfilePrivacyCard me={me} />
      <EventAssignments key={me._id} />
      <Notifications key={me._id} />
    </div>
  )
}

function AccountSetupFailedCard({
  message,
  onRetry,
}: {
  message: string
  onRetry: () => void
}) {
  return (
    <section className="flex flex-col gap-4">
      <SectionHeader title="Couldn't load your account" description={message} />
      <div>
        <Button type="button" onClick={onRetry}>
          <RotateCcw data-icon="inline-start" />
          Try again
        </Button>
      </div>
    </section>
  )
}

function SignedOutSettings() {
  const { refreshAuth } = useAppAuth()

  return (
    <section className="flex flex-col gap-4">
      <SectionHeader
        title="Sign in to manage your settings"
        description="Profile privacy and tournament history controls are tied to your player account."
      />
      <div>
        <Button
          type="button"
          onClick={() => void refreshAuth({ ensureSignedIn: true })}
        >
          <LogIn data-icon="inline-start" />
          Sign in
        </Button>
      </div>
    </section>
  )
}

function SettingsLoadingCard() {
  return (
    <LoadingCard
      title="Loading settings"
      description="Fetching your account."
    />
  )
}
