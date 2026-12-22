import { createContext, useContext, useMemo } from 'react'
import { useMatch } from '@tanstack/react-router'
import { useViewerAuthGate } from '@paper-pairings/core'
import { useResumeAuth } from '../use-resume-auth'
import type { WithdrawalWarning } from './withdrawals'
import type { WriterMemory } from '../controller/use-writer'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { useAppAuth } from '@/lib/use-app-auth'
import { UnverifiedViewerEmpty } from '@/components/shared/viewer-unverified'

type Memory = WriterMemory & {
  subject: string
  interrupted?: number
  withdrawals?: Array<WithdrawalWarning>
}
const Context = createContext<Memory | null>(null)

// Keep the workspace in the same place when changing admin tabs. Only
// this tab's writer claim and a safety warning need to outlive the admin
// auth gate. Neither may carry into a different account, event or route.
export function DeskAccount({ children }: { children: ReactNode }) {
  const code = useMatch({
    from: '/admin/tournaments/$tournamentId/broadcast',
    shouldThrow: false,
  })?.params.tournamentId
  const auth = useAppAuth()
  const subject = auth.userId
  const viewer = useViewerAuthGate(auth)
  const memory = useMemo<Memory | null>(
    () => (code && subject ? { subject, session: null } : null),
    [code, subject],
  )
  useResumeAuth(viewer === 'ready', viewer === 'unverified', !!memory)
  if (code && (!memory || viewer !== 'ready'))
    return (
      <main className="grid min-h-(--safe-height) content-center justify-items-center gap-3 p-4 text-center">
        <p role="status">
          {viewer === 'signedOut'
            ? 'Signed out.'
            : 'Checking the producer account.'}{' '}
          Hide the source in OBS if the output is unsafe.
        </p>
        {viewer === 'signedOut' && (
          <Button
            onClick={() => void auth.refreshAuth({ ensureSignedIn: true })}
          >
            Sign in to the producer desk
          </Button>
        )}
        {viewer === 'unverified' && <UnverifiedViewerEmpty />}
      </main>
    )
  return <Context value={memory}>{children}</Context>
}

export function useDeskAccount() {
  const memory = useContext(Context)
  if (!memory) throw new Error('The producer desk needs a signed-in account.')
  return memory
}
