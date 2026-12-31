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
