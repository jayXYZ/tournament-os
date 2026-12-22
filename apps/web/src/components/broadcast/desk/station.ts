import { broadcast } from '../contracts'
import type { Safety } from './session'
import type { Command, Signal } from '../use-signal'
import type { Assignment, Choice, Desk, Source, Target } from '../contracts'

export type Station = {
  target: Target
  source: Source
  desk: Desk
  action: Command
  approve: Command
  withdraw: Safety['withdraw']
  revoke: Safety['revoke']
  signal: Signal
}
export function approved(row: Assignment) {
  return row.permissionA.appear && row.permissionB.appear
}
export function design(
  desk: Desk,
  row: Assignment,
): Exclude<Choice, { kind: 'test' }> {
  const { assignmentId, presentation, official } = row
  const choice = {
    ...presentation,
    assignmentId,
    logoId: presentation.logoId === desk.logoId ? desk.logoId : undefined,
  }
  return official
    ? { ...choice, kind: 'result', resultRevisionId: official.resultRevisionId }
    : { ...choice, kind: 'match' }
}
export function stage(
  { target, desk, action }: Station,
  choice: Choice,
  done?: () => void,
) {
  void action.run(
    broadcast.stageGraphic,
    { ...target, draftRevision: desk.draftRevision, choice },
    done,
  )
}
