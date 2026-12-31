import { Link } from '@tanstack/react-router'
import { useConvexConnectionState, useMutation, useQuery } from 'convex/react'
import { Trophy } from 'lucide-react'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { CardControls } from './card-controls'
import { Commentators } from './commentators'
import { EventPicker } from './event-picker'
import { FeatureTable, Notice } from './feature-table'
import { useManagedBroadcast } from './managed-broadcast'
import { OutputStatus, useConnections } from './output-status'
import { ScreenControls } from './screen-controls'
import type { ManagedBroadcast } from './managed-broadcast'
import { ConfirmActionDialog } from '@/components/shared/confirm-action-dialog'
import { WorkspacePageHeader } from '@/components/shared/workspace-page-header'
import { Button } from '@/components/ui/button'
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import { useClientClock } from '@/hooks/use-client-clock'

// Longer than any action the desk calls may take. The card printings lookup
// gives up after three seconds (PRINTINGS_TIMEOUT_MS in model/scryfall.ts).
const UNANSWERED_MS = 5000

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
        {tournamentId ? (
          <EventControls
            // Nothing half done for one event carries over to the next.
            key={tournamentId}
            broadcastId={broadcastId}
            offline={offline}
            tournamentId={tournamentId}
          />
        ) : (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Trophy />
              </EmptyMedia>
              <EmptyTitle>No event chosen</EmptyTitle>
              <EmptyDescription>
                Matches, the clock, standings, the bracket and decks come from
                an event. The card and commentators work without one.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
        <div className="grid gap-4 xl:grid-cols-2">
          {cards?.map((output) => (
            <CardControls
              key={output.outputId}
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
  broadcast: { broadcastId, name, organizationId, outputs, tournament },
  offline,
}: {
  broadcast: ManagedBroadcast
  offline: boolean
}) {
  const follow = useMutation(api.broadcasts.setup.follow)
  const connections = useConnections(broadcastId)
  // Dialogs close if another producer moves the broadcast, or offline, when
  // they sit outside the disabled fieldset.
  const key = `${tournament?.tournamentId}-${offline}`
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
  tournamentId: NonNullable<ManagedBroadcast['tournament']>['tournamentId']
}) {
  const desk = useQuery(api.broadcasts.desk.get, { broadcastId })
  const trackers = useQuery(api.broadcasts.desk.trackers, { broadcastId })
  const screens = useQuery(api.broadcasts.desk.listScreens, { broadcastId })
  const decks = useQuery(api.broadcasts.cards.decks, { broadcastId })
  if (!desk) return <Skeleton className="h-72" />
  return (
    <>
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
      <div className="grid gap-4 xl:grid-cols-2">
        {screens?.map((screen) => (
          <ScreenControls
            key={screen.outputId}
            screen={screen}
            tournamentId={tournamentId}
          />
        ))}
      </div>
    </>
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
