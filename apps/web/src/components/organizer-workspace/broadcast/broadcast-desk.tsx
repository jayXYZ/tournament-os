import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useConvexConnectionState, useMutation, useQuery } from 'convex/react'
import { toast } from 'sonner'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { useOrganization } from '../organization-context'
import { useManagedTournament } from '../tournament-manager/tournament-manager-context'
import { CreateBroadcast } from './broadcasts-view'
import { FeatureTable, Notice } from './feature-table'
import { OutputStatus, useConnections } from './output-status'
import { useBroadcastAccess } from './use-broadcast-access'
import type { FunctionReturnType } from 'convex/server'
import type { FormEvent } from 'react'
import { ConfirmActionDialog } from '@/components/shared/confirm-action-dialog'
import { SectionHeader } from '@/components/shared/section-header'
import { SectionStack } from '@/components/shared/section-stack'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { useBusyAction } from '@/hooks/use-busy-action'
import { useClientClock } from '@/hooks/use-client-clock'

type Desk = FunctionReturnType<typeof api.broadcasts.desk.get>[number]
type Setup = FunctionReturnType<typeof api.broadcasts.setup.list>[number]

const UNANSWERED_MS = 5000

// Runs the broadcasts that show this event. Built for a tablet beside the
// feature table as much as for a desk.
export function BroadcastDesk() {
  const { tournament } = useManagedTournament()
  const { organizations } = useOrganization()
  const mayBroadcast = useBroadcastAccess(tournament.organizationId)
  if (organizations === undefined) return <Skeleton className="h-72" />
  if (!mayBroadcast)
    return (
      <p className="text-sm text-muted-foreground">
        Only members of the organization can run its broadcast.
      </p>
    )
  return <Desks />
}

function Desks() {
  const { tournament, tournamentId } = useManagedTournament()
  const { organizationId } = tournament
  const desks = useQuery(api.broadcasts.desk.get, { tournamentId })
  const setups = useQuery(api.broadcasts.setup.list, { organizationId })
  const follow = useMutation(api.broadcasts.setup.follow)
  const offline = useOffline()
  if (!desks || !setups) return <Skeleton className="h-72" />
  const others = setups.filter(
    (setup) => setup.tournament?.tournamentId !== tournamentId,
  )
  return (
    <div className="flex flex-col gap-6">
      {offline && (
        <Notice alert>
          This device is not connected, so the overlays do not follow it. The
          controls come back with the connection.
        </Notice>
      )}
      <fieldset disabled={offline} className="min-w-0">
        <SectionStack>
          {desks.map((desk) => (
            <BroadcastControls
              key={desk.broadcastId}
              desk={desk}
              offline={offline}
              setup={setups.find((row) => row.broadcastId === desk.broadcastId)}
            />
          ))}
          {others.map((setup) => (
            <section key={setup.broadcastId}>
              <SectionHeader
                title={setup.name}
                description={
                  setup.tournament
                    ? `Showing ${setup.tournament.name}`
                    : 'Not showing an event'
                }
                actions={
                  setup.tournament ? (
                    <ConfirmActionDialog
                      // Closes if another producer moves the broadcast.
                      key={`${setup.tournament.tournamentId}-${offline}`}
                      trigger={
                        <Button type="button" variant="outline">
                          Use for this event
                        </Button>
                      }
                      title={`Move ${setup.name} to this event?`}
                      description={`${setup.tournament.name} disappears from its overlays. The links in OBS stay the same.`}
                      actionLabel="Use for this event"
                      onConfirm={async () => {
                        await follow({
                          broadcastId: setup.broadcastId,
                          tournamentId,
                          expectedTournamentId:
                            setup.tournament?.tournamentId ?? null,
                        })
                      }}
                      failureMessage="Could not move the broadcast."
                    />
                  ) : (
                    <FollowButton
                      onFollow={() =>
                        follow({
                          broadcastId: setup.broadcastId,
                          tournamentId,
                          expectedTournamentId: null,
                        })
                      }
                    />
                  )
                }
              />
            </section>
          ))}
          {setups.length === 0 && (
            <CreateBroadcast
              organizationId={organizationId}
              onCreated={(broadcastId) =>
                follow({
                  broadcastId,
                  tournamentId,
                  expectedTournamentId: null,
                })
              }
            />
          )}
        </SectionStack>
      </fieldset>
    </div>
  )
}

