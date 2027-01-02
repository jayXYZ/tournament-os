import { useLocation, useSearch } from '@tanstack/react-router'
import { useQuery } from 'convex/react'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { activeRoundTimer } from './round-timer-chip'
import type { ReactNode } from 'react'
import type {
  Doc,
  Id,
} from '@paper-pairings/backend/convex/_generated/dataModel'
import type { WorkspaceSubnavItem } from '@/components/shared/workspace-subnav'
import { WorkspaceSubnav } from '@/components/shared/workspace-subnav'
import {
  isTournamentEnded,
  parseRoundSelectionSearch,
} from '@/components/tournaments'
import { useRoundTimer } from '@/hooks/use-client-clock'
import { cn } from '@/lib/utils'
import { usePairingsBoard } from '@/components/organizer-workspace/tournament-manager/use-pairings-board'

// The Registrations tab's notification: applications awaiting a decision.
// They can only be decided before the event starts. Don't also skip this when
// approval is off: turning it off leaves the applications already filed
// waiting.
function usePendingReviewNotification(
  tournamentId: Id<'tournaments'>,
  lifecycle: Doc<'tournaments'>['lifecycle'],
): WorkspaceSubnavItem['notification'] {
  const pending = useQuery(
    api.tournaments.registrations.getPendingReviewCount,
    lifecycle === 'upcoming' ? { tournamentId } : 'skip',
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
  rosterOnly,
  publicCode,
  tournamentId,
  lifecycle,
}: {
  actions: ReactNode
  // Nothing is played here: no pairings, clock or standings.
  rosterOnly: boolean
  publicCode: string
  tournamentId: Id<'tournaments'>
  lifecycle: Doc<'tournaments'>['lifecycle']
}) {
  const pathname = useLocation().pathname
  const search = parseRoundSelectionSearch(useSearch({ strict: false }))
  const pendingReview = usePendingReviewNotification(tournamentId, lifecycle)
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
    {
      label: 'Registrations',
      href: `${base}/registrations`,
      notification: pendingReview,
    },
    ...(rosterOnly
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
        ]),
    { label: 'Activity', href: `${base}/log` },
    { label: 'Settings', href: `${base}/settings` },
  ]

  return (
    <WorkspaceSubnav
      aria-label="Tournament sections"
      items={items}
      actions={actions}
      rail={rosterOnly ? null : <RoundTimerRail publicCode={publicCode} />}
    />
  )
}

// Keep clock ticks local to the line. Use the same live round as the timer
// chip even when the organizer is looking at an earlier round's pairings.
function RoundTimerRail({ publicCode }: { publicCode: string }) {
  const board = usePairingsBoard(publicCode)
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
        'h-full origin-right ease-linear motion-safe:transition-[transform,background-color] motion-safe:duration-1000',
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
