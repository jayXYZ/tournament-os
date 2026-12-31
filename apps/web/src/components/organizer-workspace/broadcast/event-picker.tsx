import { useState } from 'react'
import { useMutation } from 'convex/react'
import { useEventPages } from '@paper-pairings/core'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { competitiveFormats } from '@paper-pairings/shared/tournament-creation-utils'
import type { ManagedBroadcast } from './managed-broadcast'
import { LoadMoreButton } from '@/components/shared/load-more-button'
import {
  TournamentLifecycleBadge,
  formatTournamentDateShort,
} from '@/components/tournaments'
import { eventPaging } from '@/components/tournaments/event-paging'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { useBusyAction } from '@/hooks/use-busy-action'

type Target = Pick<ManagedBroadcast, 'broadcastId' | 'organizationId'> & {
  current: ManagedBroadcast['tournament']
  /** Whether choosing an event discards something typed in. */
  typedIn: boolean
}

// Chooses the event a broadcast shows.
export function EventPicker(target: Target) {
  const { current, typedIn } = target
  const [open, setOpen] = useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant={current ? 'outline' : 'default'}>
          {current ? 'Change event' : 'Choose event'}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Choose an event</DialogTitle>
          <DialogDescription>
            {current
              ? `${current.name} disappears from the overlays at once. The links in OBS stay the same.`
              : typedIn
                ? 'The overlays show it at once. The matches, event details and clock typed in are discarded.'
                : 'The overlays show it at once.'}
          </DialogDescription>
        </DialogHeader>
        <Events {...target} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  )
}

// Mounted only while open.
function Events({
  broadcastId,
  current,
  onDone,
  organizationId,
  typedIn,
}: Target & { onDone: () => void }) {
  const follow = useMutation(api.broadcasts.setup.follow)
  const [search, setSearch] = useState('')
  const { busy, run } = useBusyAction()
  const q = search.trim() || undefined
  const list = api.tournaments.lifecycle.listForOrganization
  // A registration-only event has no matches to show.
  const args = { organizationId, q, formats: [...competitiveFormats] }
  // The event being played is the likely one, so it comes first.
  const pages = [
    useEventPages(list, { ...args, lifecycle: 'in_progress' }),
    useEventPages(list, { ...args, lifecycle: 'registration' }),
    useEventPages(list, { ...args, lifecycle: 'setup' }),
    useEventPages(list, { ...args, lifecycle: 'completed' }),
  ]
  const { loadMore, status } = eventPaging(pages)
  const events = pages
    .flatMap(({ results }) => results)
    .filter(({ _id }) => _id !== current?.tournamentId)
  return (
    <>
      <Input
        type="search"
        aria-label="Find an event"
        placeholder="Event name"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      {status === 'LoadingFirstPage' ? (
        <Skeleton className="h-40" />
      ) : (
        <div className="max-h-96 overflow-y-auto">
          <ul className="flex flex-col divide-y divide-border">
            {events.map((event) => (
              <li key={event._id}>
                <button
                  type="button"
                  disabled={busy}
                  className="flex min-h-12 w-full items-center justify-between gap-3 px-2 py-2 text-left text-sm hover:bg-gray-a3 focus-visible:focus-ring-inset"
                  onClick={() =>
                    void run(async () => {
                      await follow({
                        broadcastId,
                        tournamentId: event._id,
                        expectedTournamentId: current?.tournamentId ?? null,
                        discardManualEvent: typedIn,
                      })
                      onDone()
                    }, 'Could not show that event.')
                  }
                >
                  <span className="min-w-0">
                    <span className="block font-medium wrap-anywhere">
                      {event.name}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {formatTournamentDateShort(
                        event.startDate,
                        event.timeZone,
                      )}
                      {event.isTestEvent && ' · Test event'}
                    </span>
                  </span>
                  <TournamentLifecycleBadge
                    lifecycle={event.lifecycle}
                    draftStarted={event.draftStarted}
                  />
                </button>
              </li>
            ))}
          </ul>
          {events.length === 0 && status === 'Exhausted' && (
            <p className="text-sm text-muted-foreground">No events found.</p>
          )}
          <LoadMoreButton
            className="mt-2"
            status={status}
            onLoadMore={loadMore}
            label="Load more events"
            loadingLabel="Loading more events…"
          />
        </div>
      )}
    </>
  )
}
