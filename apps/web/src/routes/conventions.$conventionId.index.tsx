import { createFileRoute } from '@tanstack/react-router'
import { ConventionPublicPage } from '@/components/convention-public-page'

export const Route = createFileRoute('/conventions/$conventionId/')({
  // A private convention's invite code. It lives in the URL so it survives
  // refreshes and the sign-in redirect, as on the tournament page.
  validateSearch: (search: Record<string, unknown>): { invite?: string } => ({
    invite: typeof search.invite === 'string' ? search.invite : undefined,
  }),
  component: RouteComponent,
})

function RouteComponent() {
  // The URL param is the public convention code, not the Convex id.
  const { conventionId: publicCode } = Route.useParams()
  const { invite } = Route.useSearch()
  return <ConventionPublicPage publicCode={publicCode} inviteCode={invite} />
}
