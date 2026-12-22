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

export function useWithdrawals(signal: Signal, desk: Desk | null) {
  const memory = useDeskAccount()
  const command = useCommand(signal, 'safety')
  const [warnings, setWarnings] = useState(() => memory.withdrawals ?? [])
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

  function run(input: Withdrawal, row: Assignment, side: 'A' | 'B') {
    if (command.busy || !desk?.configuration) return
    const { generation } = desk.configuration
    const { assignmentId, appearanceRevision } = input
    const nameOnly = (side === 'A' ? input.permissionA : input.permissionB)
      .appear
    const label = nameOnly ? 'name' : 'appearance'
    const id = assignmentId + '-' + side + '-' + label
    void command.run(
      broadcast.reviewAppearance,
      input,
      () => {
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
      {
        failure(error) {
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
        },
      },
    )
  }
  return { busy: command.busy, run, warnings, dismiss }
}
