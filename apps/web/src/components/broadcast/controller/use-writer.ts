import { useState } from 'react'
import { mutationErrorMessage } from '@paper-pairings/core'
import type { Claim } from '../contracts'
import type { Signal } from '../use-signal'

type Session = {
  claim: Claim
  visit: string
  resumed?: boolean
  attempted?: string
  problem?: string
}

// Only the component for this account and event holds the writer token.
// A fresh read after a gap cannot by itself arm the controls again.
export function useWriter(signal: Signal) {
  const [session, set] = useState<Session | null>(null)
  return {
    session,
    claim: (claim: Claim, visit = signal.nonce) => set({ claim, visit }),
    resume: (visit: string) =>
      set((last) => last && { claim: last.claim, visit, resumed: true }),
    submitted: (attempted: string) =>
      set((last) => last && { ...last, attempted }),
    lost: (error?: unknown) => {
      set(
        (last) =>
          last && {
            ...last,
            visit: '',
            problem: mutationErrorMessage(
              error,
              'Could not confirm the last change.',
            ),
          },
      )
      signal.refresh()
    },
  }
}
export type Writer = ReturnType<typeof useWriter>
