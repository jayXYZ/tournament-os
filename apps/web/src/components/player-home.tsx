import { useMemo, useState } from 'react'
import { useHydrated } from '@tanstack/react-router'
import { useEventPages, useMyTournaments } from '@paper-pairings/core'
import { api } from '@paper-pairings/backend/convex/_generated/api'

import type { TournamentTableSearchParams } from '@/components/tournaments'
import type { PrefetchedSchedule } from '@/lib/server-prefetch'
import { AccountMenu } from '@/components/shared/account-menu'
import { SiteShell } from '@/components/shared/site-shell'
import { eventPaging } from '@/components/tournaments/event-paging'
import {
  TournamentTable,
  eventFilters,
  publicItems,
} from '@/components/tournaments'
import { useClientClock } from '@/hooks/use-client-clock'
import { useAppAuth } from '@/lib/use-app-auth'

export function PlayerHome({
  scheduleSearch,
  onScheduleSearchChange,
  prefetched,
}: {
  // Rows the server read for the first render (server-prefetch.ts).
  prefetched?: PrefetchedSchedule
  // Only the public schedule's toolbar is addressable from the URL; the
  // registered list shares the page and keeps its own state.
  scheduleSearch: TournamentTableSearchParams
  onScheduleSearchChange: (next: TournamentTableSearchParams) => void
}) {
  const { user } = useAppAuth()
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
  const myItems = useMemo(
    () =>
      myTournaments.results.map(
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
      ),
    [myTournaments.results],
  )
  const clock = useClientClock()
  const hydrated = useHydrated()
  // The browser's first render has to match the server's, minutes included.
  const now = prefetched && !hydrated ? prefetched.now : clock
  // Changes only at midnight, so the pages already loaded stay put.
  const today = new Date(clock).setHours(0, 0, 0, 0)
  const { datesAndName, formats } = eventFilters(scheduleSearch, 'public')
  const schedule = { ...datesAndName, today }
  const tournaments = useEventPages(
    api.tournaments.lifecycle.listPublic,
    { ...schedule, formats },
    prefetched?.tournaments,
  )
  const onDemand = useEventPages(
    api.tournaments.lifecycle.listPublicOnDemand,
    { ...schedule, formats },
    prefetched?.onDemand,
  )
  const conventions = useEventPages(
    api.conventions.lifecycle.listPublic,
    formats.length ? 'skip' : schedule,
    prefetched?.conventions,
  )
  const scheduleItems = useMemo(() => {
    const registrations = new Map(
      // A search can find an entry on a page the full list hasn't loaded.
      [...entries.results, ...filtered.results].map(
        ({ registration, tournament }) => [tournament._id, registration],
      ),
    )
    return publicItems(tournaments.results, onDemand.results).map((item) => ({
      ...item,
      registration: registrations.get(item.tournament._id),
    }))
  }, [entries.results, filtered.results, tournaments.results, onDemand.results])
  const scheduleConventions = useMemo(
    () =>
      conventions.results.map((convention) => ({
        key: convention._id,
        organizationName: convention.organizationName,
        registeredCount: convention.registeredCount,
        sales: convention.sales,
        convention,
      })),
    [conventions.results],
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
      account={<AccountMenu />}
    >
      {user ? (
        <TournamentTable
          variant="registered"
          items={myItems}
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
          items={scheduleItems}
          conventions={scheduleConventions}
          search={scheduleSearch}
          onSearchChange={onScheduleSearchChange}
          paging={paging}
        />
      </section>
    </SiteShell>
  )
}
