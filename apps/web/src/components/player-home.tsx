import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useEventPages, useMyTournaments } from '@paper-pairings/core'
import { LogIn, Settings, ShieldCheck } from 'lucide-react'
import { api } from '@paper-pairings/backend/convex/_generated/api'

import type { TournamentTableSearchParams } from '@/components/tournaments'
import { SiteShell } from '@/components/shared/site-shell'
import { eventPaging } from '@/components/tournaments/event-paging'
import {
  TournamentTable,
  eventFilters,
  publicItems,
} from '@/components/tournaments'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { useClientClock } from '@/hooks/use-client-clock'
import { useAppAuth } from '@/lib/use-app-auth'

export function PlayerHome({
  scheduleSearch,
  onScheduleSearchChange,
}: {
  // Only the public schedule's toolbar is addressable from the URL; the
  // registered list shares the page and keeps its own state.
  scheduleSearch: TournamentTableSearchParams
  onScheduleSearchChange: (next: TournamentTableSearchParams) => void
}) {
  const { user, loading, refreshAuth, signOut } = useAppAuth()
  const [mySearch, setMySearch] = useState<TournamentTableSearchParams>({})
  const mine = eventFilters(mySearch, 'registered')
  // The schedule's buttons follow every entry, whatever the toolbar hides, so
  // filters get a query of their own.
  const entries = useMyTournaments()
  const isFiltered =
    mine.formats.length > 0 ||
    mine.lifecycles.length > 0 ||
    Object.values(mine.datesAndName).some((value) => value !== undefined)
  const filtered = useMyTournaments(
    isFiltered
      ? {
          ...mine.datesAndName,
          formats: mine.formats,
          lifecycles: mine.lifecycles,
        }
      : null,
  )
  const myTournaments = isFiltered ? filtered : entries
  const registrations = new Map(
    // A search can find an entry on a page the full list hasn't loaded.
    [...entries.results, ...filtered.results].map(
      ({ registration, tournament }) => [tournament._id, registration],
    ),
  )
  const now = useClientClock()
  // Changes only at midnight, so the pages already loaded stay put.
  const today = new Date(now).setHours(0, 0, 0, 0)
  const { datesAndName, formats } = eventFilters(scheduleSearch, 'public')
  const schedule = { ...datesAndName, today }
  const tournaments = useEventPages(api.tournaments.lifecycle.listPublic, {
    ...schedule,
    formats,
  })
  const onDemand = useEventPages(api.tournaments.lifecycle.listPublicOnDemand, {
    ...schedule,
    formats,
  })
  const conventions = useEventPages(
    api.conventions.lifecycle.listPublic,
    formats.length ? 'skip' : schedule,
  )
  const paging = eventPaging(
    formats.length
      ? [tournaments, onDemand]
      : [tournaments, onDemand, conventions],
  )
  return (
    <SiteShell
      subtitle="Player tournament finder"
      contentClassName="gap-8"
      actions={
        <>
          <Button asChild type="button" variant="outline">
            <Link to="/admin">
              <ShieldCheck data-icon="inline-start" />
              Admin
            </Link>
          </Button>
          <AuthControls
            loading={loading}
            email={user?.email}
            onSignIn={() => void refreshAuth({ ensureSignedIn: true })}
            onSignOut={() => void signOut()}
          />
        </>
      }
    >
      {user ? (
        <TournamentTable
          variant="registered"
          items={myTournaments.results.map(
            ({
              registration,
              tournament,
              organizationName,
              organizerReviewed,
              suspended,
            }) => ({
              key: registration._id,
              organizationName,
              organizerReviewed,
              suspended,
              registeredCount: tournament.registeredCount,
              registration,
              tournament,
            }),
          )}
          paging={myTournaments}
          search={mySearch}
          onSearchChange={setMySearch}
        />
      ) : null}

      <section className="flex min-w-0 flex-col gap-5">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
            Event schedule
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Public events from today on that haven’t started yet.
          </p>
        </div>
        <TournamentTable
          variant="public"
          now={now}
          items={publicItems(tournaments.results, onDemand.results).map(
            (item) => ({
              ...item,
              registration: registrations.get(item.tournament._id),
            }),
          )}
          conventions={conventions.results.map((convention) => ({
            key: convention._id,
            organizationName: convention.organizationName,
            registeredCount: convention.registeredCount,
            sales: convention.sales,
            convention,
          }))}
          search={scheduleSearch}
          onSearchChange={onScheduleSearchChange}
          paging={paging}
        />
      </section>
    </SiteShell>
  )
}

function AuthControls({
  loading,
  email,
  onSignIn,
  onSignOut,
}: {
  loading: boolean
  email?: string
  onSignIn: () => void
  onSignOut: () => void
}) {
  if (loading) {
    return (
      <Button type="button" variant="outline" size="icon" disabled>
        <Spinner />
        <span className="sr-only">Loading authentication</span>
      </Button>
    )
  }

  if (email) {
    return (
      <div className="flex items-center gap-2">
        <span className="hidden max-w-48 truncate text-sm text-muted-foreground lg:inline">
          {email}
        </span>
        <Button asChild type="button" variant="outline" size="icon">
          <Link to="/settings" aria-label="Account settings">
            <Settings />
          </Link>
        </Button>
        <Button type="button" variant="outline" onClick={onSignOut}>
          Sign out
        </Button>
      </div>
    )
  }

  return (
    <Button type="button" variant="outline" onClick={onSignIn}>
      <LogIn data-icon="inline-start" />
      Sign in
    </Button>
  )
}
