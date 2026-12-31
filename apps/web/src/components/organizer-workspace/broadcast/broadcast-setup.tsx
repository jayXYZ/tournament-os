import { useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { useMutation, useQuery } from 'convex/react'
import { toast } from 'sonner'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { CopyLinkButton, LinkField } from '../paid-event/share-link'
import { outputUrl } from '../tournament-manager/join-link'
import { LookSelect } from './looks/look-select'
import { showingEvent } from './desk'
import { useManagedBroadcast } from './managed-broadcast'
import { OutputStatus, useConnections } from './output-status'
import { useOffline } from './use-offline'
import type { ManagedBroadcast } from './managed-broadcast'
import type { Looks } from './looks/files'
import type { ChosenLook } from './looks/look-select'
import type { FormEvent } from 'react'
import { ConfirmActionDialog } from '@/components/shared/confirm-action-dialog'
import { SectionHeader } from '@/components/shared/section-header'
import { SectionStack } from '@/components/shared/section-stack'
import { WorkspacePageHeader } from '@/components/shared/workspace-page-header'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useBusyAction } from '@/hooks/use-busy-action'

// What a producer sets before a show. Kept apart from the desk, so nobody
// replaces a link while reaching for a life total.
export function BroadcastSetup() {
  const broadcast = useManagedBroadcast()
  const { broadcastId, organizationId, outputs } = broadcast
  const looks = useQuery(api.broadcasts.looks.list, { organizationId })
  const connections = useConnections(broadcastId)
  return (
    <div className="flex flex-col gap-6">
      <SetupHeader broadcast={broadcast} />
      <SectionStack>
        <section className="flex flex-col gap-4">
          <SectionHeader
            title="OBS links"
            description="They stay the same from event to event."
          />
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
        <ObsSetup />
      </SectionStack>
    </div>
  )
}

function SetupHeader({
  broadcast: { broadcastId, manualEvent, name, tournament },
}: {
  broadcast: ManagedBroadcast
}) {
  const offline = useOffline()
  const navigate = useNavigate()
  const saveName = useMutation(api.broadcasts.setup.rename)
  const remove = useMutation(api.broadcasts.setup.remove)
  const [draftName, setDraftName] = useState<string | null>(null)
  const { busy, run } = useBusyAction()

  function rename(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      await saveName({ broadcastId, name: draftName ?? name })
      setDraftName(null)
    }, 'Could not rename the broadcast.')
  }

  if (draftName !== null)
    return (
      <form onSubmit={rename} className="flex max-w-md gap-2">
        <h1 className="sr-only">{name}</h1>
        <Input
          aria-label="Broadcast name"
          autoFocus
          disabled={busy}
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
          disabled={busy}
          onClick={() => setDraftName(null)}
        >
          Cancel
        </Button>
      </form>
    )
  return (
    <WorkspacePageHeader
      title={name}
      actions={
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => setDraftName(name)}
          >
            Rename
          </Button>
          <ConfirmActionDialog
            // Closes if someone puts the broadcast on another event or types one
            // in, or offline.
            key={`${tournament?.tournamentId}-${!!manualEvent}-${offline}`}
            trigger={
              <Button type="button" variant="destructive" disabled={offline}>
                Delete
              </Button>
            }
            title={`Delete ${name}?`}
            description={`${tournament || manualEvent ? `${showingEvent({ manualEvent, tournament })}. ` : ''}Every link below stops working, and OBS shows nothing where they were.`}
            actionLabel="Delete broadcast"
            destructive
            onConfirm={async () => {
              await remove({
                broadcastId,
                expectedTournamentId: tournament?.tournamentId ?? null,
                discardManualEvent: !!manualEvent,
              })
              await navigate({ to: '/admin/broadcasts' })
            }}
            failureMessage="Could not delete the broadcast."
          />
        </div>
      }
    />
  )
}

// Every overlay on stream changes, so it asks first.
function LookForAll({
  broadcast: { broadcastId, name },
  looks,
}: {
  broadcast: ManagedBroadcast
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
  output: ManagedBroadcast['outputs'][number]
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
