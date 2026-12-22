import { api } from '@paper-pairings/backend/convex/_generated/api'
import type { FunctionArgs, FunctionReturnType } from 'convex/server'

export const broadcast = api.tournaments.broadcast
export type Desk = FunctionReturnType<typeof broadcast.console>
export type Assignment = FunctionReturnType<
  typeof broadcast.reviewedTables
>['page'][number]
export type Source = NonNullable<Desk['source']>
export type Target = FunctionArgs<typeof broadcast.clear>
export type Choice = FunctionArgs<typeof broadcast.stageGraphic>['choice']
export type Request = FunctionArgs<typeof broadcast.observe>
export type Operation = Request['operation']
export type Operator = NonNullable<
  FunctionReturnType<typeof broadcast.controller>
>
export type Seat = Operator['seatA']
export type Claim = FunctionReturnType<typeof broadcast.takeOver>
export type Acknowledgement = FunctionReturnType<typeof broadcast.observe>
export type Score = Operator['observed']

export function ownsControl(view: Operator, claim: Claim) {
  return (
    view.claimed &&
    view.assignmentId === claim.assignmentId &&
    view.controlRevision === claim.controlRevision &&
    view.writerGeneration === claim.writerGeneration
  )
}
export function seatLabel(
  row: Pick<Operator, 'seatA' | 'labelA' | 'labelB'>,
  seat: Seat,
) {
  return seat === row.seatA ? 'A · ' + row.labelA : 'B · ' + row.labelB
}
export function scoreLine(score: Pick<Score, 'winsA' | 'winsB' | 'draws'>) {
  return (
    score.winsA +
    '–' +
    score.winsB +
    (score.draws
      ? ' · ' + score.draws + (score.draws === 1 ? ' draw' : ' draws')
      : '')
  )
}
