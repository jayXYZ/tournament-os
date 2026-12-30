import { useLocation } from '@tanstack/react-router'
import { useQuery } from 'convex/react'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import { canRunBroadcast } from '@paper-pairings/shared/organizer-utils'

import { useOrganization } from '../organization-context'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'

// Visiting staff can open an event's workspace but not its broadcast, so the
// event alone does not answer this. The server checks again.
export function useBroadcastAccess(
  organizationId: Id<'organizations'> | undefined,
) {
  const { organizations } = useOrganization()
  const row = organizations?.find(
    ({ organization }) => organization._id === organizationId,
  )
  return !!row && canRunBroadcast(row.membership.role)
}

// Most organizations never stream, and the tab costs a second row on a small
// laptop. So it waits until there is a broadcast to run.
export function useBroadcastTab(
  organizationId: Id<'organizations'> | undefined,
) {
  const allowed = useBroadcastAccess(organizationId)
  const onDesk = useLocation({
    select: (location) => /\/broadcast\/?$/.test(location.pathname),
  })
  const broadcasts = useQuery(
    api.broadcasts.setup.list,
    allowed && organizationId ? { organizationId } : 'skip',
  )
  return allowed && (onDesk || !!broadcasts?.length)
}
