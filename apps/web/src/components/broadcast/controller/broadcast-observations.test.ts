import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { Observations } from './observations'
import type {
  Acknowledgement,
  Claim,
  Operator,
  Request,
  Seat,
} from '../contracts'

const seatA = 'A' as Seat
const seatB = 'B' as Seat
const claim: Claim = {
  assignmentId: 'assignment' as Claim['assignmentId'],
  writerGeneration: 3,
  writerToken: 'writer',
  controlRevision: 2,
}
const view: Operator = {
  assignmentId: claim.assignmentId,
  writerGeneration: 3,
  controlRevision: 2,
  seatA,
  seatB,
  labelA: 'Player A',
  labelB: 'Player B',
  claimed: true,
  event: 'Open',
  table: 4,
  round: 'Round 2',
  bestOf: 3,
  orientationRevision: 0,
  canUndo: false,
  undoKind: undefined,
  cameraLeft: undefined,
  proposedLeft: undefined,
  lastAcknowledgement: undefined,
  observationRevision: 5,
  gameGeneration: 1,
  observed: { lifeA: 20, lifeB: 20, winsA: 0, winsB: 0, draws: 0 },
}
function fixture() {
  const lost = vi.fn()
  const active = vi.fn(() => true)
  const requests: Array<{
    args: Request
    guard: () => boolean
    resolve: (ack: Acknowledgement) => void
    reject: (err: Error) => void
  }> = []
  const input = new Observations(view, {
    claim,
    context: { kind: 'staff', link: 'test' },
    active,
    lost,
    send: (args, guard) =>
      new Promise((resolve, reject) =>
        requests.push({ args, guard, resolve, reject }),
      ),
  })
  const stop = input.start()
  const tap = (delta = -1, seatId = seatA) =>
    input.change({ kind: 'life', seatId, delta })
  return { input, stop, tap, lost, active, requests }
}
beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

test.each(['socket', 'http'])(
  'groups fast inputs, waits for both acknowledgements and never double counts, %s first',
  async (first) => {
    const { input, tap, requests, lost } = fixture()
    tap()
    tap()
    tap()
    expect(input.read()).toMatchObject({ pending: true, score: { lifeA: 17 } })
    input.change({ kind: 'draw' })
    vi.advanceTimersByTime(84)
    expect(requests).toHaveLength(0)
    vi.advanceTimersByTime(1)
    expect(requests[0].args).toMatchObject({
      ...claim,
      observationRevision: 5,
      gameGeneration: 1,
      operation: { kind: 'life', delta: -3, seatId: seatA },
    })
    tap(-1, seatB)
    const ack = {
      commandId: requests[0].args.commandId,
      observationRevision: 6,
      gameGeneration: 1,
    }
    const socket = () =>
      input.receive({
        ...view,
        observed: { ...view.observed, lifeA: 17 },
        observationRevision: 6,
        lastAcknowledgement: ack,
      })
    const http = async () => {
      requests[0].resolve(ack)
      await Promise.resolve()
    }
    if (first === 'socket') socket()
    else await http()
    vi.advanceTimersByTime(100)
    input.change({ kind: 'win', seatId: seatA })
    expect(requests).toHaveLength(1)
    expect(input.read()).toMatchObject({
      pending: true,
      score: { lifeA: 17, lifeB: 19 },
    })
    if (first === 'socket') await http()
    else socket()
    expect(requests).toHaveLength(2)
    expect(requests[1].args).toMatchObject({
      observationRevision: 6,
      operation: { delta: -1, seatId: seatB },
    })
    expect(input.read().score).toMatchObject({ lifeA: 17, lifeB: 19 })
    expect(lost).not.toHaveBeenCalled()
  },
)

