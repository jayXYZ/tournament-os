import { useQuery } from 'convex/react'
import { Smartphone } from 'lucide-react'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import { Button } from '@/components/ui/button'

// Access can survive a revoked invite (e.g. after registration). Keep the
// original join resolution live and require both identifiers to match. Never
// build the scheme URL from the page's search params.
export function OpenInApp({
  code,
  publicCode,
  inviteCode,
}: {
  code: string
  // The event's or series' own code.
  publicCode: string
  inviteCode?: string
}) {
  const resolved = useQuery(api.tournaments.invites.resolveJoinCode, { code })
  if (!resolved || resolved.inviteCode !== inviteCode) return null
  const opened =
    'seriesCode' in resolved ? resolved.seriesCode : resolved.publicCode
  if (opened !== publicCode) return null

  return (
    <Button asChild variant="outline" size="lg" className="mt-3">
      <a href={`paperpairings://join/${resolved.inviteCode ?? opened}`}>
        <Smartphone aria-hidden="true" />
        Open in the app
      </a>
    </Button>
  )
}
