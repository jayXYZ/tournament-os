import { useLayoutEffect, useState } from 'react'
import { broadcast } from '../contracts'
import { useCommand } from '../use-signal'
import { useDeskAccount } from './account'
import type { Assignment, Desk } from '../contracts'
import type { Signal } from '../use-signal'
import type { FunctionArgs } from 'convex/server'

type Withdrawal = FunctionArgs<typeof broadcast.reviewAppearance>
export type WithdrawalWarning = {
  id: string
  assignmentId: Assignment['assignmentId']
  appearanceRevision: number
  generation: number
  side: 'A' | 'B'
  nameOnly: boolean
  message: string
}

// An absent row can just mean a different table was staged. For a lost
// response, wait for the specific player's requested reduction to be visible.
function resolved(desk: Desk, warning: WithdrawalWarning) {
  if (!desk.source || desk.configuration?.generation !== warning.generation)
    return true
  const saved = [
    desk.preview.assignment,
    desk.program.assignment,
    desk.control?.assignment,
  ].find((item) => item?.assignmentId === warning.assignmentId)
  if (!saved || saved.appearanceRevision <= warning.appearanceRevision)
    return false
  const current = warning.side === 'A' ? saved.permissionA : saved.permissionB
  return warning.nameOnly ? !current.showName : !current.appear
}

function conflicts(
  warning: WithdrawalWarning,
  choice: Desk['preview']['choice'],
) {
  if (
    !('assignmentId' in choice) ||
    choice.assignmentId !== warning.assignmentId
  )
    return false
  return (
    !warning.nameOnly || (warning.side === 'A' ? choice.nameA : choice.nameB)
  )
}

export function useWithdrawals(signal: Signal, desk: Desk | null) {
  const memory = useDeskAccount()
  const command = useCommand(signal, 'safety')
  const [warnings, setWarnings] = useState(() => memory.withdrawals ?? [])
  const [attempt, setAttempt] = useState<string>()
  useLayoutEffect(() => {
    const next = desk
      ? warnings.filter((item) => !resolved(desk, item))
      : warnings
    memory.withdrawals = next
    if (next.length < warnings.length) setWarnings(next)
  }, [memory, desk, warnings])

  function dismiss(id: string) {
    setWarnings((list) => list.filter((item) => item.id !== id))
  }

  function run(
    input: Withdrawal,
    row: Assignment,
    side: 'A' | 'B',
    saved: (ack: { appearanceRevision: number }) => void,
  ) {
    if (command.busy || !desk?.configuration) return
    const { generation } = desk.configuration
    const { assignmentId, appearanceRevision } = input
    const nameOnly = (side === 'A' ? input.permissionA : input.permissionB)
      .appear
    const label = nameOnly ? 'name' : 'appearance'
    const id = assignmentId + '-' + side + '-' + label
    function remember(error: string) {
      const message =
        row.round +
        ' · Table ' +
        row.table +
        ' · ' +
        side +
        ' · ' +
        label +
        '. ' +
        error
      setWarnings((list) => [
        ...list.filter((item) => item.id !== id),
        {
          id,
          assignmentId,
          appearanceRevision,
          generation,
          side,
          nameOnly,
          message,
        },
      ])
    }
    // Remember the requested reduction before the HTTP preflight. If the
    // auth gate interrupts us, the affected draft must still be withheld.
    setAttempt(id)
    remember('Check the saved permission before resuming.')
    void command.run(
      broadcast.reviewAppearance,
      input,
      (ack) => {
        saved(ack)
        // A full withdrawal removes name permission as well.
        setWarnings((list) =>
          list.filter(
            (item) =>
              item.assignmentId !== assignmentId ||
              item.side !== side ||
              (nameOnly && !item.nameOnly),
          ),
        )
      },
      { failure: remember },
    )
  }
  const choice = desk?.preview.choice
  return {
    busy: command.busy,
    run,
    dismiss,
    warnings: warnings.filter((item) => !command.busy || item.id !== attempt),
    blocked: !!choice && warnings.some((item) => conflicts(item, choice)),
    // Take can still be waiting for its viewer check when a withdrawal starts.
    safeToSend: () =>
      !!choice && !memory.withdrawals?.some((item) => conflicts(item, choice)),
  }
}
