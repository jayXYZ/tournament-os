import { Link, useLocation } from '@tanstack/react-router'
import { useQuery } from 'convex/react'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import type { AdminView } from './types'
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb'
import { Skeleton } from '@/components/ui/skeleton'

const viewLabels: Record<AdminView, string> = {
  tournaments: 'Tournaments',
  conventions: 'Conventions',
  broadcasts: 'Broadcasts',
  staff: 'Staff',
  organization: 'Organization',
}

const tournamentPageLabels: Record<string, string> = {
  registrations: 'Registrations',
  pairings: 'Pairings',
  timer: 'Timer',
  standings: 'Standings',
  log: 'Activity',
  settings: 'Settings',
}

const conventionPageLabels: Record<string, string> = {
  registrations: 'Registrations',
  events: 'Events',
  settings: 'Settings',
  log: 'Log',
}

const broadcastPageLabels: Record<string, string> = { setup: 'Setup' }

export function viewFromPathname(pathname: string): AdminView {
  if (pathname.startsWith('/admin/conventions')) {
    return 'conventions'
  }
  if (pathname.startsWith('/admin/broadcasts')) {
    return 'broadcasts'
  }
  if (pathname.startsWith('/admin/staff')) {
    return 'staff'
  }
  if (pathname.startsWith('/admin/organization')) {
    return 'organization'
  }
  return 'tournaments'
}

export function AdminBreadcrumb() {
  const pathname = useLocation().pathname
  const tournamentMatch = pathname.match(
    /^\/admin\/tournaments\/([^/]+)(?:\/([^/]+))?/,
  )

  if (tournamentMatch) {
    return (
      <TournamentBreadcrumb
        publicCode={tournamentMatch[1]}
        segment={tournamentMatch[2]}
      />
    )
  }

  const conventionMatch = pathname.match(
    /^\/admin\/conventions\/([^/]+)(?:\/([^/]+))?/,
  )

  if (conventionMatch) {
    return (
      <ConventionBreadcrumb
        publicCode={conventionMatch[1]}
        segment={conventionMatch[2]}
      />
    )
  }

  const broadcastMatch = pathname.match(
    /^\/admin\/broadcasts\/(?!templates\/)([^/]+)(?:\/([^/]+))?/,
  )

  if (broadcastMatch) {
    return (
      <BroadcastBreadcrumb
        broadcastId={broadcastMatch[1]}
        segment={broadcastMatch[2]}
      />
    )
  }

  return (
    <Breadcrumb>
      <BreadcrumbList>
        <BreadcrumbItem>
          <BreadcrumbPage>
            {viewLabels[viewFromPathname(pathname)]}
          </BreadcrumbPage>
        </BreadcrumbItem>
      </BreadcrumbList>
    </Breadcrumb>
  )
}

function TournamentBreadcrumb({
  publicCode,
  segment,
}: {
  publicCode: string
  segment?: string
}) {
  const managed = useQuery(api.tournaments.lifecycle.getManagedTournament, {
    publicCode,
  })
  return (
    <ManagedBreadcrumb
      listTo="/admin"
      listLabel="Tournaments"
      loading={managed === undefined}
      name={managed?.tournament.name}
      base={`/admin/tournaments/${publicCode}`}
      pageLabel={segment ? tournamentPageLabels[segment] : undefined}
    />
  )
}

function ConventionBreadcrumb({
  publicCode,
  segment,
}: {
  publicCode: string
  segment?: string
}) {
  const managed = useQuery(api.conventions.lifecycle.getManagedConvention, {
    publicCode,
  })
  return (
    <ManagedBreadcrumb
      listTo="/admin/conventions"
      listLabel="Conventions"
      loading={managed === undefined}
      name={managed?.convention.name}
      base={`/admin/conventions/${publicCode}`}
      pageLabel={segment ? conventionPageLabels[segment] : undefined}
    />
  )
}

function BroadcastBreadcrumb({
  broadcastId,
  segment,
}: {
  broadcastId: string
  segment?: string
}) {
  const broadcast = useQuery(api.broadcasts.setup.get, { broadcastId })
  return (
    <ManagedBreadcrumb
      listTo="/admin/broadcasts"
      listLabel="Broadcasts"
      loading={broadcast === undefined}
      name={broadcast?.name}
      base={`/admin/broadcasts/${broadcastId}`}
      pageLabel={segment ? broadcastPageLabels[segment] : undefined}
    />
  )
}

// The trail the managed breadcrumbs share: list link, then
// the name (skeleton while loading, "Not found", a link when a page
// label follows, or the current page), then the optional page label.
function ManagedBreadcrumb({
  listTo,
  listLabel,
  loading,
  name,
  base,
  pageLabel,
}: {
  listTo: string
  listLabel: string
  loading: boolean
  name: string | undefined
  base: string
  pageLabel?: string
}) {
  return (
    <Breadcrumb className="@container/trail min-w-0 flex-1">
      <BreadcrumbList className="flex-nowrap">
        <BreadcrumbItem className="hidden @xs/trail:inline-flex">
          <BreadcrumbLink asChild>
            <Link to={listTo}>{listLabel}</Link>
          </BreadcrumbLink>
        </BreadcrumbItem>
        <BreadcrumbSeparator className="hidden @xs/trail:block" />
        <BreadcrumbItem className="min-w-0">
          {loading ? (
            <Skeleton className="h-4 w-28 max-w-full" />
          ) : name === undefined ? (
            <BreadcrumbPage className="truncate">Not found</BreadcrumbPage>
          ) : pageLabel ? (
            <BreadcrumbLink asChild>
              <Link to={base} className="max-w-48 truncate">
                {name}
              </Link>
            </BreadcrumbLink>
          ) : (
            <BreadcrumbPage className="max-w-48 truncate">
              {name}
            </BreadcrumbPage>
          )}
        </BreadcrumbItem>
        {pageLabel && (
          <>
            <BreadcrumbSeparator />
            <BreadcrumbItem>
              <BreadcrumbPage>{pageLabel}</BreadcrumbPage>
            </BreadcrumbItem>
          </>
        )}
      </BreadcrumbList>
    </Breadcrumb>
  )
}
