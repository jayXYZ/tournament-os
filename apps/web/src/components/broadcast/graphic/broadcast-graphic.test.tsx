// @vitest-environment jsdom
import { Profiler, act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { BroadcastGraphicView } from './broadcast-graphic'
import type { Graphic } from './broadcast-graphic'
import type { Root } from 'react-dom/client'

const common = {
  event: 'Spring Invitational',
  round: 'Round 4',
  table: 8,
  theme: { palette: 'mint' as const },
}
const match: Graphic = {
  ...common,
  kind: 'match',
  left: { name: 'Player A', life: -137, wins: 1 },
  right: { name: 'Player B', life: 214, wins: 2 },
  bestOf: 5,
  draws: 1,
}
let node: HTMLDivElement
let root: Root

function render(graphic: Graphic) {
  act(() => root.render(<BroadcastGraphicView graphic={graphic} />))
  return node.textContent
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers()
  node = document.createElement('div')
  root = createRoot(node)
})
afterEach(() => {
  act(() => root.unmount())
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

test('blank has no pixels and a test signal never reuses live labels', () => {
  render({ kind: 'blank' })
  expect(node.innerHTML).toBe('')
  expect(render(match)).toContain(common.event)
  expect(render({ kind: 'test' })).not.toContain(common.event)
  expect(node.textContent).toContain('Test signal')
  render({ kind: 'blank' })
  expect(node.innerHTML).toBe('')
})

test('keeps seat totals separate and hides missing logos', () => {
  const text = render({
    ...match,
    theme: { ...match.theme, logoUrl: '/missing' },
  })
  expect(text).toContain('Player A1 game won-137')
  expect(text).toContain('Player B2 games won214')
  expect(text).toContain('1 draw')
  expect(text).not.toContain('Round time')
  const logo = node.querySelector('img')!
  act(() => {
    logo.dispatchEvent(new Event('error'))
  })
  expect(logo.hidden).toBe(true)
})

test('ticks a running round only, recomputes on wake, and stops on blank', () => {
  const base = Date.now()
  const clock = { kind: 'running' as const, endsAt: base + 2_000 }
  expect(render({ ...match, clock })).toContain('0:02')
  act(() => {
    vi.advanceTimersByTime(3_000)
  })
  expect(node.textContent).toContain('+0:01')
  vi.setSystemTime(base + 67_000)
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
  expect(node.textContent).toContain('+1:05')
  render({ ...match, clock: { kind: 'paused', remainingMs: -65_000 } })
  act(() => {
    vi.advanceTimersByTime(3_000)
  })
  expect(node.textContent).toContain('+1:05')
  expect(vi.getTimerCount()).toBe(0)
  render({ ...match, clock })
  render({ kind: 'blank' })
  expect(vi.getTimerCount()).toBe(0)
})

test('official result replaces life and clock and never infers an award score', () => {
  const result = { ...common, kind: 'result' as const, left: 'A', right: 'B' }
  render({ kind: 'test' })
  const text = render({
    ...result,
    outcome: { kind: 'played', leftWins: 1, rightWins: 2, draws: 0 },
  })
  expect(text).toContain('Final1 – 2')
  expect(text).not.toContain('Round time')
  expect(node.querySelector('.pp-bug-life')).toBeNull()
  expect(render({ ...result, outcome: { kind: 'complete' } })).toContain(
    'Match complete',
  )
  expect(node.textContent).not.toContain('1 – 2')
})

test('a paused test pattern cannot lend its old timestamp to the first live frame', () => {
  const frames: Array<string | null> = []
  function capture(graphic: Graphic) {
    act(() =>
      root.render(
        <Profiler id="clock" onRender={() => frames.push(node.textContent)}>
          <BroadcastGraphicView graphic={graphic} />
        </Profiler>,
      ),
    )
  }
  capture({ kind: 'test' })
  frames.length = 0
  vi.setSystemTime(Date.now() + 600_000)
  capture({ ...match, clock: { kind: 'running', endsAt: Date.now() + 60_000 } })
  expect(frames[0]).toContain('Round time1:00')
})
