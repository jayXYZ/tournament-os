import { Link } from '@tanstack/react-router'
import {
  describeSession,
  suspendedSessions,
  useSeriesPage,
} from '@paper-pairings/core'
import { ChevronRight } from 'lucide-react'
import type { SeriesPage, SeriesSession } from '@paper-pairings/core'
import { LoadingCard } from '@/components/shared/loading-card'
import { OpenInApp } from '@/components/shared/open-in-app'
import { PageNotFound } from '@/components/shared/page-not-found'
import { SignInToViewEvent } from '@/components/shared/sign-in-to-view'
import { SiteShell, SiteShellBackLink } from '@/components/shared/site-shell'
import { UnverifiedViewerEmpty } from '@/components/shared/viewer-unverified'
import { TournamentLifecycleBadge } from '@/components/tournaments'
import { formatTournamentStartShort } from '@/components/tournaments/tournament-display'
import { useClientClock } from '@/hooks/use-client-clock'
import { formatCents } from '@/lib/money'
import { useAppAuth } from '@/lib/use-app-auth'

// The page a series' link opens (CONTEXT.md "Series"): the viewer's own
// seats, the session with room, then the rest. It never picks one for them.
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
  const now = useClientClock()
  const sessions = page.sessions.map((session) => ({
    session,
    ...describeSession(session, now, page.suspended),
  }))
  const inGroup = (group: (typeof sessions)[number]['group']) =>
    sessions.filter((row) => row.group === group)
  const mine = inGroup('mine')
  const open = inGroup('open')
  const others = inGroup('other')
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

function Sessions({
  title,
  rows,
  inviteCode,
}: {
  title: string
  rows: Array<{ session: SeriesSession } & ReturnType<typeof describeSession>>
  inviteCode?: string
}) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-sm font-medium">{title}</h2>
      <ul className="divide-y rounded-lg border bg-card">
        {rows.map(({ session, group, note }) => (
          <li key={session._id}>
            <Link
              to="/tournaments/$tournamentId"
              params={{ tournamentId: session.publicCode }}
              search={{ invite: inviteCode }}
              className="flex items-center gap-3 px-4 py-3 text-sm hover:bg-muted/50 focus-visible:focus-ring"
            >
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="font-medium wrap-anywhere">
                  {session.name}
                </span>
                <span className="text-muted-foreground">
                  {formatTournamentStartShort(session)}
                </span>
                <span className="text-muted-foreground">
                  {session.registeredCount} of {session.playerCapacity} players
                  {session.entryFeeCents
                    ? ` · ${formatCents(session.entryFeeCents)} entry`
                    : ''}
                </span>
              </div>
              {note ? (
                <span className="text-right">{note}</span>
              ) : group === 'open' ? null : (
                <TournamentLifecycleBadge
                  lifecycle={session.lifecycle}
                  draftStarted={session.draftStarted}
                />
              )}
              <ChevronRight
                className="size-4 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}
