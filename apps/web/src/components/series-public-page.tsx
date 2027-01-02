import { suspendedSessions, useSeriesPage } from '@paper-pairings/core'
import { Sessions, useSessionGroups } from './series-sessions'
import { TournamentPublicPageContent } from './tournament-public-page'
import type { SeriesPage } from '@paper-pairings/core'
import { LoadingCard } from '@/components/shared/loading-card'
import { OpenInApp } from '@/components/shared/open-in-app'
import { PageNotFound } from '@/components/shared/page-not-found'
import { SignInToViewEvent } from '@/components/shared/sign-in-to-view'
import { SiteShell, SiteShellBackLink } from '@/components/shared/site-shell'
import { UnverifiedViewerEmpty } from '@/components/shared/viewer-unverified'
import { useAppAuth } from '@/lib/use-app-auth'

// The page a series' link opens (CONTEXT.md "Series"). Players join an on-demand
// event's line here, so while it is open this is the line's own page. Otherwise
// it lists the viewer's own seats, the sessions with room, then the rest, and
// never picks one for them.
export function SeriesPublicPage({
  publicCode,
  inviteCode,
  offerApp,
}: {
  publicCode: string
  inviteCode?: string
  // Arrived from a join link on a phone.
  offerApp: boolean
}) {
  const { user, loading } = useAppAuth()
  const read = useSeriesPage(publicCode, inviteCode, { user, loading })
  return (
    <SiteShell
      subtitle="Event details"
      readingColumn
      actions={<SiteShellBackLink to="/">All tournaments</SiteShellBackLink>}
    >
      {read.state === 'loading' ? (
        <LoadingCard
          title="Loading event"
          description="Fetching its sessions."
        />
      ) : read.state === 'signInToView' ? (
        <SignInToViewEvent className="min-h-80 border bg-card" />
      ) : read.state === 'unverified' ? (
        <UnverifiedViewerEmpty className="min-h-80 border bg-card" />
      ) : read.state === 'notFound' ? (
        <PageNotFound
          title="Event not found"
          description="This event does not exist or is not open to the public."
        />
      ) : read.page.line ? (
        <TournamentPublicPageContent
          publicCode={read.page.line.publicCode}
          inviteCode={inviteCode}
          joinCode={offerApp ? (inviteCode ?? publicCode) : undefined}
        />
      ) : (
        <SeriesDetails
          page={read.page}
          inviteCode={inviteCode}
          offerApp={offerApp}
        />
      )}
    </SiteShell>
  )
}

function SeriesDetails({
  page,
  inviteCode,
  offerApp,
}: {
  page: SeriesPage
  inviteCode?: string
  offerApp: boolean
}) {
  const { mine, open, others } = useSessionGroups(page)
  return (
    <article className="flex flex-col gap-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight wrap-anywhere">
          {page.name}
        </h1>
        {(page.organizationName || !page.organizerReviewed) && (
          <p className="text-sm text-muted-foreground">
            {[
              page.organizationName && `Hosted by ${page.organizationName}`,
              !page.organizerReviewed && 'Unreviewed organizer',
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        )}
        {offerApp && (
          <OpenInApp
            code={inviteCode ?? page.publicCode}
            publicCode={page.publicCode}
            inviteCode={inviteCode}
          />
        )}
      </header>
      {mine.length > 0 && (
        <Sessions title="Your sessions" rows={mine} inviteCode={inviteCode} />
      )}
      {open.length > 0 ? (
        <Sessions title="Open now" rows={open} inviteCode={inviteCode} />
      ) : (
        <p className="rounded-md border bg-muted/50 px-4 py-3 text-sm text-muted-foreground">
          {page.suspended
            ? suspendedSessions
            : `No ${mine.length > 0 ? 'other ' : ''}session has room right now.`}
        </p>
      )}
      {others.length > 0 && (
        <Sessions
          title="Other sessions"
          rows={others}
          inviteCode={inviteCode}
        />
      )}
    </article>
  )
}
