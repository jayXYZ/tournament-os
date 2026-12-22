import { useId, useLayoutEffect, useRef, useState } from 'react'
import { useBlocker, useRouter } from '@tanstack/react-router'
import { broadcast } from '../contracts'
import { useCommand } from '../use-signal'
import { useWithdrawals } from './withdrawals'
import type { WithdrawalWarning } from './withdrawals'
import type { FunctionArgs, FunctionReference } from 'convex/server'
import type { Desk, Target } from '../contracts'
import type { Signal } from '../use-signal'
import { Button } from '@/components/ui/button'

type Check = (desk: Desk) => boolean

// A lost HTTP response can arrive after the subscription has already
// confirmed the action. Check the specific change against a later revision.
// Rotation changes the URL but keeps the writer and permissions. Only
// disabling production resolves all three actions at once.
function useSafety<TMutation extends FunctionReference<'mutation'>>(
  signal: Signal,
  desk: Desk | null,
  mutation: TMutation,
) {
  const command = useCommand(signal, 'safety')
  const confirmed = useRef<Check | null>(null)
  const { error, dismiss } = command
  useLayoutEffect(() => {
    if (error && desk && (!desk.source || confirmed.current?.(desk))) dismiss()
  }, [desk, error, dismiss])
  function run(input: FunctionArgs<TMutation>, check: Check) {
    if (command.busy) return
    const generation = desk?.configuration?.generation
    confirmed.current = (latest) =>
      latest.configuration?.generation !== generation || check(latest)
    void command.run(mutation, input)
  }
  return { ...command, run }
}

type Warnings = {
  interrupted?: number
  withdrawals?: Array<WithdrawalWarning>
}

// Preserve unresolved warnings across client navigation, including a trip to
// Pairings. Only this tab's router, account and event can recover them. Keep
// claims, source links and player details out of the cache.
const warnings = new WeakMap<object, Map<string, Warnings>>()

export function useSafetyActions(
  signal: Signal,
  desk: Desk | null,
  tournamentId: Target['tournamentId'],
) {
  const router = useRouter()
  const key = JSON.stringify([signal.subject, tournamentId])
  const [memory] = useState<Warnings>(
    () => warnings.get(router)?.get(key) ?? {},
  )
  useLayoutEffect(() => {
    return () => {
      if (memory.interrupted || memory.withdrawals?.length) {
        const entries = warnings.get(router) ?? new Map<string, Warnings>()
        entries.set(key, memory)
        warnings.set(router, entries)
      } else warnings.get(router)?.delete(key)
    }
  }, [memory, key, router])
  const clear = useSafety(signal, desk, broadcast.clear)
  const withdraw = useWithdrawals(signal, desk, memory)
  const revoke = useSafety(signal, desk, broadcast.revokeOperator)
  const pending = clear.busy || withdraw.busy || revoke.busy
  const unresolved = pending || !!(clear.error || revoke.error)
  const [interrupted, setInterrupted] = useState(() => memory.interrupted)
  useLayoutEffect(() => {
    // A disabled or new production has retired the previous output, grants
    // and permissions, even if this tab missed the transition while offline.
    const generation = desk?.configuration?.generation
    if (desk && (!desk.source || (interrupted && interrupted !== generation))) {
      setInterrupted(undefined)
      memory.interrupted = undefined
    } else if (unresolved) {
      memory.interrupted = generation ?? memory.interrupted
    } else {
      memory.interrupted = interrupted
    }
  }, [memory, desk, unresolved, interrupted])
  useBlocker({
    shouldBlockFn: () => pending,
    enableBeforeUnload: () => pending || withdraw.warnings.length > 0,
    disabled: !pending && withdraw.warnings.length === 0,
  })
  const interruption = {
    error: interrupted
      ? 'Check the current output, permissions and operator before resuming.'
      : null,
    dismiss: () => setInterrupted(undefined),
  }
  return { clear, withdraw, revoke, interruption, pending }
}

export type Safety = ReturnType<typeof useSafetyActions>

export function WithdrawalNotices({ action }: { action: Safety['withdraw'] }) {
  return action.warnings.map(({ id, message }) => (
    <Notice
      key={id}
      action={{ error: message, dismiss: () => action.dismiss(id) }}
      label="Permission change unconfirmed. Hide the source in OBS. Retry the withdrawal or recheck permission with the player."
      dismissLabel="Permission rechecked"
    />
  ))
}

export function Notice({
  action,
  label,
  dismissLabel = 'Dismiss',
}: {
  dismissLabel?: string
  action: { error: string | null; dismiss: () => void }
  label: string
}) {
  const description = useId()
  if (!action.error) return null
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-2 text-sm text-red-a11"
    >
      <p id={description} className="min-w-0 flex-1 wrap-anywhere">
        {label} {action.error}
      </p>
      <Button
        variant="outline"
        size="sm"
        aria-describedby={description}
        onClick={action.dismiss}
      >
        {dismissLabel}
      </Button>
    </div>
  )
}
