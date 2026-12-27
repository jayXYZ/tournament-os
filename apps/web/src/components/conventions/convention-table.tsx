import { formatVenue } from '@paper-pairings/shared'
import { Link } from '@tanstack/react-router'
import { CalendarDays, ChevronRight, Ticket } from 'lucide-react'

import { formatConventionDateRange } from './convention-display'
import type { TournamentTableConvention } from '@/components/tournaments'
import { TournamentLifecycleBadge } from '@/components/tournaments'
import { TableEmptyState } from '@/components/shared/table-empty-state'
import { TableLoadingSkeleton } from '@/components/shared/table-loading-skeleton'

export function ConventionTable({
  items,
}: {
  items: Array<TournamentTableConvention> | undefined
}) {
  if (items === undefined) return <TableLoadingSkeleton rows={3} />
  if (!items.length)
    return (
      <TableEmptyState
        icon={CalendarDays}
        title="No conventions yet"
        description="Create a convention to group tournaments and manage badges."
        className="rounded-lg border"
      />
    )
  return (
    <ul className="@container divide-y rounded-lg border bg-card">
      {items.map(({ key, convention, registeredCount }) => (
        <li key={key}>
          <Link
            to="/admin/conventions/$conventionId"
            params={{ conventionId: convention.publicCode }}
            className="flex items-center gap-3 p-4 text-sm hover:bg-muted/50 focus-visible:focus-ring"
          >
            <div className="flex min-w-0 flex-1 flex-col gap-2 @2xl:flex-row @2xl:items-center @2xl:justify-between">
              <div className="min-w-0 wrap-anywhere">
                <h2 className="font-semibold">{convention.name}</h2>
                <p className="mt-1 text-muted-foreground">
                  {formatConventionDateRange(
                    convention.startDate,
                    convention.endDate,
                    convention.timeZone,
                  )}
                </p>
                {convention.venue && (
                  <p className="text-muted-foreground">
                    {formatVenue(convention.venue)}
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
                <TournamentLifecycleBadge lifecycle={convention.lifecycle} />
                <span className="inline-flex items-center gap-1.5 text-muted-foreground tabular-nums">
                  <Ticket className="size-4" aria-hidden />
                  {registeredCount ?? 0} / {convention.playerCapacity} badges
                </span>
              </div>
            </div>
            <ChevronRight
              aria-hidden
              className="size-4 shrink-0 text-muted-foreground"
            />
          </Link>
        </li>
      ))}
    </ul>
  )
}
