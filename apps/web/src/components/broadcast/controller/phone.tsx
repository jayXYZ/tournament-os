import { useLayoutEffect } from 'react'
import { Link, useBlocker } from '@tanstack/react-router'
import { useQuery_experimental as useObservation } from 'convex/react'
import { ChevronLeft, Radio } from 'lucide-react'
import { useViewerAuthGate } from '@paper-pairings/core'
import { broadcast, ownsControl, scoreLine } from '../contracts'
import { useCommand, useSignal } from '../use-signal'
import { useResumeAuth } from '../use-resume-auth'
import { WriterControls } from './writer'
import { useWriter } from './use-writer'
import { Button } from '@/components/ui/button'
import { UnverifiedViewerEmpty } from '@/components/shared/viewer-unverified'
import { useAppAuth } from '@/lib/use-app-auth'

export function BroadcastPhone({ link }: { link: string }) {
  const auth = useAppAuth()
  const viewer = useViewerAuthGate(auth)
  return (
    <main
      data-sentry-block
      className="mx-auto grid w-full max-w-xl gap-4 [--ring:var(--iris-11)] px-3 py-3 text-foreground sm:px-5"
    >
      <nav className="flex items-center justify-between gap-2">
        <Button variant="ghost" className="px-1" asChild>
          <Link to="/staff/$link" params={{ link }}>
            <ChevronLeft aria-hidden />
            Staff board
          </Link>
        </Button>
        <span className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
          <Radio className="size-4" aria-hidden />
          Coverage
        </span>
      </nav>
      {viewer === 'signedOut' ? (
        <Button onClick={() => void auth.refreshAuth({ ensureSignedIn: true })}>
          Sign in to open controller
        </Button>
      ) : auth.userId ? (
        <PhoneSession
          key={auth.userId + ':' + link}
          link={link}
          subject={auth.userId}
          verified={viewer === 'ready'}
          unverified={viewer === 'unverified'}
        />
      ) : (
        <p role="status">Checking access…</p>
      )}
    </main>
  )
}

function PhoneSession({
  link,
  subject,
  verified,
  unverified,
}: {
  link: string
  subject: string
  verified: boolean
  unverified: boolean
}) {
  useResumeAuth(verified, unverified)
  const signal = useSignal(subject, verified)
  const writer = useWriter(signal)
  const action = useCommand(signal)
  const context = { kind: 'staff' as const, link }
  const result = useObservation({
    query: broadcast.controller,
    args: signal.ready ? { context, nonce: signal.nonce } : 'skip',
  })
  const view = result.status === 'success' ? result.data : null
  // A successful claim can reach HTTP before the subscription advances.
  // Retire an old token only on a definitive refusal or a later grant.
  const { session, release } = writer
  useLayoutEffect(() => {
    if (
      session &&
      !action.busy &&
      signal.ready &&
      result.status === 'success' &&
      (!view || view.controlRevision > session.claim.controlRevision)
    )
      release()
  }, [session, release, action.busy, signal.ready, result.status, view])
  const holding =
    action.busy ||
    (!!writer.session &&
      (!signal.ready ||
        result.status === 'pending' ||
        (!!view && ownsControl(view, writer.session.claim))))
  useBlocker({
    shouldBlockFn: () =>
      !window.confirm(
        'Leave the controller? A producer will need to grant control again.',
      ),
    enableBeforeUnload: () => holding,
    disabled: !holding,
  })
  if (!signal.ready)
    return (
      <div className="grid gap-2" role="status">
        <h1 className="text-lg font-semibold">{signal.status}</h1>
        <p className="text-sm text-muted-foreground">
          Input paused. Unsent taps will not replay. Check the table when the
          connection returns.
        </p>
        {unverified && <UnverifiedViewerEmpty />}
      </div>
    )
  if (result.status === 'pending') return <p role="status">Checking control…</p>
  if (!view)
    return (
      <div role="status" className="grid gap-2">
        <h1 className="text-lg font-semibold">Control unavailable</h1>
        <p>
          The grant may have ended or the match may be complete. Check your
          account or ask the producer.
        </p>
        <Button variant="outline" onClick={signal.refresh}>
          Check again
        </Button>
      </div>
    )
  const { assignmentId, controlRevision, writerGeneration } = view
  return (
    <>
      <header>
        <p className="truncate text-sm text-muted-foreground">{view.event}</p>
        <h1 className="text-xl font-semibold wrap-anywhere">
          {view.round} · Table {view.table}
        </h1>
      </header>
      {action.error && (
        <p role="alert" className="text-sm text-red-a11">
          {action.error}
        </p>
      )}
      {action.busy ? (
        <p role="status">Claiming controller…</p>
      ) : view.claimed ? (
        <WriterControls
          signal={signal}
          context={context}
          view={view}
          writer={writer}
        />
      ) : (
        <section
          key={assignmentId + '-' + controlRevision}
          className="grid gap-3"
        >
          <h2 className="font-medium">Confirm your table</h2>
          <div className="grid gap-2 rounded-lg bg-gray-a3 p-3 text-sm wrap-anywhere">
            <p>
              A · {view.labelA} · {view.observed.lifeA} life
            </p>
            <p>
              B · {view.labelB} · {view.observed.lifeB} life
            </p>
            <p>Games {scoreLine(view.observed)}</p>
          </div>
          <p className="text-sm">
            Only this tab can send changes. Leaving this page, reloading or
            switching phones requires a new grant.
          </p>
          <Button
            className="min-h-12"
            onClick={() =>
              void action.run(
                broadcast.claimController,
                { context, assignmentId, controlRevision, writerGeneration },
                writer.claim,
                { retainClaim: true },
              )
            }
          >
            Claim controller
          </Button>
        </section>
      )}
      <p className="text-center text-xs text-muted-foreground">
        Broadcast only · Official results are separate
      </p>
    </>
  )
}
