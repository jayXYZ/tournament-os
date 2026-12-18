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
          key={JSON.stringify([auth.userId, reference, state.formRevision])}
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
type Snapshot = {
  event: NonNullable<FunctionReturnType<typeof open>>['event']
  revision: string
  expiresAt: number
}
function Preview({
  reference,
  revision,
}: {
  reference: string
  revision: string
}) {
  const read = useMutation(open)
  const [preview, setPreview] = useState<Snapshot | null | 'error'>()
  const [attempt, setAttempt] = useState(0)
  const [failedRevision, setFailedRevision] = useState<string>()
  function retry() {
    setFailedRevision(undefined)
    setAttempt((value) => value + 1)
  }
  // Keep the original deadline running through a warning refresh. A slow
  // response cannot extend access or reopen an expired invitation.
  const expiresAt = preview && preview !== 'error' ? preview.expiresAt : null
  useEffect(() => {
    if (expiresAt === null) return
    const timeout = window.setTimeout(
      () => setPreview(null),
      expiresAt - performance.now(),
    )
    return () => window.clearTimeout(timeout)
  }, [expiresAt])
  useEffect(() => {
    let active = true
    const start = performance.now()
    void read({ reference })
      .then((result) => {
        if (!active) return
        const now = performance.now()
        setPreview((previous) => {
          if (!result || previous === null) return null
          const deadline = Math.min(
            start + result.remainingMs,
            previous && previous !== 'error' ? previous.expiresAt : Infinity,
          )
          return deadline > now
            ? { event: result.event, revision, expiresAt: deadline }
            : null
        })
      })
      .catch(() => {
        if (!active) return
        setFailedRevision(revision)
        setPreview((previous) => (previous === undefined ? 'error' : previous))
      })
    return () => {
      active = false
    }
  }, [read, reference, revision, attempt])
  if (preview === 'error')
    return (
      <section className="flex flex-col items-start gap-4 py-8">
        <p role="alert">We couldn’t open your invitation. Please try again.</p>
        <Button
          onClick={() => {
            setPreview(undefined)
            retry()
          }}
        >
          Try again
        </Button>
      </section>
    )
  if (preview === undefined) return <Checking />
  if (!preview) return <Unavailable />
  // Only the advisory can change within one mounted form. Hide the old
  // warning immediately without dropping draft answers or pending actions.
  const { event } = preview
  const current =
    preview.revision === revision || !event.convention
      ? event
      : {
          ...event,
          convention: { ...event.convention, scheduleWarning: undefined },
        }
  return (
    <>
      {failedRevision === revision && preview.revision !== revision && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert">We couldn’t refresh your invitation.</p>
          <Button type="button" variant="outline" onClick={retry}>
            Try again
          </Button>
        </div>
      )}
      <TournamentPublicPageContent
        publicCode={event.tournament.publicCode}
        invitation={{ reference, event: current }}
      />
    </>
  )
}
