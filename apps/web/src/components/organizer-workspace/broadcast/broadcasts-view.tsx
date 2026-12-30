import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useMutation, useQuery } from 'convex/react'
import { RadioTower } from 'lucide-react'
import { toast } from 'sonner'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { useOrganization } from '../organization-context'
import { CopyLinkButton, LinkField } from '../paid-event/share-link'
import { outputUrl } from '../tournament-manager/join-link'
import { LookSelect } from './looks/look-select'
import { LooksSection } from './looks/looks-section'
import { OutputStatus, useConnections } from './output-status'
import type { Looks } from './looks/files'
import type { ChosenLook } from './looks/look-select'
import type { FunctionReturnType } from 'convex/server'
import type { FormEvent } from 'react'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import { ConfirmActionDialog } from '@/components/shared/confirm-action-dialog'
import { SectionHeader } from '@/components/shared/section-header'
import { SectionStack } from '@/components/shared/section-stack'
import { WorkspacePageHeader } from '@/components/shared/workspace-page-header'
import { Button } from '@/components/ui/button'
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { useBusyAction } from '@/hooks/use-busy-action'

type Broadcast = FunctionReturnType<typeof api.broadcasts.setup.list>[number]
type Output = Broadcast['outputs'][number]

export function BroadcastsView() {
  const { organizations, selectedOrganization } = useOrganization()
  if (!selectedOrganization)
    return organizations === undefined ? (
      <Skeleton className="h-72" />
    ) : (
      <p>Select an organization in the sidebar to set up a broadcast.</p>
    )
  const organizationId = selectedOrganization.organization._id
  return <Broadcasts key={organizationId} organizationId={organizationId} />
}

function Broadcasts({
  organizationId,
}: {
  organizationId: Id<'organizations'>
}) {
  const broadcasts = useQuery(api.broadcasts.setup.list, { organizationId })
  const looks = useQuery(api.broadcasts.looks.list, { organizationId })
  return (
    <div className="flex flex-col gap-6">
      <WorkspacePageHeader title="Broadcasts" />
      {broadcasts === undefined ? (
        <Skeleton className="h-72" />
      ) : (
        <SectionStack>
          {broadcasts.length === 0 && (
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <RadioTower />
                </EmptyMedia>
                <EmptyTitle>No broadcasts yet</EmptyTitle>
                <EmptyDescription>
                  A broadcast gives OBS links for two feature tables, the round
                  clock, commentators, standings, the bracket, decks and a card.
                  The links stay the same from event to event.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          )}
          {broadcasts.map((broadcast) => (
            <BroadcastSection
              key={broadcast.broadcastId}
              broadcast={broadcast}
              looks={looks}
            />
          ))}
          <CreateBroadcast organizationId={organizationId} />
          {broadcasts.length > 0 && looks && (
            <LooksSection
              library={{ files: looks.files, organizationId }}
              looks={looks}
            />
          )}
          {broadcasts.length > 0 && <ObsSetup />}
        </SectionStack>
      )}
    </div>
  )
}

export function CreateBroadcast({
  organizationId,
  onCreated,
}: {
  organizationId: Id<'organizations'>
  onCreated?: (broadcastId: Id<'broadcasts'>) => Promise<unknown>
}) {
  const create = useMutation(api.broadcasts.setup.create)
  const [name, setName] = useState('')
  const { busy, run } = useBusyAction()

  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      const broadcastId = await create({ organizationId, name })
      setName('')
      await onCreated?.(broadcastId)
    }, 'Could not create the broadcast.')
  }

  return (
    <section className="flex flex-col gap-4">
      <SectionHeader
        title="New broadcast"
        description="Make one for each stream you run at the same time."
      />
      <form onSubmit={submit} className="flex max-w-md gap-2">
        <Input
          aria-label="Broadcast name"
          placeholder="Main stream"
          value={name}
          onChange={(event) => setName(event.target.value)}
          maxLength={60}
          required
        />
        <Button type="submit" disabled={busy}>
          Create broadcast
        </Button>
      </form>
    </section>
  )
}

function BroadcastSection({
  broadcast,
  looks,
}: {
  broadcast: Broadcast
  looks: Looks | undefined
}) {
  const { broadcastId, name, outputs, tournament } = broadcast
  const saveName = useMutation(api.broadcasts.setup.rename)
  const follow = useMutation(api.broadcasts.setup.follow)
  const remove = useMutation(api.broadcasts.setup.remove)
  const connections = useConnections(broadcastId)
  const [draftName, setDraftName] = useState<string | null>(null)
  const { busy, run } = useBusyAction()

  function rename(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      await saveName({ broadcastId, name: draftName ?? name })
      setDraftName(null)
    }, 'Could not rename the broadcast.')
  }

  return (
    <section className="flex flex-col gap-4">
      {draftName === null ? (
        <SectionHeader
          title={name}
          description={
            tournament ? (
              <>
                Showing{' '}
                <Link
                  to="/admin/tournaments/$tournamentId/broadcast"
                  params={{ tournamentId: tournament.publicCode }}
                  className="font-medium text-foreground underline underline-offset-4"
                >
                  {tournament.name}
                </Link>
              </>
            ) : (
              'Not showing an event. Open an event and choose its Broadcast tab.'
            )
          }
          actions={
            <div className="flex flex-wrap gap-2">
              {tournament && (
                <ConfirmActionDialog
                  key={tournament.tournamentId}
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
              <Button
                type="button"
                variant="outline"
                onClick={() => setDraftName(name)}
              >
                Rename
              </Button>
              <ConfirmActionDialog
                trigger={
                  <Button type="button" variant="destructive">
                    Delete
                  </Button>
                }
                title={`Delete ${name}?`}
                description="Every link below stops working, and OBS shows nothing where they were."
                actionLabel="Delete broadcast"
                destructive
                onConfirm={async () => {
                  await remove({ broadcastId })
                }}
                failureMessage="Could not delete the broadcast."
              />
            </div>
          }
        />
      ) : (
        <form onSubmit={rename} className="flex max-w-md gap-2">
          <Input
            aria-label="Broadcast name"
            autoFocus
            value={draftName}
            onChange={(event) => setDraftName(event.target.value)}
            maxLength={60}
            required
          />
          <Button type="submit" disabled={busy}>
            Save
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => setDraftName(null)}
          >
            Cancel
          </Button>
        </form>
      )}
      <LookForAll broadcast={broadcast} looks={looks} />
      <ul className="divide-y divide-border rounded-lg border border-border">
        {outputs.map((output) => (
          <OutputRow
            key={output.outputId}
            connections={connections}
            looks={looks}
            output={output}
          />
        ))}
      </ul>
    </section>
  )
}

