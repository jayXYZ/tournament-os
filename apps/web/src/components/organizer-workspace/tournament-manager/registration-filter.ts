import type { RegistrationFilter } from '@paper-pairings/backend/convex/validators'

// The registrations route validates its URL with this file. Route options load
// with the entry bundle, so keep components and other view code out of here.

// The status chip's value: one server-side filter (RegistrationFilter), or
// none for the whole history. Filtering is server-side (both roster queries
// take it, as an index prefix), so it sees every row, not just the pages
// loaded so far. That is also why it is single-select: one prefix per walk.
// The chip offers every entry status, every participation status a confirmed
// row can show, and the review queue in place of "pending": "Pending review"
// is awaiting_review, the applications the organizer has yet to decide, so a
// pending entry that is only waiting on its payment never shows as review
// work. The malformed marker is diagnostic and has no chip. Pending review
// leads: a busy event's applications awaiting review are what an organizer
// comes here to find.
export const statusFilterLabel: Record<RegistrationFilter, string> = {
  awaiting_review: 'Pending review',
  awaiting_check_in: 'Awaiting check-in',
  waitlisted: 'Waitlisted',
  confirmed: 'Confirmed',
  active: 'Active',
  eliminated: 'Eliminated',
  dropped: 'Dropped',
  disqualified: 'Disqualified',
  cancelled: 'Cancelled',
  rejected: 'Rejected',
}

export function isRegistrationFilter(
  value: string | undefined,
): value is RegistrationFilter {
  return value !== undefined && Object.hasOwn(statusFilterLabel, value)
}
