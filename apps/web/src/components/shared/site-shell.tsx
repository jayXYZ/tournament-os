import { createLink } from '@tanstack/react-router'
import { ArrowLeft } from 'lucide-react'
import type { ComponentPropsWithRef, ReactNode } from 'react'

import { BrandMark } from '@/components/shared/brand-mark'
import {
  pageColumnClasses,
  readingColumnClasses,
} from '@/components/shared/page-column'
import { PublicSiteHeader } from '@/components/shared/public-site-header'
import { Button } from '@/components/ui/button'
import { Toaster } from '@/components/ui/sonner'
import { cn } from '@/lib/utils'

// Shared shell for the player-facing pages: the public site header over a
// centered content column, with the page-level Toaster.
//
// Every page renders the same `pageColumnClasses` column for its header rail,
// content and any pinned bars, so nothing shifts sideways when navigating
// between routes. Text-heavy pages pass `readingColumn` to narrow the content
// itself inside that column; the frame never changes width.
//
// Pages that read like the native app on phones (the player controller
// surfaces) pass `appBar`: below `lg` the site header gives way to a compact
// sticky app bar carrying the page's live status. From `lg` up the site's
// standard chrome returns, so the page matches the rest of the website.
// These pages can also pin a `bottomBar` to the viewport bottom; the shell
// aligns it with the content column and keeps the content clear of it.
export function SiteShell({
  subtitle,
  actions,
  account,
  readingColumn = false,
  appBar,
  bottomBar,
  bottomBarLgHidden = false,
  contentClassName,
  toaster = false,
  children,
}: {
  subtitle: string
  actions?: ReactNode
  // Replaces the header's theme toggle, for pages with an account menu.
  account?: ReactNode
  // Cap the content at a reading width inside the shared page column.
  readingColumn?: boolean
  // Content for the phone app bar; pass `true` for the default brand row.
  // Omit it entirely to keep the site header at every viewport.
  appBar?: ReactNode
  // Content for a bar pinned to the viewport bottom (tab bar, submit
  // footer). The shell owns the fixed chrome, centers the content on the
  // same column as the page content, and pads the content bottom so nothing
  // ends up hidden under the bar. Part of the app chrome: only rendered for
  // pages that pass `appBar`.
  bottomBar?: ReactNode
  // Hide the bottom bar from `lg` up (and drop its content clearance
  // there), for bars that belong to the phone chrome only.
  bottomBarLgHidden?: boolean
  contentClassName?: string
  toaster?: boolean
  children: ReactNode
}) {
  const siteHeader = (
    <PublicSiteHeader subtitle={subtitle} actions={actions} account={account} />
  )

  return (
    <main
      className="min-h-(--safe-height) bg-background text-foreground"
      ref={appBar ? measureChrome : undefined}
    >
      {appBar ? (
        <>
          <header
            data-site-sticky
            className="sticky top-0 -mt-(--safe-top) pt-(--safe-top) z-10 border-b border-border bg-background lg:hidden"
          >
            <div className={cn(pageColumnClasses, 'py-3')}>
              {appBar === true ? (
                <div className="flex items-center gap-3">
                  <BrandMark className="size-8" />
                  <p className="text-sm font-semibold">{subtitle}</p>
                </div>
              ) : (
                appBar
              )}
            </div>
          </header>
          <div className="hidden lg:block">{siteHeader}</div>
          <div
            className={cn(
              pageColumnClasses,
              // Body padding already accounts for the bottom inset.
              bottomBar
                ? 'pb-[calc(var(--bottom-clearance)-var(--safe-bottom)+2rem)]'
                : 'pb-24 lg:pb-16',
              bottomBarLgHidden && 'lg:pb-16',
              contentClassName,
            )}
          >
            {children}
          </div>
          {bottomBar ? (
            <div
              ref={measureFooter}
              data-site-footer
              className={cn(
                'fixed inset-x-0 bottom-0 pl-(--safe-left) pr-(--safe-right) pb-(--safe-bottom) z-10 border-t border-border bg-background',
                bottomBarLgHidden && 'lg:hidden',
              )}
            >
              <div className={pageColumnClasses}>{bottomBar}</div>
            </div>
          ) : null}
        </>
      ) : (
        <>
          {siteHeader}
          <section className={cn(pageColumnClasses, 'py-8')}>
            <div
              className={cn(
                readingColumn && readingColumnClasses,
                // A zero-minimum grid track lets wide tables scroll inside
                // their own containers instead of widening the page.
                'grid grid-cols-1 gap-6',
                contentClassName,
              )}
            >
              {children}
            </div>
          </section>
        </>
      )}
      {toaster ? <Toaster /> : null}
    </main>
  )
}

// The document scrolls, so its scroll padding must follow the visible bars.
// Observe the border box to include wrapping, borders and changing insets.
// React runs the ref cleanup when navigating away or closing submissions.
function measureBars(property: string, bars: Array<HTMLElement>) {
  const root = document.documentElement.style
  const update = () =>
    root.setProperty(
      property,
      Math.max(0, ...bars.map((bar) => bar.offsetHeight)) + 'px',
    )
  update()
  const observer = new ResizeObserver(update)
  for (const bar of bars) observer.observe(bar, { box: 'border-box' })
  return () => {
    observer.disconnect()
    root.removeProperty(property)
  }
}

function measureChrome(shell: HTMLElement | null) {
  if (!shell) return
  return measureBars(
    '--sticky-height',
    Array.from(shell.querySelectorAll<HTMLElement>('[data-site-sticky]')),
  )
}

function measureFooter(footer: HTMLElement | null) {
  if (!footer) return
  return measureBars('--footer-height', [footer])
}

function BackLinkAnchor({ children, ...props }: ComponentPropsWithRef<'a'>) {
  return (
    <Button asChild variant="ghost">
      <a {...props}>
        <ArrowLeft data-icon="inline-start" />
        {children}
      </a>
    </Button>
  )
}

// The ghost back-navigation link every page puts in the site header's
// `actions` slot, so the ArrowLeft markup exists once. A full router Link via
// createLink, so `to`/`params` stay typed at the call site.
export const SiteShellBackLink = createLink(BackLinkAnchor)
