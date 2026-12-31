import { Link } from '@tanstack/react-router'
import { useMutation, useQuery } from 'convex/react'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { CardControls } from './card-controls'
import { Commentators } from './commentators'
import { EventPicker } from './event-picker'
import { FeatureTable, Notice } from './feature-table'
import { useManagedBroadcast } from './managed-broadcast'
import { ManualEvent } from './manual-event'
import { OutputStatus, useConnections } from './output-status'
import { ScreenControls } from './screen-controls'
import { useOffline } from './use-offline'
import type { ManagedBroadcast } from './managed-broadcast'
import { ConfirmActionDialog } from '@/components/shared/confirm-action-dialog'
import { WorkspacePageHeader } from '@/components/shared/workspace-page-header'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'

// Runs one broadcast. Built for a tablet beside the feature table as much as
// for a desk.
export function BroadcastDesk() {
  const broadcast = useManagedBroadcast()
  const { broadcastId, commentators, tournament } = broadcast
  const offline = useOffline()
  const cards = useQuery(api.broadcasts.cards.list, { broadcastId })
  const tournamentId = tournament?.tournamentId ?? null
  return (
    <div className="flex flex-col gap-6">
      {offline && (
        <Notice alert>
          This device is not connected, so the overlays do not follow it. The
          controls come back with the connection.
        </Notice>
      )}
      <fieldset disabled={offline} className="flex min-w-0 flex-col gap-6">
        <DeskHeader broadcast={broadcast} offline={offline} />
        <EventControls
          // Nothing half done for one event carries over to the next.
          key={tournamentId}
          broadcastId={broadcastId}
          offline={offline}
          tournamentId={tournamentId}
        />
        <div className="grid gap-4 xl:grid-cols-2">
          {cards?.map((output) => (
            <CardControls
              // A card looked up for one event does not go up at the next.
              key={`${output.outputId}-${tournamentId}`}
              broadcastId={broadcastId}
              offline={offline}
              output={output}
              tournamentId={tournamentId}
            />
          ))}
        </div>
        <Commentators
          // Names typed for one event are not saved to the next.
          key={JSON.stringify([tournamentId, commentators])}
          broadcastId={broadcastId}
          saved={commentators}
          tournamentId={tournamentId}
        />
      </fieldset>
    </div>
  )
}

function DeskHeader({
  broadcast: {
    broadcastId,
    manualEvent,
    name,
    organizationId,
    outputs,
    tournament,
  },
  offline,
}: {
  broadcast: ManagedBroadcast
  offline: boolean
}) {
  const follow = useMutation(api.broadcasts.setup.follow)
  const connections = useConnections(broadcastId)
  // Dialogs close if another producer moves the broadcast or types something
  // in, or offline, when they sit outside the disabled fieldset.
  const key = `${tournament?.tournamentId}-${!!manualEvent}-${offline}`
  return (
    <header className="flex flex-col gap-3">
      <WorkspacePageHeader
        title={name}
        actions={
          <div className="flex flex-wrap gap-2">
            <EventPicker
              key={`pick-${key}`}
              broadcastId={broadcastId}
              current={tournament}
              organizationId={organizationId}
              typedIn={!!manualEvent}
            />
            {tournament && (
              <ConfirmActionDialog
                key={`stop-${key}`}
                trigger={
                  <Button type="button" variant="outline">
                    Stop showing event
                  </Button>
                }
                title={`Stop showing ${tournament.name}?`}
                description="Its matches, clock, standings, bracket, decks and card disappear from the stream. The links stay the same."
                actionLabel="Stop showing event"
                onConfirm={async () => {
                  await follow({
                    broadcastId,
                    tournamentId: null,
                    expectedTournamentId: tournament.tournamentId,
                  })
                }}
                failureMessage="Could not remove the event."
              />
            )}
          </div>
        }
      />
      {tournament && (
        <p className="text-sm text-muted-foreground">
          Showing{' '}
          <Link
            to="/admin/tournaments/$tournamentId"
            params={{ tournamentId: tournament.publicCode }}
            className="font-medium text-foreground underline underline-offset-4"
          >
            {tournament.name}
          </Link>
        </p>
      )}
      <ul
        aria-label="OBS sources"
        className="flex flex-wrap gap-x-5 gap-y-1 text-sm/5 text-muted-foreground"
      >
        {outputs.map(({ label, outputId }) => (
          <li key={outputId} className="inline-flex items-center gap-2">
            {label}
            <OutputStatus connections={connections} outputId={outputId} />
          </li>
        ))}
      </ul>
    </header>
  )
}

function EventControls({
  broadcastId,
  offline,
  tournamentId,
}: {
  broadcastId: ManagedBroadcast['broadcastId']
  offline: boolean
  tournamentId:
    | NonNullable<ManagedBroadcast['tournament']>['tournamentId']
    | null
}) {
  const desk = useQuery(api.broadcasts.desk.get, { broadcastId })
  const trackers = useQuery(api.broadcasts.desk.trackers, { broadcastId })
  // Both come from an event's own records.
  const records = tournamentId ? { broadcastId } : 'skip'
  const screens = useQuery(api.broadcasts.desk.listScreens, records)
  const decks = useQuery(api.broadcasts.cards.decks, records)
  if (!desk) return <Skeleton className="h-72" />
  return (
    <>
      {desk.manualEvent && (
        <ManualEvent
          broadcastId={broadcastId}
          event={desk.manualEvent}
          offline={offline}
        />
      )}
      <div className="grid gap-4 xl:grid-cols-2">
        {desk.tables.map((table) => (
          <FeatureTable
            key={table.featureTableId}
            decklistRequired={desk.decklistRequired}
            decks={decks?.filter(
              (row) => row.featureTableId === table.featureTableId,
            )}
            offline={offline}
            table={table}
            tournamentId={tournamentId}
            trackerSeenAt={
              trackers?.find(
                (row) => row.featureTableId === table.featureTableId,
              )?.seenAt
            }
          />
        ))}
      </div>
      {tournamentId && (
        <div className="grid gap-4 xl:grid-cols-2">
          {screens?.map((screen) => (
            <ScreenControls
              key={screen.outputId}
              screen={screen}
              tournamentId={tournamentId}
            />
          ))}
        </div>
      )}
    </>
  )
}
