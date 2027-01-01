import type { ReactNode } from 'react'

import { ModeToggle } from '@/components/mode-toggle'
import { BrandMark } from '@/components/shared/brand-mark'
import { pageColumnClasses } from '@/components/shared/page-column'
import { cn } from '@/lib/utils'

export function PublicSiteHeader({
  actions,
  account = <ModeToggle />,
  subtitle,
}: {
  actions?: ReactNode
  // The header's last control. An account menu carries the theme choice itself.
  account?: ReactNode
  subtitle: string
}) {
  return (
    <header className="border-b border-border bg-background">
      <div
        className={cn(
          pageColumnClasses,
          'flex min-h-16 flex-wrap items-center justify-between gap-3 py-2',
        )}
      >
        <div className="flex items-center gap-3">
          <BrandMark className="size-8 text-iris-11" />
          <div>
            <p className="text-base font-semibold leading-none tracking-tight">
              Paper Pairings
            </p>
            <p className="mt-1 text-xs text-muted-foreground">{subtitle}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {actions}
          {account}
        </div>
      </div>
    </header>
  )
}
