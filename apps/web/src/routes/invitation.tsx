import { useEffect, useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { useMutation, useQuery } from 'convex/react'
import { useViewerAuthGate } from '@paper-pairings/core'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import type { FunctionReturnType } from 'convex/server'
import { useAppAuth } from '@/lib/use-app-auth'
import {
  invitationReference,
  rememberInvitation,
} from '@/lib/personal-invitation'
import { SiteShell } from '@/components/shared/site-shell'
import { LoadingCard } from '@/components/shared/loading-card'
import { UnverifiedViewerEmpty } from '@/components/shared/viewer-unverified'
import {
  TournamentPublicPage,
  TournamentPublicPageContent,
} from '@/components/tournament-public-page'
import { Button } from '@/components/ui/button'

export const Route = createFileRoute('/invitation')({
  component: InvitationPage,
})

function InvitationPage() {
  const auth = useAppAuth()
  const viewer = useViewerAuthGate(auth)
  const [reference, setReference] = useState<string | null>()
  useEffect(() => {
    function read() {
      rememberInvitation()
      setReference(invitationReference())
    }
    read()
    window.addEventListener('hashchange', read)
    return () => window.removeEventListener('hashchange', read)
  }, [])
  const state = useQuery(
    api.personalInvitations.resolve,
    viewer === 'ready' && reference ? { reference } : 'skip',
  )
  if (viewer === 'ready' && reference && state?.kind === 'entry')
    return <TournamentPublicPage publicCode={state.publicCode} />
  return (
    <SiteShell subtitle="Tournament invitation" readingColumn toaster>
      {viewer === 'pending' ||
      reference === undefined ||
      (reference && viewer === 'ready' && state === undefined) ? (
        <Checking />
      ) : viewer === 'unverified' ? (
        <UnverifiedViewerEmpty />
      ) : !reference ? (
        <p role="status">
          {reference === null
            ? 'Allow session storage and reopen the link in your invitation email.'
            : 'Reopen the link from your invitation email in this tab or ask for a new link.'}
        </p>
      ) : viewer === 'signedOut' ? (
        <section className="flex flex-col items-start gap-4 py-8">
          <h1 className="text-2xl font-semibold">Tournament invitation</h1>
          <p>
            Sign in with the verified email address that received this
            invitation. You can review the event before registering.
          </p>
          <Button
            onClick={() => void auth.refreshAuth({ ensureSignedIn: true })}
          >
            Sign in
          </Button>
        </section>
      ) : state?.kind === 'check' ? (
        <Preview
          key={JSON.stringify([auth.userId, reference])}
          reference={reference}
          revision={state.revision}
        />
      ) : (
        <Unavailable />
      )}
    </SiteShell>
  )
}

function Checking() {
  return (
    <LoadingCard title="Opening invitation" description="Checking access." />
  )
}

function Unavailable() {
  const { signOut } = useAppAuth()
  return (
    <section className="flex flex-col items-start gap-4 py-8">
      <h1 className="text-2xl font-semibold">Tournament invitation</h1>
      <p role="status">
        This invitation is unavailable. Check that your account uses the
        verified address that received it, or ask the organizer for a new link.
      </p>
      <a href="/" className="underline">
        My tournaments
      </a>
      <Button
        onClick={() =>
          void signOut({ redirectUrl: window.location.origin + '/invitation' })
        }
      >
        Switch accounts
      </Button>
    </section>
  )
}

const open = api.tournaments.lifecycle.openPersonalInvitation
function Preview({
  reference,
  revision,
}: {
  reference: string
  revision: string
}) {
  const read = useMutation(open)
  const [preview, setPreview] = useState<
    | (NonNullable<FunctionReturnType<typeof open>> & { deadline: number })
    | null
    | 'error'
  >()
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let active = true
    const start = performance.now()
    void read({ reference })
      .then((result) => {
        if (!active) return
        const remaining =
          (result?.remainingMs ?? 0) - (performance.now() - start)
        if (!result || remaining <= 0) {
          setPreview(null)
          return
        }
        setPreview({ ...result, deadline: start + result.remainingMs })
      })
      .catch(() => {
        if (active) setPreview('error')
      })
    return () => {
      active = false
    }
  }, [read, reference, revision, attempt])
  // Refresh event facts in place. The current snapshot must still expire
  // on time if the next read stalls or another revision supersedes it.
  useEffect(() => {
    if (!preview || preview === 'error') return
    const timeout = window.setTimeout(
      () => setPreview(null),
      Math.max(0, preview.deadline - performance.now()),
    )
    return () => window.clearTimeout(timeout)
  }, [preview])
  if (preview === 'error')
    return (
      <section className="flex flex-col items-start gap-4 py-8">
        <p role="alert">We couldn’t open your invitation. Please try again.</p>
        <Button
          onClick={() => {
            setPreview(undefined)
            setAttempt((value) => value + 1)
          }}
        >
          Try again
        </Button>
      </section>
    )
  if (preview === undefined) return <Checking />
  if (!preview) return <Unavailable />
  return (
    <TournamentPublicPageContent
      publicCode={preview.event.tournament.publicCode}
      invitation={{ reference, event: preview.event }}
    />
  )
}
