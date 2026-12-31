import { useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { useMutation, useQuery } from 'convex/react'
import { RadioTower } from 'lucide-react'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { useBroadcastAccess } from '../broadcast/use-broadcast-access'
import { useOrganization } from '../organization-context'
import { useManagedTournament } from './tournament-manager-context'
import type { FunctionReturnType } from 'convex/server'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { useBusyAction } from '@/hooks/use-busy-action'

type Broadcasts = FunctionReturnType<typeof api.broadcasts.setup.list>

// The way from an event to the broadcast showing it, or to put it on one. Most
// organizations never stream, so this waits until there is a broadcast.
export function TournamentBroadcast() {
  const { tournament, tournamentId } = useManagedTournament()
  const { format, lifecycle, organizationId } = tournament
  const allowed = useBroadcastAccess(organizationId)
  const { selectOrganization } = useOrganization()
  const broadcasts = useQuery(
    api.broadcasts.setup.list,
    allowed && format !== 'registration only' ? { organizationId } : 'skip',
  )
  if (!broadcasts?.length) return null
  const showing = broadcasts.filter(
    (row) => row.tournament?.tournamentId === tournamentId,
  )
  if (showing.length > 0)
    return showing.map(({ broadcastId, name }) => (
      <Button key={broadcastId} asChild variant="outline">
        <Link
          to="/admin/broadcasts/$broadcastId"
          params={{ broadcastId }}
          // The event may belong to another organization than the sidebar's.
          onClick={() => selectOrganization(organizationId)}
        >
          <RadioTower data-icon="inline-start" />
          <span className="max-w-64 truncate">Broadcast: {name}</span>
        </Link>
      </Button>
    ))
  if (lifecycle === 'cancelled') return null
  return (
    <ChooseBroadcast
      // Closes if another producer moves one meanwhile.
      key={JSON.stringify(broadcasts.map((row) => row.tournament))}
      broadcasts={broadcasts}
    />
  )
}

function ChooseBroadcast({ broadcasts }: { broadcasts: Broadcasts }) {
  const { tournament, tournamentId } = useManagedTournament()
  const { selectOrganization } = useOrganization()
  const navigate = useNavigate()
  const follow = useMutation(api.broadcasts.setup.follow)
  const [open, setOpen] = useState(false)
  const { busy, run } = useBusyAction()
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline">
          <RadioTower data-icon="inline-start" />
          Broadcast
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Broadcast this event</DialogTitle>
          <DialogDescription>
            A broadcast shows one event at a time, so its current event
            disappears from the overlays at once. The links in OBS stay the
            same.
          </DialogDescription>
        </DialogHeader>
        <ul className="flex flex-col divide-y divide-border">
          {broadcasts.map(({ broadcastId, name, tournament: current }) => (
            <li
              key={broadcastId}
              className="flex items-center justify-between gap-3 py-3"
            >
              <div className="min-w-0 text-sm">
                <p className="font-medium wrap-anywhere">{name}</p>
                <p className="text-muted-foreground wrap-anywhere">
                  {current ? `Showing ${current.name}` : 'Not showing an event'}
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                aria-label={`Use ${name} for this event`}
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await follow({
                      broadcastId,
                      tournamentId,
                      expectedTournamentId: current?.tournamentId ?? null,
                    })
                    selectOrganization(tournament.organizationId)
                    await navigate({
                      to: '/admin/broadcasts/$broadcastId',
                      params: { broadcastId },
                    })
                  }, 'Could not use this broadcast.')
                }
              >
                Use for this event
              </Button>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  )
}
