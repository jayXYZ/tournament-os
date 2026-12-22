import { createContext, useContext } from 'react'
import { useViewerAuthGate } from '@paper-pairings/core'
import { useCommand, useResumeAuth, useSignal } from '../use-signal'
import { useWriter } from '../controller/use-writer'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { useAppAuth } from '@/lib/use-app-auth'
import { UnverifiedViewerEmpty } from '@/components/shared/viewer-unverified'

type Props = { children: ReactNode }

// The admin auth gate removes the entire workspace during a token refresh.
// Keep a single in-memory session above it, scoped to this user, event and
// route. Neither sign-out nor leaving the desk can carry over a claim.
export function DeskSession({ children, code }: Props & { code: string }) {
  const auth = useAppAuth()
  const viewer = useViewerAuthGate(auth)
  if (!auth.userId && viewer !== 'signedOut')
    return <p role="status">Checking access…</p>
  if (!auth.userId)
    return (
      <main className="grid min-h-(--safe-height) content-center justify-items-center gap-3 p-4 text-center">
        <p role="status">
          Signed out. Hide the source in OBS if the output is unsafe.
        </p>
        <Button onClick={() => void auth.refreshAuth({ ensureSignedIn: true })}>
          Sign in to the producer desk
        </Button>
      </main>
    )
  return (
    <Session
      key={auth.userId + ':' + code}
      subject={auth.userId}
      verified={viewer === 'ready'}
      unverified={viewer === 'unverified'}
    >
      {children}
    </Session>
  )
}

function useDeskSession(subject: string, verified: boolean) {
  const signal = useSignal(subject, verified)
  const writer = useWriter(signal)
  const clear = useCommand(signal, 'safety')
  const revoke = useCommand(signal, 'safety')
  const withdraw = useCommand(signal, 'safety')
  const approve = useCommand(signal)
  return { signal, writer, clear, revoke, withdraw, approve }
}
const Context = createContext<ReturnType<typeof useDeskSession> | null>(null)

function Session({
  children,
  subject,
  verified,
  unverified,
}: Props & {
  subject: string
  verified: boolean
  unverified: boolean
}) {
  useResumeAuth(verified, unverified)
  const value = useDeskSession(subject, verified)
  if (!verified)
    return (
      <main className="grid min-h-(--safe-height) content-center gap-3 p-4 text-center">
        <p role="status">
          Checking the producer account. Hide the source in OBS if the output is
          unsafe.
        </p>
        {unverified && <UnverifiedViewerEmpty />}
      </main>
    )
  return <Context value={value}>{children}</Context>
}

export function useDesk() {
  const value = useContext(Context)
  if (!value) throw new Error('The producer desk needs a signed-in account.')
  return value
}
