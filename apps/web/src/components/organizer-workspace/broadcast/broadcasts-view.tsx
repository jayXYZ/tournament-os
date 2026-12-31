import { useState } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { useMutation, useQuery } from 'convex/react'
import { ChevronRight, RadioTower } from 'lucide-react'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import { MAX_BROADCASTS_PER_ORGANIZATION } from '@paper-pairings/shared/organizer-utils'
import { useOrganization } from '../organization-context'
import { LooksSection } from './looks/looks-section'
import type { Looks } from './looks/files'
import type { FormEvent } from 'react'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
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
          {broadcasts.length === 0 ? (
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
          ) : (
            <section>
              <ul className="divide-y divide-border rounded-lg border border-border">
                {broadcasts.map(({ broadcastId, name, tournament }) => (
                  <li key={broadcastId}>
                    <Link
                      to="/admin/broadcasts/$broadcastId"
                      params={{ broadcastId }}
                      className="flex items-center justify-between gap-3 p-4 hover:bg-gray-a2 focus-visible:focus-ring-inset"
                    >
                      <span className="min-w-0">
                        <span className="block font-medium wrap-anywhere">
                          {name}
                        </span>
                        <span className="block text-sm text-muted-foreground wrap-anywhere">
                          {tournament
                            ? `Showing ${tournament.name}`
                            : 'Not showing an event'}
                        </span>
                      </span>
                      <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {broadcasts.length < MAX_BROADCASTS_PER_ORGANIZATION ? (
            <CreateBroadcast organizationId={organizationId} />
          ) : (
            <p className="text-sm text-muted-foreground">
              An organization can have {MAX_BROADCASTS_PER_ORGANIZATION}{' '}
              broadcasts. Delete one to make another.
            </p>
          )}
          {looks && (broadcasts.length > 0 || hasLooks(looks)) && (
            <LooksSection
              library={{ files: looks.files, organizationId }}
              looks={looks}
            />
          )}
        </SectionStack>
      )}
    </div>
  )
}

// Kept when the last broadcast is deleted, for the next one.
const hasLooks = ({ files, templates, themes }: Looks) =>
  files.length + templates.length + themes.length > 0

function CreateBroadcast({
  organizationId,
}: {
  organizationId: Id<'organizations'>
}) {
  const navigate = useNavigate()
  const create = useMutation(api.broadcasts.setup.create)
  const [name, setName] = useState('')
  const { busy, run } = useBusyAction()

  function submit(event: FormEvent) {
    event.preventDefault()
    void run(async () => {
      const broadcastId = await create({ organizationId, name })
      await navigate({
        to: '/admin/broadcasts/$broadcastId',
        params: { broadcastId },
      })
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
