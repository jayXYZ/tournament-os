import { useQuery, useQuery_experimental } from 'convex/react'
import { api } from '@paper-pairings/backend/convex/_generated/api'

// The event's rounds and next step. Every manager surface reads them through
// this, so they share the one subscription the route opens
// (usePreloadPairingsBoard). Pass null to read nothing. The code can come from
// the URL as typed or from the event, and both have to be the same query.
const boardArgs = (publicCode: string | null) =>
  publicCode === null ? 'skip' : { publicCode: publicCode.trim().toUpperCase() }

export function usePairingsBoard(publicCode: string | null) {
  return useQuery(
    api.tournaments.rounds.getPairingsBoard,
    boardArgs(publicCode),
  )
}

// Asks for the board as soon as the URL is known, beside the event instead of
// after it. A refusal is left for the event's own query to report, which says
// the tournament wasn't found instead of failing the page.
export function usePreloadPairingsBoard(publicCode: string | null) {
  useQuery_experimental({
    query: api.tournaments.rounds.getPairingsBoard,
    args: boardArgs(publicCode),
  })
}
