import { Link } from '@tanstack/react-router'

import { useOrganization } from './organization-context'
import type { OrganizationRow } from './types'

// What review of the organization's name currently blocks, shown across the
// workspace. Nothing renders once a name is approved and no rename is open.
export function OrganizationReviewNotice() {
  const { selectedOrganization } = useOrganization()
  const message =
    selectedOrganization && reviewMessage(selectedOrganization.organization)
  if (!message) return null
  return (
    <p className="rounded-md border bg-muted/50 px-4 py-3 text-sm text-muted-foreground">
      {message}{' '}
      <Link to="/admin/organization" search={{}} className="underline">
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
      ? 'The new name is awaiting review. You can publish events after it is approved.'
      : `The organization name was not approved: ${reviewNote} Change it to request another review.`
  if (pendingName)
    return `The new name “${pendingName}” is awaiting review. Players see the current name until it is approved.`
  if (reviewNote) return `The new name was not approved: ${reviewNote}`
  return null
}
