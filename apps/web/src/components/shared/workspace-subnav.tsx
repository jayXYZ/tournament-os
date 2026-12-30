import { Link, useLocation } from '@tanstack/react-router'

import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { pageColumnClasses } from '@/components/shared/page-column'
import { cn, revealFocused } from '@/lib/utils'

export type WorkspaceSubnavItem = {
  label: string
  href: string
  icon?: LucideIcon
  search?: Record<string, unknown>
  // A notification count for work waiting behind the tab, shown as a pill
  // beside the label; omit (or pass undefined) when there is nothing to
  // flag. `label` is the screen-reader text behind the number.
  notification?: { count: string; label: string }
}

// The 2px rail sits below the active underline, overlapping the bottom
// border by 1px. Reserve its space even while the timer is idle.
export function WorkspaceSubnav({
  items,
  actions,
  rail,
  'aria-label': ariaLabel = 'Section',
}: {
  items: Array<WorkspaceSubnavItem>
  actions?: ReactNode
  rail?: ReactNode
  'aria-label'?: string
}) {
  const pathname = useLocation().pathname
  // A page below a section keeps its tab active. The overview is the parent
  // of every section and comes first, so the last match is the closest.
  const activeHref = items
    .filter((item) => `${pathname}/`.startsWith(`${item.href}/`))
    .at(-1)?.href

  return (
    // The wrapper clips the bar so it appears to lower out from beneath the
    // workspace header rather than slide over it. Only animates on mount (route
    // entry), not on tab switches within the section.
    <div className="shrink-0 overflow-hidden">
      <nav
        aria-label={ariaLabel}
        className="border-b border-border bg-background duration-(--motion-slow) ease-out animate-in slide-in-from-top motion-reduce:animate-none"
      >
        <div
          className={cn(
            pageColumnClasses,
            'flex flex-wrap items-center gap-x-4',
          )}
        >
          {/* Wrap the controls as one unit when their natural width no longer
              fits. Only the tab list scrolls on narrower screens. */}
          <div
            onFocus={revealFocused}
            className="flex min-w-0 max-w-full flex-auto items-center gap-0.5 overflow-x-auto"
          >
            {items.map((item) => {
              const Icon = item.icon
              const isActive = item.href === activeHref
              return (
                <Link
                  key={item.href}
                  to={item.href}
                  search={item.search}
                  data-active={isActive}
                  // The router marks every matching prefix as the current
                  // page. Only the closest section should be announced.
                  activeOptions={{ exact: true, includeSearch: false }}
                  aria-current={isActive || undefined}
                  ref={isActive ? revealSection : undefined}
                  className={cn(
                    'relative flex items-center gap-2 whitespace-nowrap rounded-sm border-b-2 border-transparent px-2 py-3 text-sm font-medium text-muted-foreground transition-colors',
                    'hover:text-foreground',
                    // The scrolling tab list clips anything outside the link.
                    'focus-visible:focus-ring-inset',
                    'data-[active=true]:border-accent-brand data-[active=true]:text-iris-11',
                  )}
                >
                  {Icon ? <Icon className="size-4 shrink-0" /> : null}
                  <span>{item.label}</span>
                  {item.notification ? (
                    <span
                      aria-label={item.notification.label}
                      className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[0.625rem] font-semibold tabular-nums text-primary-foreground"
                    >
                      {item.notification.count}
                    </span>
                  ) : null}
                </Link>
              )
            })}
          </div>
          {actions && (
            <div className="min-w-0 max-w-full flex-auto py-1.5">{actions}</div>
          )}
        </div>
        {rail && (
          <div
            aria-hidden="true"
            className="pointer-events-none relative -mb-px h-[2px]"
          >
            {rail}
          </div>
        )}
      </nav>
    </div>
  )
}

// Keep the selected section in view on deep links without moving the page.
function revealSection(link: HTMLAnchorElement | null) {
  if (!link) return
  const rail = link.parentElement
  if (!rail) return
  const reveal = () => {
    const left =
      link.getBoundingClientRect().left - rail.getBoundingClientRect().left
    if (left < 0 || left + link.offsetWidth > rail.clientWidth)
      rail.scrollLeft += left - (rail.clientWidth - link.offsetWidth) / 2
  }
  reveal()
  // Keep the tab visible when resizing the workspace or toggling the sidebar.
  const observer = new ResizeObserver(reveal)
  observer.observe(rail)
  return () => observer.disconnect()
}
