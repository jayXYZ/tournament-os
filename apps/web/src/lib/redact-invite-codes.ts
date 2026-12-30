import * as Sentry from '@sentry/tanstackstart-react'

// A shared invite code rides in the page URL (?invite=, CONTEXT.md "Invite
// Link"), and Sentry copies URLs into errors, breadcrumbs, and spans. Anyone
// holding the code can enter a private event, so it is masked before sending.
//
// Any character may arrive percent-encoded, more than once when the page URL is
// nested in another one such as sign-in's return address: the router and the
// server decode it all, so a hand-edited link still carries a working code. The
// value runs to the next raw delimiter, which can take the rest of a nested URL
// with it.
const encodable = (char: string) =>
  `(?:${char}|%(?:25)*${char.charCodeAt(0).toString(16)})`
const inviteParam = new RegExp(
  `(${[...'invite='].map(encodable).join('')})["']*[^&#\\s"']+`,
  'gi',
)

function redact(value: unknown, seen: WeakSet<object>): unknown {
  if (typeof value === 'string') {
    return value.replace(inviteParam, '$1[redacted]')
  }
  if (typeof value !== 'object' || value === null || seen.has(value)) {
    return value
  }
  seen.add(value)
  const fields = value as Record<string, unknown>
  for (const key of Object.keys(fields)) {
    // Sentry's own live scopes and clients, which are never sent.
    if (key !== 'sdkProcessingMetadata') {
      const next = redact(fields[key], seen)
      // An unchanged field may sit on a frozen object, which rejects writes.
      if (next !== fields[key]) fields[key] = next
    }
  }
  return value
}

function redactInviteCodes<T extends object>(payload: T): T {
  redact(payload, new WeakSet())
  return payload
}

// Every payload kind Sentry.init can filter; both the browser and the server
// SDK spread this in.
export const inviteCodeRedaction = {
  beforeSend: <T extends object>(event: T) => redactInviteCodes(event),
  beforeSendTransaction: <T extends object>(event: T) =>
    redactInviteCodes(event),
  // Sentry skips an unwrapped callback under traceLifecycle 'static'. A wrapped
  // one also makes it leave the page URL off interaction reports.
  beforeSendSpan: Sentry.withStaticSpan((span) => redactInviteCodes(span)),
}
