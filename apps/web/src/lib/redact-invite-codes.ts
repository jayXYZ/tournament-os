// A shared invite code rides in the page URL (?invite=, CONTEXT.md "Invite
// Link"), and Sentry copies URLs into errors, breadcrumbs, and spans. Anyone
// holding the code can enter a private event, so it is masked before sending.
// The encoded form is the page URL nested in another one, such as sign-in's
// return address; the router quotes a code that would parse as a number.
const inviteParam = /(invite(?:=|%(?:25)*3D))(?:"|%(?:25)*22)?[^&#\s"'%]+/gi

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
      fields[key] = redact(fields[key], seen)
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
  beforeSendSpan: <T extends object>(span: T) => redactInviteCodes(span),
}
