import { OrganizationReviewNotice } from './organization-review-notice'
import type { ReactNode } from 'react'

import { pageColumnClasses } from '@/components/shared/page-column'
import { cn } from '@/lib/utils'

export function AdminViewsLayout({ children }: { children: ReactNode }) {
  return (
    <div
      data-slot="admin-view"
      className="min-h-0 min-w-0 flex-1 scroll-py-2 overflow-y-auto"
    >
      <div
        className={cn(
          pageColumnClasses,
          'grid grid-cols-1 gap-6 py-4 sm:py-6 lg:py-8',
        )}
      >
        <OrganizationReviewNotice />
        {children}
      </div>
    </div>
  )
}
