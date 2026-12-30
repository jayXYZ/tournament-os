import { useLocation, useSearch } from '@tanstack/react-router'
import { useQuery } from 'convex/react'
import { useRoundTimer } from '@paper-pairings/core'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { activeRoundTimer } from './round-timer-chip'
import type { ReactNode } from 'react'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { WorkspaceSubnavItem } from '@/components/shared/workspace-subnav'
import { WorkspaceSubnav } from '@/components/shared/workspace-subnav'
import {
  isTournamentEnded,
  parseRoundSelectionSearch,
} from '@/components/tournaments'
import { cn } from '@/lib/utils'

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
  actions,
  broadcast,
  registrationOnly,
  publicCode,
  tournamentId,
}: {
  actions: ReactNode
  /** Whether to show the Broadcast tab. */
  broadcast: boolean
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
          ...(broadcast
            ? [{ label: 'Broadcast', href: `${base}/broadcast` }]
            : []),
        ]),
    { label: 'Activity', href: `${base}/log` },
    { label: 'Settings', href: `${base}/settings` },
  ]

  return (
    <WorkspaceSubnav
      aria-label="Tournament sections"
      items={items}
      actions={actions}
      rail={
        registrationOnly ? null : <RoundTimerRail tournamentId={tournamentId} />
      }
    />
  )
}

// Keep clock ticks local to the line. Use the same live round as the timer
// chip even when the organizer is looking at an earlier round's pairings.
function RoundTimerRail({ tournamentId }: { tournamentId: Id<'tournaments'> }) {
  const board = useQuery(api.tournaments.rounds.getPairingsBoard, {
    tournamentId,
  })
  const timer =
    board && !isTournamentEnded(board.tournament.lifecycle)
      ? activeRoundTimer(board)
      : null
  const { phase, remainingMs } = useRoundTimer(timer)
  if (!timer) return null

  // Time drains toward the right edge, then overtime grows from that edge.
  const fraction = Math.min(1, Math.abs(remainingMs) / timer.durationMs)
  return (
    <div
      data-slot="round-timer-rail"
      className={cn(
        'h-full origin-right ease-linear motion-safe:transition-[transform,background-color] motion-safe:duration-500',
        remainingMs < 0
          ? 'bg-destructive'
          : phase === 'paused'
            ? 'bg-muted-foreground'
            : remainingMs <= 5 * 60_000
              ? 'bg-round-pairings'
              : 'bg-round-live',
      )}
      style={{ transform: `scaleX(${fraction})` }}
    />
  )
}
