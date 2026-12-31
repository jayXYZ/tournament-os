import { OrganizationReviewNotice } from './organization-review-notice'
import { SuspensionNotice } from './suspension-notice'
import type { ReactNode } from 'react'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'

import { pageColumnClasses } from '@/components/shared/page-column'
import { cn } from '@/lib/utils'

// An event page passes its own organization, which can differ from the one
// selected in the switcher. It passes null while the event loads.
export function AdminViewsLayout({
  organizationId,
  children,
}: {
  organizationId?: Id<'organizations'> | null
  children: ReactNode
}) {
  return (
    <div
      data-slot="admin-view"
      // Focusable, so a dialog whose opener is gone can return here. It has to
      // be the scroller: focus on anything outside it stops Page Down.
      tabIndex={-1}
      className="min-h-0 min-w-0 flex-1 scroll-py-2 overflow-y-auto outline-none"
    >
      <div
        className={cn(
          pageColumnClasses,
          'grid grid-cols-1 gap-6 py-4 sm:py-6 lg:py-8',
        )}
      >
        <SuspensionNotice />
        <OrganizationReviewNotice organizationId={organizationId} />
        {children}
      </div>
    </div>
  )
}
