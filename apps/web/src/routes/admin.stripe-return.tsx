import { useEffect, useRef, useState } from 'react'
import { Link, createFileRoute } from '@tanstack/react-router'
import { useAction } from 'convex/react'
import { toast } from 'sonner'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import { mutationErrorMessage } from '@paper-pairings/core'
import { canManageOrganizationPayments } from '@paper-pairings/shared/organizer-utils'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import { stripeOnboardingWorkspace } from '@/components/organizer-workspace/workspace-storage'
import { AdminViewsLayout } from '@/components/organizer-workspace/admin-views-layout'
import { useOrganization } from '@/components/organizer-workspace/organization-context'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'

// Landing page for Stripe Connect onboarding redirects. Stripe sends the
// organizer here both on completion/exit (return_url) and when a link is
// expired or already used (refresh_url, tagged ?refresh=1). The redirect
// carries no state, so the page re-syncs the capability snapshot and reads
// the outcome from it.
export const Route = createFileRoute('/admin/stripe-return')({
  // Lenient by design: a mangled or missing param degrades to the plain
  // return flow instead of an error boundary.
  validateSearch: (search: Record<string, unknown>): { refresh?: string } => ({
    refresh: search.refresh === 1 || search.refresh === '1' ? '1' : undefined,
  }),
  component: RouteComponent,
})

type SyncState =
  | { kind: 'checking' }
  | { kind: 'ready' }
  | { kind: 'incomplete' }
  | { kind: 'error'; message: string }

function RouteComponent() {
  const { refresh } = Route.useSearch()
  const { selectedOrganization, organizations } = useOrganization()
  if (organizations === undefined)
    return (
      <AdminViewsLayout>
        <Spinner />
      </AdminViewsLayout>
    )
  const startedIn = stripeOnboardingWorkspace.read()
  const manualStep =
    refresh === undefined ? 'Refresh status' : 'Continue onboarding'
  if (
    !selectedOrganization ||
    !canManageOrganizationPayments(selectedOrganization.membership.role) ||
    selectedOrganization.organization._id !== startedIn
  ) {
    return (
      <AdminViewsLayout>
        <p>
          {startedIn === null
            ? `We couldn’t match this return to a workspace. In the organization where you started setup, choose ${manualStep} under Payments.`
            : selectedOrganization?.organization._id !== startedIn
              ? 'Select the organization where you started onboarding to refresh Stripe status or continue setup.'
              : 'Only owners and admins can manage payments for this organization.'}
        </p>
        <Link to="/admin/organization" className="underline">
          Back to organization
        </Link>
      </AdminViewsLayout>
    )
  }
  const organizationId = selectedOrganization.organization._id
  return (
    <StripeReturn
      key={organizationId}
      organizationId={organizationId}
      expiredLink={refresh !== undefined}
    />
  )
}

function StripeReturn({
  organizationId,
  expiredLink,
}: {
  organizationId: Id<'organizations'>
  expiredLink: boolean
}) {
  const refreshAccountStatus = useAction(
    api.payments.connect.refreshAccountStatus,
  )
  const createOnboardingLink = useAction(
    api.payments.connect.createOnboardingLink,
  )

  const [sync, setSync] = useState<SyncState>({ kind: 'checking' })
  const [resuming, setResuming] = useState(false)

  // One snapshot refresh per landing, once the selected organization is
  // known; a strict-mode double mount must not double-hit Stripe.
  const syncedOrganizationId = useRef<string | null>(null)
  useEffect(() => {
    if (syncedOrganizationId.current === organizationId) {
      return
    }
    syncedOrganizationId.current = organizationId

    void (async () => {
      try {
        const { payoutsReady } = await refreshAccountStatus({
          organizationId,
        })
        setSync({ kind: payoutsReady ? 'ready' : 'incomplete' })
      } catch (error) {
        setSync({
          kind: 'error',
          message: mutationErrorMessage(
            error,
            'Could not check the Stripe account status.',
          ),
        })
      }
    })()
  }, [organizationId, refreshAccountStatus])

  async function handleResumeOnboarding() {
    setResuming(true)
    try {
      const { url } = await createOnboardingLink({
        organizationId,
      })
      window.location.assign(url)
    } catch (error) {
      toast.error(
        mutationErrorMessage(error, 'Could not resume Stripe onboarding.'),
      )
      setResuming(false)
    }
  }

  return (
    <AdminViewsLayout>
      <section className="flex max-w-xl flex-col gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            Stripe onboarding
          </h1>
          <p className="text-xs/relaxed text-muted-foreground">
            {expiredLink
              ? 'That onboarding link expired or was already used.'
              : 'Welcome back from Stripe.'}
          </p>
        </div>
        <div className="flex flex-col gap-4">
          {sync.kind === 'checking' ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Spinner data-icon="inline-start" />
              Checking your Stripe account status
            </p>
          ) : sync.kind === 'ready' ? (
            <p className="text-sm">
              Your Stripe account is connected and ready for payouts.
            </p>
          ) : sync.kind === 'incomplete' ? (
            <p className="text-sm text-muted-foreground">
              Onboarding is not finished yet — Stripe still needs more
              information before this organization can receive payouts.
            </p>
          ) : (
            <p className="text-sm text-destructive">{sync.message}</p>
          )}

          <div className="flex flex-wrap gap-2">
            {(sync.kind === 'incomplete' || expiredLink) && (
              <Button
                onClick={() => void handleResumeOnboarding()}
                disabled={resuming}
              >
                {resuming ? <Spinner data-icon="inline-start" /> : null}
                Continue onboarding
              </Button>
            )}
            <Button variant="outline" asChild>
              <Link to="/admin/organization">Back to organization</Link>
            </Button>
          </div>
        </div>
      </section>
    </AdminViewsLayout>
  )
}