function FollowButton({ onFollow }: { onFollow: () => Promise<unknown> }) {
  const { busy, run } = useBusyAction()
  return (
    <Button
      type="button"
      variant="outline"
      disabled={busy}
      onClick={() => void run(onFollow, 'Could not use this broadcast.')}
    >
      Use for this event
    </Button>
  )
}

// Convex keeps a press made offline and sends it on reconnect, on top of
// whatever someone else did meanwhile. A dead socket can take a minute to
// notice, so a press that has gone unanswered counts too.
function useOffline() {
  const { isWebSocketConnected, timeOfOldestInflightRequest: waitingSince } =
    useConvexConnectionState()
  const now = useClientClock({ resolutionMs: 1000, enabled: !!waitingSince })
  return (
    !isWebSocketConnected ||
    (!!waitingSince && now - waitingSince.getTime() > UNANSWERED_MS)
  )
}

function BroadcastControls({
  desk,
  offline,
  setup,
}: {
  desk: Desk
  offline: boolean
  setup?: Setup
}) {
  const { selectOrganization } = useOrganization()
  const { tournament } = useManagedTournament()
  const connections = useConnections(desk.broadcastId)
  const trackers = useQuery(api.broadcasts.desk.trackers, {
    broadcastId: desk.broadcastId,
  })
  return (
    <section className="flex flex-col gap-6">
      <SectionHeader
        title={desk.name}
        description={
          <span className="flex flex-wrap gap-x-5 gap-y-1">
            {setup?.outputs.map((output) => (
              <span
                key={output.outputId}
                className="inline-flex items-center gap-2"
              >
                {output.label}
                <OutputStatus
                  connections={connections}
                  outputId={output.outputId}
                />
              </span>
            ))}
          </span>
        }
        actions={
          <Button asChild variant="outline">
            <Link
              to="/admin/broadcasts"
              // The event may belong to another organization than the sidebar's.
              onClick={() => selectOrganization(tournament.organizationId)}
            >
              OBS links
            </Link>
          </Button>
        }
      />
      <div className="grid gap-4 xl:grid-cols-2">
        {desk.tables.map((table) => (
          <FeatureTable
            key={table.featureTableId}
            offline={offline}
            table={table}
            trackerSeenAt={
              trackers?.find(
                (row) => row.featureTableId === table.featureTableId,
              )?.seenAt
            }
          />
        ))}
      </div>
      <Commentators
        key={desk.commentators.join('\n')}
        broadcastId={desk.broadcastId}
        saved={desk.commentators}
      />
    </section>
  )
}

function Commentators({
  broadcastId,
  saved,
}: {
  broadcastId: Desk['broadcastId']
  saved: Desk['commentators']
}) {
  const { tournamentId } = useManagedTournament()
  const save = useMutation(api.broadcasts.desk.setCommentators)
  const [text, setText] = useState(saved.join(', '))
  const { busy, run } = useBusyAction()
  const id = `commentators-${broadcastId}`

  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      const names = text
        .split(',')
        .map((name) => name.trim())
        .filter(Boolean)
      await save({ broadcastId, tournamentId, commentators: names })
      setText(names.join(', '))
      toast.success('Commentators saved')
    }, 'Could not save the commentators.')
  }

  return (
    <form onSubmit={submit} className="max-w-xl">
      <Field>
        <FieldLabel htmlFor={id}>Commentators</FieldLabel>
        <div className="flex gap-2">
          <Input
            id={id}
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
          <Button
            type="submit"
            variant="outline"
            disabled={busy || text === saved.join(', ')}
          >
            Save
          </Button>
        </div>
        <FieldDescription>Separate names with commas.</FieldDescription>
      </Field>
    </form>
  )
}
