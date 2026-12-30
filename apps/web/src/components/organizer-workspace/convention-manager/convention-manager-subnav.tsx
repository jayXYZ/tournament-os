import {
  ClipboardList,
  LayoutDashboard,
  ScrollText,
  Settings,
  Trophy,
} from 'lucide-react'
import { useQuery } from 'convex/react'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { WorkspaceSubnavItem } from '@/components/shared/workspace-subnav'
import { WorkspaceSubnav } from '@/components/shared/workspace-subnav'

// The Registrations tab's notification: badge requests awaiting a decision.
function usePendingReviewNotification(
  conventionId: Id<'conventions'>,
): WorkspaceSubnavItem['notification'] {
  const pending = useQuery(api.conventions.badgeReview.getPendingReviewCount, {
    conventionId,
  })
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
}: {
  publicCode: string
  conventionId: Id<'conventions'>
}) {
  const pendingReview = usePendingReviewNotification(conventionId)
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
