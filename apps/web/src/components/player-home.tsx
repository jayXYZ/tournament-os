import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useEventPages, useMyTournaments } from '@paper-pairings/core'
import { LogIn, RefreshCw, Settings, ShieldCheck } from 'lucide-react'
import { api } from '@paper-pairings/backend/convex/_generated/api'

import { ToggleGroup } from 'radix-ui'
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
  view,
  onViewChange,
  onScheduleSearchChange,
}: {
  // Only the public schedule's toolbar is addressable from the URL; the
  // registered list shares the page and keeps its own state.
  view: 'upcoming' | 'open'
  onViewChange: (view: 'upcoming' | 'open') => void
  scheduleSearch: TournamentTableSearchParams
  onScheduleSearchChange: (next: TournamentTableSearchParams) => void
}) {
  const { user, loading, refreshAuth, signOut } = useAppAuth()
  const [mySearch, setMySearch] = useState<TournamentTableSearchParams>({})
  const mine = eventFilters(mySearch, 'registered')
  const myTournaments = useMyTournaments({
    ...mine.datesAndName,
    formats: mine.formats,
    lifecycles: mine.lifecycles,
  })
  const clock = useClientClock()
  // Changing now resets every cursor, including sparse search progress.
  // Refresh on a new search (including browser navigation) or by request.
  const { datesAndName, formats } = eventFilters(scheduleSearch, 'public')
  const key = JSON.stringify([view, datesAndName, formats])
  const [snapshot, setSnapshot] = useState({ key, now: clock })
  if (snapshot.key !== key) setSnapshot({ key, now: clock })
  const schedule = { ...datesAndName, now: snapshot.now, view }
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
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
              Event schedule
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {view === 'upcoming'
                ? 'Public events that haven’t started yet.'
                : 'Registration or badge sales are open, including at the door.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <ToggleGroup.Root
              type="single"
              value={view}
              aria-label="Event schedule"
              onValueChange={(value) => {
                if (value === 'open' || value === 'upcoming')
                  onViewChange(value)
              }}
              className="inline-flex rounded-lg bg-muted p-1"
            >
              {(['upcoming', 'open'] as const).map((option) => (
                <ToggleGroup.Item
                  key={option}
                  value={option}
                  className="rounded-md px-3 py-1.5 text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:focus-ring data-[state=on]:bg-card data-[state=on]:text-foreground data-[state=on]:shadow-2"
                >
                  {option === 'upcoming' ? 'Upcoming' : 'Open now'}
                </ToggleGroup.Item>
              ))}
            </ToggleGroup.Root>
            {clock !== snapshot.now && (
              <Button
                variant="outline"
                size="icon"
                title={
                  'Refresh results from ' +
                  new Date(snapshot.now).toLocaleString()
                }
                onClick={() => setSnapshot({ key, now: clock })}
              >
                <RefreshCw />
                <span className="sr-only">
                  Refresh results from {new Date(snapshot.now).toLocaleString()}
                </span>
              </Button>
            )}
          </div>
        </div>
        <TournamentTable
          variant="public"
          publicView={view}
          now={clock}
          items={publicItems(tournaments.results, onDemand.results)}
          conventions={conventions.results.map((convention) => ({
            key: convention._id,
            organizationName: convention.organizationName,
            registeredCount: convention.registeredCount,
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