// Every overlay on stream changes, so it asks first.
function LookForAll({
  broadcast: { broadcastId, name },
  looks,
}: {
  broadcast: Broadcast
  looks: Looks | undefined
}) {
  const setEveryLook = useMutation(api.broadcasts.looks.setEveryLook)
  const [chosen, setChosen] = useState<{
    look: Exclude<ChosenLook, { kind: 'template' }>
    name: string
  } | null>(null)
  return (
    <div>
      <LookSelect
        label="Look for every link"
        looks={looks}
        onChange={(look, lookName) => {
          if (look.kind !== 'template') setChosen({ look, name: lookName })
        }}
      />
      {chosen && (
        <ConfirmActionDialog
          open
          onOpenChange={(open) => !open && setChosen(null)}
          title={`Use ${chosen.name} for every link on ${name}?`}
          description="Overlays on stream change at once, and links that use a template stop using it."
          actionLabel="Change every link"
          onConfirm={async () => {
            await setEveryLook({ broadcastId, look: chosen.look })
          }}
          failureMessage="Could not change the look."
        />
      )}
    </div>
  )
}

function OutputRow({
  connections,
  looks,
  output,
}: {
  connections: ReturnType<typeof useConnections>
  looks: Looks | undefined
  output: Output
}) {
  const { code, kind, label, outputId } = output
  const setLook = useMutation(api.broadcasts.looks.setLook)
  const replaceCode = useMutation(api.broadcasts.setup.replaceCode)
  const { busy, run } = useBusyAction()
  const url = outputUrl(kind, code)
  return (
    <li className="flex flex-col gap-3 p-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="text-sm font-medium">{label}</h3>
        <span className="text-xs text-muted-foreground">
          {kind === 'timer'
            ? '640 × 240'
            : kind === 'card'
              ? '757 × 1052'
              : '1920 × 1080'}
        </span>
        <OutputStatus connections={connections} outputId={outputId} />
      </div>
      {/* The link is a password for live data, so replays never record it. */}
      <div data-sentry-block className="flex flex-wrap items-center gap-2">
        {url ? (
          <>
            <LinkField label={`${label} link`} value={url} />
            <CopyLinkButton url={url} copiedMessage={`${label} link copied`} />
            {kind === 'match' && (
              <Button asChild variant="outline">
                <a href={`${url}?guides=1`} target="_blank" rel="noreferrer">
                  Camera positions
                </a>
              </Button>
            )}
          </>
        ) : (
          <p className="text-sm text-destructive">
            Links are unavailable. Ask the site administrator to configure the
            broadcast address.
          </p>
        )}
        <LookSelect
          disabled={busy}
          label={`${label} look`}
          looks={looks}
          output={output}
          onChange={(look) =>
            void run(
              () => setLook({ outputId, look }),
              'Could not change the look.',
            )
          }
        />
        <ConfirmActionDialog
          // Closes if someone else replaces the link.
          key={code}
          trigger={
            <Button type="button" variant="ghost">
              Replace link
            </Button>
          }
          title={`Replace the ${label} link?`}
          description="The current link goes blank everywhere it is open. Do this if someone outside your team has it, then paste the new link into OBS."
          actionLabel="Replace link"
          destructive
          onConfirm={async () => {
            await replaceCode({ outputId, code })
            toast.success('Link replaced. Paste the new one into OBS.')
          }}
          failureMessage="Could not replace the link."
        />
      </div>
    </li>
  )
}

function ObsSetup() {
  return (
    <section className="flex flex-col gap-3">
      <SectionHeader title="Add a link to OBS" />
      <ol className="flex max-w-prose list-decimal flex-col gap-1 pl-5 text-sm">
        <li>Add a Browser source and paste the link as its URL.</li>
        <li>Set the width and height shown beside the link.</li>
        <li>
          Put match and commentary sources above your cameras, which show
          through them. Standings, brackets and decks fill the whole picture. A
          card can go anywhere, at any size.
        </li>
        <li>
          Leave “Shutdown source when not visible” and “Refresh browser when
          scene becomes active” off. With either on, the overlay goes blank for
          a second or more each time you switch to its scene.
        </li>
      </ol>
      <p className="max-w-prose text-sm text-muted-foreground">
        Anyone with a link can see what it shows, including pairings you have
        not published. Share links only with your stream team.
      </p>
    </section>
  )
}
