import { Link } from '@tanstack/react-router'

import { useOrganization } from './organization-context'
import type { OrganizationRow } from './types'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'

// What review of the organization's name currently blocks, shown across the
// workspace. Nothing renders once a name is approved and no rename is open.
export function OrganizationReviewNotice({
  organizationId,
}: {
  // Defaults to the selected organization.
  organizationId?: Id<'organizations'> | null
}) {
  const { organizations, selectedOrganizationId, selectOrganization } =
    useOrganization()
  const id =
    organizationId === undefined ? selectedOrganizationId : organizationId
  const organization = organizations?.find(
    (row) => row.organization._id === id,
  )?.organization
  const message = organization && reviewMessage(organization)
  if (!message) return null
  return (
    <p className="rounded-md border bg-muted/50 px-4 py-3 text-sm text-muted-foreground">
      {message}{' '}
      <Link
        to="/admin/organization"
        search={{}}
        className="underline"
        onClick={() => selectOrganization(organization._id)}
      >
        Organization profile
      </Link>
    </p>
  )
}

function reviewMessage({
  reviewStatus,
  reviewRequestedAt,
  pendingName,
  reviewNote,
}: OrganizationRow['organization']) {
  const waiting = reviewRequestedAt !== undefined
  if (reviewStatus === 'unreviewed')
    return 'This organization is awaiting review. You can run private events now. Public and unlisted events, invitations and Stripe open after approval.'
  if (reviewStatus === 'rejected')
    return waiting
      ? 'The organization name is awaiting another review. You can publish events after it is approved.'
      : `To request another review of the organization name, change it or save it again. It was not approved: ${reviewNote}`
  if (pendingName)
    return `The new name “${pendingName}” is awaiting review. Players see the current name until it is approved.`
  if (reviewNote)
    return `Players still see the current name. Save it again to dismiss this. The new name was not approved: ${reviewNote}`
  return null
}
