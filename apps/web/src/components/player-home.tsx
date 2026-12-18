import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useEventPages, useMyTournaments } from '@paper-pairings/core'
import { CalendarDays, LogIn, Settings, ShieldCheck, Users } from 'lucide-react'
import { api } from '@paper-pairings/backend/convex/_generated/api'

import type { TournamentTableSearchParams } from '@/components/tournaments'
import { SiteShell } from '@/components/shared/site-shell'
import { eventPaging } from '@/components/tournaments/event-paging'
import { TournamentTable, eventFilters } from '@/components/tournaments'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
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
  const conventions = useEventPages(
    api.conventions.lifecycle.listPublic,
    formats.length ? 'skip' : schedule,
  )
  const paging = eventPaging(
    formats.length ? [tournaments] : [tournaments, conventions],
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
            ({ registration, tournament, organizationName }) => ({
              key: registration._id,
              organizationName,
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

      <div className="flex flex-col justify-between gap-5 md:flex-row md:items-end">
        <div className="space-y-3">
          <h1 className="text-2xl font-semibold tracking-tight">
            Event schedule
          </h1>
          <div className="flex gap-2">
            {(['upcoming', 'open'] as const).map((option) => (
              <Button
                key={option}
                type="button"
                variant={view === option ? 'default' : 'outline'}
                aria-pressed={view === option}
                onClick={() => {
                  onViewChange(option)
                }}
              >
                {option === 'upcoming' ? 'Upcoming' : 'Open now'}
              </Button>
            ))}
          </div>
        </div>
        <div className="grid gap-2 text-sm text-muted-foreground">
          <StatusLine
            icon={CalendarDays}
            label={
              view === 'upcoming'
                ? 'Public events that haven’t started yet'
                : 'Registration or badge sales open, including door sales'
            }
          />
          <StatusLine
            icon={Users}
            label="Open an event for entry requirements"
          />
          {clock !== snapshot.now ? (
            <Button
              variant="link"
              className="h-auto min-h-8 whitespace-normal"
              onClick={() => setSnapshot({ key, now: clock })}
            >
              Refresh results from {new Date(snapshot.now).toLocaleString()}
            </Button>
          ) : null}
        </div>
      </div>

      <Separator />

      <TournamentTable
        variant="public"
        publicView={view}
        items={tournaments.results.map((tournament) => ({
          key: tournament._id,
          organizationName: tournament.organizationName,
          registeredCount: tournament.registeredCount,
          tournament,
        }))}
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

function StatusLine({
  icon: Icon,
  label,
}: {
  icon: typeof CalendarDays
  label: string
}) {
  return (
    <div className="flex items-center gap-2">
      <Icon className="size-4 text-muted-foreground" aria-hidden="true" />
      <span>{label}</span>
    </div>
  )
}
