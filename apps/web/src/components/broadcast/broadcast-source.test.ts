// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { play } from '../../../obs/playback'
import { validFrame } from '../../../obs/validate'
import type { Graphic } from './graphic/broadcast-graphic'
import type { ConvexClient } from 'convex/browser'

const labels = {
  event: 'Test',
  round: 'Final',
  table: 1,
  theme: { palette: 'mono' },
}
const seat = { name: 'Player A', life: -9, wins: 0 }
const match = {
  kind: 'match',
  ...labels,
  left: seat,
  right: seat,
  draws: 0,
  clock: { kind: 'running', endsAt: 400 },
}
const played = {
  kind: 'result',
  ...labels,
  left: 'A',
  right: 'B',
  outcome: { kind: 'played', leftWins: 1, rightWins: 2, draws: 1 },
}

test('the local OBS contract accepts all four projections and rejects malformed nested fields', () => {
  for (const value of [
    { kind: 'blank' },
    { kind: 'test' },
    ...[1, 3, 5].map((bestOf) => ({ ...match, bestOf })),
    played,
    { ...played, outcome: { kind: 'complete' } },
  ]) {
    expect(validFrame(value)).toBe(true)
  }
  for (const value of [
    null,
    [],
    { kind: 'test', tournamentId: 'extra' },
    { kind: 'blank', note: 'extra' },
    match,
    ...[NaN, Infinity, 1.5].map((life) => ({
      ...match,
      bestOf: 3,
      left: { ...seat, life },
    })),
    {
      ...match,
      bestOf: 3,
      clock: { kind: 'running', endsAt: 10, reason: 'private' },
    },
    { ...match, bestOf: 1, right: { ...seat, wins: -1 } },
    { ...played, outcome: { ...played.outcome, leftWins: -1 } },
    { ...played, outcome: { ...played.outcome, details: 'private' } },
  ])
    expect(validFrame(value)).toBe(false)
})

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function playback() {
  const queries: Array<{
    nonce: string
    next: (frame: unknown) => void
    fail: () => void
    stop: () => void
  }> = []
  let state = { connectionCount: 1, isWebSocketConnected: true }
  let sync = () => {}
  const client = {
    connectionState: () => state,
    subscribeToConnectionState(callback: () => void) {
      sync = callback
      return () => {
        sync = () => {}
      }
    },
    onUpdate(
      _ref: unknown,
      { nonce }: { nonce: string },
      next: (value: unknown) => void,
      fail: () => void,
    ) {
      const stop = vi.fn()
      queries.push({ nonce, next, fail, stop })
      return stop
    },
  } as unknown as ConvexClient
  const paint = vi.fn<(frame: Graphic) => void>()
  const fade = vi.fn()
  const stop = play(client, 'synthetic', paint, fade)
  const update = (isWebSocketConnected: boolean, connectionCount: number) => {
    state = { isWebSocketConnected, connectionCount }
    sync()
  }
  return { queries, paint, fade, update, stop }
}

test('socket loss fades after two seconds and no previous callback can redraw', () => {
  const { queries, paint, fade, update, stop } = playback()
  try {
    expect(paint).toHaveBeenLastCalledWith({ kind: 'blank' })
    queries[0].next(played)
    update(false, 1)
    expect(fade).toHaveBeenLastCalledWith(true)
    expect(queries[0].stop).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1999)
    expect(paint).toHaveBeenLastCalledWith(played)
    update(false, 1)
    vi.advanceTimersByTime(1)
    queries[0].next(played)
    expect(paint).toHaveBeenLastCalledWith({ kind: 'blank' })
    update(true, 2)
    update(true, 2)
    expect(queries).toHaveLength(2)
    expect(queries[1].nonce).not.toBe(queries[0].nonce)
    queries[0].next(played)
    expect(paint).toHaveBeenLastCalledWith({ kind: 'blank' })
    queries[1].next({ kind: 'test' })
    queries[0].fail()
    vi.advanceTimersByTime(3000)
    expect(paint).toHaveBeenLastCalledWith({ kind: 'test' })
    queries[1].fail()
    expect(paint).toHaveBeenLastCalledWith({ kind: 'blank' })
  } finally {
    stop()
  }
  expect(vi.getTimerCount()).toBe(0)
})

test('quick reconnect, browser restoration and suspended timers require a fresh reply', () => {
  const { queries, paint, update, stop } = playback()
  try {
    queries[0].next(played)
    update(false, 1)
    update(true, 2)
    expect(paint).toHaveBeenLastCalledWith({ kind: 'blank' })
    queries[1].next(played)
    vi.advanceTimersByTime(2500)
    expect(paint).toHaveBeenLastCalledWith(played)
    window.dispatchEvent(
      new PageTransitionEvent('pagehide', { persisted: true }),
    )
    expect(paint).toHaveBeenLastCalledWith({ kind: 'blank' })
    window.dispatchEvent(
      new PageTransitionEvent('pageshow', { persisted: true }),
    )
    queries[2].next(played)
    vi.setSystemTime(Date.now() + 10000)
    vi.advanceTimersByTime(1000)
    expect(paint).toHaveBeenLastCalledWith({ kind: 'blank' })
    queries[3].next(played)
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    expect(paint).toHaveBeenLastCalledWith({ kind: 'blank' })
    expect(new Set(queries.map((q) => q.nonce)).size).toBe(5)
  } finally {
    stop()
  }
  queries.at(-1)!.next(played)
  expect(paint).toHaveBeenLastCalledWith({ kind: 'blank' })
})
