import { useQuery } from 'convex/react'

import { api } from '@paper-pairings/backend/convex/_generated/api'

// A suspended workspace is missing from the switcher. Say why.
export function SuspensionNotice() {
  const suspended = useQuery(api.organizations.listSuspended)
  return suspended?.map(({ name, reason }, index) => (
    <p
      key={index}
      className="rounded-md border bg-muted/50 px-4 py-3 text-sm text-muted-foreground"
    >
      {name} is suspended. Its events are hidden and take no new entries.
      Refunds continue. Reason: {reason}
    </p>
  ))
}