test('opposite taps cancel and a boundary locks further input through its reset', async () => {
  const { input, tap, requests } = fixture()
  tap()
  tap(1)
  expect(input.read().pending).toBe(false)
  input.change({ kind: 'win', seatId: seatA })
  tap()
  input.change({ kind: 'undo' })
  vi.advanceTimersByTime(100)
  expect(input.read().locked).toBe(true)
  expect(requests).toHaveLength(1)
  const ack = {
    commandId: requests[0].args.commandId,
    observationRevision: 6,
    gameGeneration: 2,
  }
  requests[0].resolve(ack)
  await Promise.resolve()
  input.receive({
    ...view,
    gameGeneration: 2,
    observationRevision: 6,
    lastAcknowledgement: ack,
    observed: { ...view.observed, winsA: 1 },
  })
  expect(input.read()).toMatchObject({
    locked: false,
    pending: false,
    score: { lifeA: 20, winsA: 1 },
  })
  tap()
  vi.advanceTimersByTime(85)
  expect(requests[1].args).toMatchObject({
    gameGeneration: 2,
    observationRevision: 6,
  })
})

test.each([
  'timeout',
  'rejection',
  'disconnect',
  'handoff',
  'changed',
  'unmount',
])('drops pending input on %s with no automatic retry', async (reason) => {
  const { input, tap, requests, lost, active, stop } = fixture()
  tap()
  vi.advanceTimersByTime(85)
  tap()
  if (reason === 'unmount') stop()
  if (reason === 'disconnect') active.mockReturnValue(false)
  if (reason === 'handoff') input.receive({ ...view, writerGeneration: 4 })
  if (reason === 'changed') input.receive({ ...view, observationRevision: 6 })
  if (reason === 'rejection') requests[0].reject(new Error('lost'))
  else
    requests[0].resolve({
      commandId: requests[0].args.commandId,
      gameGeneration: 1,
      observationRevision: 6,
    })
  await vi.advanceTimersByTimeAsync(8_001)
  active.mockReturnValue(true)
  tap()
  vi.advanceTimersByTime(1000)
  expect(requests[0].guard()).toBe(false)
  expect(requests).toHaveLength(1)
  expect(lost).toHaveBeenCalledTimes(reason === 'unmount' ? 0 : 1)
})

test('disconnect or sleep during a tap burst prevents any send', () => {
  for (const gap of ['offline', 'sleep']) {
    const { tap, active, requests, lost } = fixture()
    tap()
    if (gap === 'offline') active.mockReturnValue(false)
    else vi.setSystemTime(Date.now() + 6000)
    vi.advanceTimersByTime(100)
    expect(requests).toHaveLength(0)
    expect(lost).toHaveBeenCalledOnce()
  }
})

test('alternating taps keep at most two unsent deltas and can cancel one seat', async () => {
  const { input, requests, tap, lost } = fixture()
  tap()
  vi.advanceTimersByTime(85)
  for (let i = 0; i < 12; i++) {
    tap(-1, seatA)
    tap(1, seatB)
  }
  expect(requests).toHaveLength(1)
  expect(input.read().score).toMatchObject({ lifeA: 7, lifeB: 32 })
  const settle = async (index: number, lifeA: number, lifeB: number) => {
    const ack = {
      commandId: requests[index].args.commandId,
      observationRevision: 6 + index,
      gameGeneration: 1,
    }
    requests[index].resolve(ack)
    await Promise.resolve()
    input.receive({
      ...view,
      observed: { ...view.observed, lifeA, lifeB },
      observationRevision: ack.observationRevision,
      lastAcknowledgement: ack,
    })
  }
  vi.advanceTimersByTime(450)
  await settle(0, 19, 20)
  expect(requests[1].args.operation).toEqual({
    kind: 'life',
    seatId: seatA,
    delta: -12,
  })
  tap(1, seatA)
  tap(-1, seatB)
  tap(-1, seatA)
  await settle(1, 7, 20)
  expect(requests[2].args.operation).toEqual({
    kind: 'life',
    seatId: seatB,
    delta: 11,
  })
  await settle(2, 7, 31)
  expect(requests).toHaveLength(3)
  expect(input.read().pending).toBe(false)
  expect(lost).not.toHaveBeenCalled()
})
