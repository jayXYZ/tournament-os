import { MALFORMED_REGISTRATION_STATUS } from '@paper-pairings/shared/registration-status'
import type { Doc } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { StatusTone } from '@/components/shared/status-dot'

export type RegistrationStatus =
  | Doc<'tournamentRegistrations'>['entryStatus']
  | NonNullable<Doc<'tournamentRegistrations'>['participationStatus']>
  | typeof MALFORMED_REGISTRATION_STATUS

// Status is a dot and a word (StatusDot): green for a seat in good standing,
// amber for a row waiting on the organizer, red for one the organizer or the
// rules removed, grey for the rest. Shared by the Registrations table and the
// player dialog so a status reads the same in both.
export const registrationStatusTone: Record<RegistrationStatus, StatusTone> = {
  active: 'live',
  pending: 'warning',
  waitlisted: 'warning',
  confirmed: 'live',
  cancelled: 'muted',
  rejected: 'danger',
  eliminated: 'muted',
  dropped: 'danger',
  disqualified: 'danger',
  // Malformed data only (see effectiveRegistrationStatus); flagged distinctly
  // rather than folded into "confirmed" so it can't misread as good standing.
  [MALFORMED_REGISTRATION_STATUS]: 'warning',
}
