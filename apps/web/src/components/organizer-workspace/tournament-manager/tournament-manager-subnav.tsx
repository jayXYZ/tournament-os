import { useLocation, useSearch } from '@tanstack/react-router'
import { useQuery } from 'convex/react'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { WorkspaceSubnavItem } from '@/components/shared/workspace-subnav'
import { WorkspaceSubnav } from '@/components/shared/workspace-subnav'
import { parseRoundSelectionSearch } from '@/components/tournaments'

// The Registrations tab's notification: applications awaiting a decision.
function usePendingReviewNotification(
  tournamentId: Id<'tournaments'>,
): WorkspaceSubnavItem['notification'] {
  const pending = useQuery(
    api.tournaments.registrations.getPendingReviewCount,
    { tournamentId },
  )
  if (pending === undefined || pending.count === 0) {
    return undefined
  }
  const count = pending.capped ? `${pending.count}+` : String(pending.count)
  return {
    count,
    label: `${count} registrations awaiting review`,
  }
}

export function TournamentManagerSubnav({
  registrationOnly,
  publicCode,
  tournamentId,
}: {
  registrationOnly: boolean
  publicCode: string
  tournamentId: Id<'tournaments'>
}) {
  const pathname = useLocation().pathname
  const search = parseRoundSelectionSearch(useSearch({ strict: false }))
  const pendingReview = usePendingReviewNotification(tournamentId)
  const base = `/admin/tournaments/${publicCode}`
  const pairingsPath = `${base}/pairings`
  const standingsPath = `${base}/standings`
  // Only an explicit round is portable between these views. Player meetings
  // belong to Pairings, while an empty search intentionally selects the latest
  // round available to the destination view.
  const selectedRoundSearch =
    (pathname !== pairingsPath && pathname !== standingsPath) ||
    search.round === undefined
      ? {}
      : {
          ...(search.phase === undefined ? {} : { phase: search.phase }),
          round: search.round,
        }
  const items: Array<WorkspaceSubnavItem> = [
    { label: 'Overview', href: base },
    {
      label: 'Registrations',
      href: `${base}/registrations`,
      notification: pendingReview,
    },
    ...(registrationOnly
      ? []
      : [
          {
            label: 'Pairings',
            href: pairingsPath,
            search: pathname === pairingsPath ? {} : selectedRoundSearch,
          },
          { label: 'Timer', href: `${base}/timer` },
          {
            label: 'Standings',
            href: standingsPath,
            search: pathname === standingsPath ? {} : selectedRoundSearch,
          },
          { label: 'Broadcast', href: `${base}/broadcast` },
        ]),
    { label: 'Activity', href: `${base}/log` },
    { label: 'Settings', href: `${base}/settings` },
  ]

  return <WorkspaceSubnav aria-label="Tournament sections" items={items} />
}
