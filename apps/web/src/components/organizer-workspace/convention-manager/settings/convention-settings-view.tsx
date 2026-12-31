import { useQuery } from 'convex/react'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { useManagedConvention } from '../convention-manager-context'
import { BadgeApprovalCard } from './badge-approval-card'
import { BadgeGatingCard } from './badge-gating-card'
import { ConventionDangerZoneCard } from './convention-danger-zone-card'
import { ConventionLifecycleCard } from './convention-lifecycle-card'
import { ConventionPayoutCard } from './convention-payout-card'
import { ConventionSettingsCard } from './convention-settings-card'
import { InviteLinkCard } from './invite-link-card'
import { isConventionLocked } from './is-convention-locked'
import { RefundPolicyCard } from './refund-policy-card'
import { TicketTypesCard } from './ticket-types-card'
import {
  TournamentLifecycleBadge,
  TournamentVisibilityBadge,
} from '@/components/tournaments'
import { Skeleton } from '@/components/ui/skeleton'

export function ConventionSettingsView() {
  const { publicCode } = useManagedConvention()
  const managed = useQuery(api.conventions.lifecycle.getManagedConvention, {
    publicCode,
  })

  if (managed === undefined) {
    return <Skeleton className="h-72" />
  }
  if (managed === null) {
    return (
      <p className="text-sm text-muted-foreground">Convention not found.</p>
    )
  }
  const { convention } = managed

  return (
    <section className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <TournamentLifecycleBadge lifecycle={convention.lifecycle} />
        <TournamentVisibilityBadge visibility={convention.visibility} />
      </div>
      {isConventionLocked(convention) ? (
        <p className="rounded-md border bg-muted/50 px-4 py-3 text-sm text-muted-foreground">
          {convention.lifecycle === 'cancelled'
            ? 'This convention has been cancelled. Its settings can no longer be changed, but a live invite link can still be disabled.'
            : 'Settings are locked once the convention is over. Visibility can still be changed, and a live invite link can still be disabled.'}
        </p>
      ) : null}
      <ConventionSettingsCard
        key={JSON.stringify([
          convention._id,
          convention.venueId,
          convention.timeZone,
          convention.startDate,
          convention.endDate,
        ])}
        convention={convention}
      />
      <InviteLinkCard convention={convention} />
      <BadgeApprovalCard convention={convention} />
      <BadgeGatingCard convention={convention} />
      <TicketTypesCard key={convention.timeZone} convention={convention} />
      <RefundPolicyCard
        key={JSON.stringify([
          convention._id,
          convention.timeZone,
          convention.refundDeadline,
        ])}
        convention={convention}
      />
      <ConventionPayoutCard convention={convention} />
      <ConventionLifecycleCard convention={convention} />
      <ConventionDangerZoneCard
        convention={convention}
        retainHistory={managed.retainHistory}
      />
    </section>
  )
}
