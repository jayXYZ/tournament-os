import { useCallback, useLayoutEffect, useState } from 'react'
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

export type WriterMemory = { session: Session | null }

// Only the component for this account and event holds the writer token.
// A fresh read after a gap cannot by itself arm the controls again.
export function useWriter(signal: Signal, memory?: WriterMemory) {
  const [session, set] = useState<Session | null>(() => memory?.session ?? null)
  useLayoutEffect(() => {
    if (memory) memory.session = session
  }, [memory, session])
  const release = useCallback(() => set(null), [])
  return {
    session,
    release,
    claim: (claim: Claim, visit = signal.nonce) => set({ claim, visit }),
    resume: (visit: string) =>
      set(
        (last) =>
          last && {
            claim: last.claim,
            visit,
            // A claim can arrive while the phone is locked. Checking totals
            // does not answer the first camera-left question.
            resumed: !!last.resumed || !!last.attempted,
          },
      ),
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
