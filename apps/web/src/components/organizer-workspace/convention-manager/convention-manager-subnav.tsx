import {
  ClipboardList,
  LayoutDashboard,
  ScrollText,
  Settings,
  Trophy,
} from 'lucide-react'
import { useQuery } from 'convex/react'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import type {
  Doc,
  Id,
} from '@paper-pairings/backend/convex/_generated/dataModel'
import type { WorkspaceSubnavItem } from '@/components/shared/workspace-subnav'
import { WorkspaceSubnav } from '@/components/shared/workspace-subnav'

// The Registrations tab's notification: badge requests awaiting a decision,
// which can only be made while badges are open. As on a tournament, requests
// outlast the approval setting.
function usePendingReviewNotification(
  conventionId: Id<'conventions'>,
  lifecycle: Doc<'conventions'>['lifecycle'],
): WorkspaceSubnavItem['notification'] {
  const pending = useQuery(
    api.conventions.badgeReview.getPendingReviewCount,
    lifecycle === 'registration' ? { conventionId } : 'skip',
  )
  if (pending === undefined || pending.count === 0) {
    return undefined
  }
  const count = pending.capped ? `${pending.count}+` : String(pending.count)
  return {
    count,
    label: `${count} badge requests awaiting review`,
  }
}

export function ConventionManagerSubnav({
  publicCode,
  conventionId,
  lifecycle,
}: {
  publicCode: string
  conventionId: Id<'conventions'>
  lifecycle: Doc<'conventions'>['lifecycle']
}) {
  const pendingReview = usePendingReviewNotification(conventionId, lifecycle)
  const base = `/admin/conventions/${publicCode}`
  const items: Array<WorkspaceSubnavItem> = [
    { label: 'Overview', href: base, icon: LayoutDashboard },
    {
      label: 'Registrations',
      href: `${base}/registrations`,
      icon: ClipboardList,
      notification: pendingReview,
    },
    { label: 'Events', href: `${base}/events`, icon: Trophy },
    { label: 'Log', href: `${base}/log`, icon: ScrollText },
    { label: 'Settings', href: `${base}/settings`, icon: Settings },
  ]

  return <WorkspaceSubnav aria-label="Convention sections" items={items} />
}
