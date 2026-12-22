import { ownsControl } from '../contracts'
import type {
  Acknowledgement,
  Claim,
  Operation,
  Operator,
  Request,
  Score,
} from '../contracts'

type Pending = { operation: Operation; created: number }
type Flight = { request: Request; response?: Acknowledgement }
type Options = {
  claim: Claim
  context: Request['context']
  active: () => boolean
  send: (request: Request, active: () => boolean) => Promise<Acknowledgement>
  lost: (error?: unknown) => void
}
type Snapshot = { score: Score; pending: boolean; locked: boolean }

// The buffer belongs to one mounted writer on one uninterrupted connection.
// Keep submitted and unsent taps separate. HTTP and the subscription can
// arrive in either order, and neither alone may unlock a game boundary.
export class Observations {
  private readonly options: Options
  private view: Operator
  private queue: Array<Pending> = []
  private flight?: Flight
  private timer?: ReturnType<typeof setTimeout>
  private running = false
  private listeners = new Set<() => void>()
  private snapshot: Snapshot

  constructor(view: Operator, options: Options) {
    this.options = options
    this.view = view
    this.snapshot = { score: view.observed, pending: false, locked: false }
  }

  start = () => {
    this.running = true
    return this.stop
  }
  private stop = () => {
    this.running = false
    clearTimeout(this.timer)
    this.timer = undefined
    this.queue = []
    this.flight = undefined
  }
  private fail(error?: unknown) {
    this.stop()
    this.options.lost(error)
  }
  read = () => this.snapshot
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private publish() {
    const score = { ...this.view.observed }
    const apply = (op: Operation) => {
      if (op.kind === 'life')
        score[op.seatId === this.view.seatA ? 'lifeA' : 'lifeB'] += op.delta
    }
    const request = this.flight?.request
    if (
      request &&
      request.observationRevision === this.view.observationRevision
    )
      apply(request.operation)
    for (const item of this.queue) apply(item.operation)
    this.snapshot = {
      score,
      pending: !!request || this.queue.length > 0,
      locked: !!request && request.operation.kind !== 'life',
    }
    this.listeners.forEach((listener) => listener())
  }

  receive(view: Operator) {
    if (!this.running || this.view === view) return
    if (!ownsControl(view, this.options.claim)) return this.fail()
    if (view.observationRevision !== this.view.observationRevision) {
      const request = this.flight?.request
      if (
        !request ||
        view.lastAcknowledgement?.commandId !== request.commandId ||
        view.observationRevision !== request.observationRevision + 1
      )
        return this.fail()
    }
    this.view = view
    this.settle()
  }

  change = (operation: Operation) => {
    if (
      !this.running ||
      this.snapshot.locked ||
      (this.snapshot.pending && operation.kind !== 'life')
    )
      return
    if (!this.options.active()) return this.fail()
    // Only life changes can be queued behind a flight. Keep one unsent
    // delta per seat, even during alternating taps. A boundary always waits
    // for both seats to drain.
    const index = this.queue.findIndex(
      ({ operation: queued }) =>
        queued.kind === 'life' &&
        operation.kind === 'life' &&
        queued.seatId === operation.seatId,
    )
    const queued = this.queue.at(index)?.operation
    if (index >= 0 && operation.kind === 'life' && queued?.kind === 'life') {
      queued.delta += operation.delta
      if (queued.delta === 0) this.queue.splice(index, 1)
    } else {
      this.queue.push({ operation: { ...operation }, created: Date.now() })
    }
    this.pump()
  }

  private settle() {
    const flight = this.flight
    const ack = flight?.response
    if (
      flight &&
      ack &&
      this.view.observationRevision !== flight.request.observationRevision
    ) {
      if (
        ack.commandId !== this.view.lastAcknowledgement?.commandId ||
        ack.gameGeneration !== this.view.gameGeneration ||
        ack.observationRevision !== this.view.observationRevision
      )
        return this.fail()
      clearTimeout(this.timer)
      this.timer = undefined
      this.flight = undefined
    }
    this.pump()
  }

  private pump() {
    if (!this.running) return
    const next = this.queue.at(0)
    if (this.flight) return this.publish()
    clearTimeout(this.timer)
    if (!next) return this.publish()
    const age = Date.now() - next.created
    if (!this.options.active() || age < 0 || age > 5000) return this.fail()
    if (next.operation.kind === 'life' && age < 85 && this.queue.length === 1) {
      this.timer = setTimeout(() => this.pump(), 85 - age)
      return this.publish()
    }
    this.queue.shift()
    const { gameGeneration, observationRevision } = this.view
    const request: Request = {
      ...this.options.claim,
      context: this.options.context,
      commandId: crypto.getRandomValues(new Uint32Array(4)).join('-'),
      gameGeneration,
      observationRevision,
      operation: next.operation,
    }
    const flight: Flight = { request }
    this.flight = flight
    this.timer = setTimeout(() => this.fail(), 8_000)
    this.publish()
    const active = () => this.flight === flight && this.options.active()
    void this.options.send(request, active).then(
      (ack) => {
        if (this.flight !== flight) return
        if (!active() || ack.commandId !== request.commandId) return this.fail()
        flight.response = ack
        this.settle()
      },
      (error: unknown) => {
        if (this.flight === flight) this.fail(error)
      },
    )
  }
}
