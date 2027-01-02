import { createIsomorphicFn } from '@tanstack/react-start'
import { ConvexHttpClient } from 'convex/browser'
import { CLIENT_CLOCK_RESOLUTION_MS, roundedClock } from '@paper-pairings/core'
import { api } from '@paper-pairings/backend/convex/_generated/api'

// Public data for the server-rendered HTML, so a page arrives with its content
// instead of a skeleton that waits for the app to load and its socket to open.
// The browser's own queries take over as soon as they answer. These reads are
// anonymous: they can only return what a signed-out visitor may see, and a
// page must not take "nothing found" as the viewer's answer.
//
// Only the first load runs them. In the browser both return undefined.

// A slow or failed read must not hold the page back. It loads without.
const TIMEOUT_MS = 1000
const PAGE = { numItems: 25, cursor: null }

async function read<T>(ask: (client: ConvexHttpClient) => Promise<T>) {
  const signal = AbortSignal.timeout(TIMEOUT_MS)
  try {
    return await ask(
      new ConvexHttpClient(import.meta.env.VITE_CONVEX_URL, {
        logger: false,
        fetch: (input, init) => fetch(input, { ...init, signal }),
      }),
    )
  } catch {
    return undefined
  }
}

export async function readEvent(publicCode: string, inviteCode?: string) {
  const now = roundedClock(Date.now(), CLIENT_CLOCK_RESOLUTION_MS, 'down')
  const event = await read((client) =>
    client.query(api.tournaments.lifecycle.getPublicTournament, {
      publicCode,
      inviteCode,
    }),
  )
  // Null can mean private, which the viewer's own query has to decide.
  return event ? { now, event } : undefined
}
export type PrefetchedEvent = NonNullable<Awaited<ReturnType<typeof readEvent>>>

// The first page of each unfiltered list. The server doesn't know when the
// viewer's day began, so this starts from now. Everything in it belongs in
// their list too, and events that were due to start earlier today follow with
// the live answer.
export async function readSchedule() {
  const now = roundedClock(Date.now(), CLIENT_CLOCK_RESOLUTION_MS, 'down')
  const args = { today: now, paginationOpts: PAGE }
  const pages = await read((client) =>
    Promise.all([
      client.query(api.tournaments.lifecycle.listPublic, {
        ...args,
        formats: [],
      }),
      client.query(api.tournaments.lifecycle.listPublicOnDemand, {
        ...args,
        formats: [],
      }),
      client.query(api.conventions.lifecycle.listPublic, args),
    ]),
  )
  // An empty list isn't shown as one until the live answer confirms it.
  if (!pages?.some(({ page }) => page.length > 0)) return undefined
  const [tournaments, onDemand, conventions] = pages
  return { now, tournaments, onDemand, conventions }
}
export type PrefetchedSchedule = NonNullable<
  Awaited<ReturnType<typeof readSchedule>>
>

export const prefetchEvent = createIsomorphicFn()
  .server(readEvent)
  .client((_publicCode: string, _inviteCode?: string) => undefined)

export const prefetchSchedule = createIsomorphicFn()
  .server(readSchedule)
  .client(() => undefined)
