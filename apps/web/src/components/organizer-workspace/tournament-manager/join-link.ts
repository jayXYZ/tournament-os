import { defaultStringifySearch } from '@tanstack/react-router'
import type { Doc } from '@paper-pairings/backend/convex/_generated/dataModel'
import { formatCents } from '@/lib/money'

// The /join URL an organizer shares or prints (CONTEXT.md "Join QR"). The
// code is the event's public code, or for a private event its invite code;
// the route passes it through and the server (resolveJoinCode) tells the
// two apart.
export function joinPath(code: string) {
  return `/join/${code}`
}

export const missingJoinOrigin =
  'Sharing and printing are unavailable. Ask the site administrator to configure the public join address.'

export function joinUrl(code: string) {
  return shareUrl(joinPath(code))
}

// A convention has no /join route: its invite link is the convention page
// itself, carrying the code that opens it (CONTEXT.md "Invite Link"). The
// router writes the param because the router reads it back: a code that looks
// like a number (1234567890, 12345678E1) must be quoted to stay a string.
export function conventionInviteUrl(publicCode: string, inviteCode: string) {
  return shareUrl(
    `/conventions/${publicCode}${defaultStringifySearch({ invite: inviteCode })}`,
  )
}

// The page OBS loads for one broadcast output, on the broadcast site.
export function outputUrl(
  kind: Doc<'broadcastOutputs'>['content']['kind'],
  code: string,
) {
  return shareUrl(
    `/o/${kind}/${code}`,
    // Undefined would select the web app's own origin below.
    import.meta.env.VITE_BROADCAST_ORIGIN ?? '',
    'http://localhost:3001',
  )
}

// A preview host can disappear while a poster is still on the wall.
function shareUrl(
  path: string,
  origin = import.meta.env.VITE_WEB_APP_ORIGIN,
  localOrigin?: string,
) {
  const configured = origin?.trim()
  if (
    !configured &&
    import.meta.env.DEV &&
    typeof window !== 'undefined' &&
    ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)
  ) {
    return (localOrigin ?? window.location.origin) + path
  }
  if (!configured || !/^https:\/\/[^/?#@\s\\]+\/?$/i.test(configured))
    return null
  try {
    return new URL(configured).origin + path
  } catch {
    return null
  }
}

// How an invite code reads when typed by hand: two groups of five. The
// server ignores the dash. A public code is short enough to print as is.
export function formatInviteCode(code: string) {
  return `${code.slice(0, 5)}-${code.slice(5)}`
}

// The line under a join QR code, telling a passer-by what scanning does.
export function joinQrCaption(
  tournament: Pick<
    Doc<'tournaments'>,
    'registrationRequiresApproval' | 'entryFeeCents' | 'inviteOnly'
  >,
) {
  if (tournament.inviteOnly)
    return 'Scan to view · Personal invitation required to register'
  if (tournament.registrationRequiresApproval) {
    return 'Scan to request a spot'
  }
  // Paid means a fee above zero, as isPaidEvent and deriveJoinAction read it.
  const entryFeeCents = tournament.entryFeeCents ?? 0
  if (entryFeeCents > 0) {
    return `Scan to register — ${formatCents(entryFeeCents)} entry`
  }
  return 'Scan to join'
}
