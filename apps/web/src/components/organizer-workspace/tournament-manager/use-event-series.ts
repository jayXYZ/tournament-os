import { useQuery } from 'convex/react'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import type { FunctionReturnType } from 'convex/server'
import type { Doc } from '@paper-pairings/backend/convex/_generated/dataModel'

export type EventSeries = NonNullable<
  FunctionReturnType<typeof api.series.forTournament>
>

// The series an event is a session of (CONTEXT.md "Series"): undefined while
// it loads, null for an event without one.
export function useEventSeries(
  tournament: Pick<Doc<'tournaments'>, '_id' | 'seriesId'>,
) {
  const series = useQuery(
    api.series.forTournament,
    tournament.seriesId ? { tournamentId: tournament._id } : 'skip',
  )
  return tournament.seriesId ? series : null
}
