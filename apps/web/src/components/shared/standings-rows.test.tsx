// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { StandingsRows } from './standings-rows'
import type { StandingsRowData } from './standings-rows'

function row(rank: number): StandingsRowData {
  return {
    rank,
    name: 'Player ' + rank,
    matchPoints: 1,
    matchWins: 0,
    matchLosses: 0,
    matchDraws: 1,
    opponentMatchWinPct: 0.5,
    gameWinPct: 0.5,
    opponentGameWinPct: 0.5,
    playoffStatus: 'not_started',
    registrationStatus: 'active',
    eliminatedInRoundNumber: null,
  }
}

test('standings keep one tab stop and leave browser shortcuts alone', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  const render = (...ranks: Array<number>) =>
    act(() => root.render(<StandingsRows rows={ranks.map(row)} />))
  const press = (key: string, options?: KeyboardEventInit) => {
    const event = new KeyboardEvent('keydown', {
      key,
      bubbles: true,
      cancelable: true,
      ...options,
    })
    act(() => {
      document.activeElement?.dispatchEvent(event)
    })
    return event.defaultPrevented
  }
  const tabStops = () => [...container.querySelectorAll('button[tabindex="0"]')]
  try {
    render(1, 2, 3)
    const [first, second, last] = container.querySelectorAll('button')
    for (const button of [first, second, last]) button.scrollIntoView = vi.fn()
    expect(tabStops()).toEqual([first])
    act(() => first.focus())
    expect(press('End', { ctrlKey: true })).toBe(false)
    expect(press('ArrowDown', { altKey: true })).toBe(false)
    expect(press('Tab')).toBe(false)
    expect(document.activeElement).toBe(first)
    expect(press('PageDown', { shiftKey: true })).toBe(false)
    expect(press('PageDown')).toBe(true)
    expect(document.activeElement).toBe(last)
    expect(press('PageUp')).toBe(true)
    expect(document.activeElement).toBe(first)
    expect(press('End')).toBe(true)
    expect(document.activeElement).toBe(last)
    expect(tabStops()).toEqual([last])
    act(() => last.click())
    render(1, 2, 3)
    expect(document.activeElement).toBe(last)
    expect(last.getAttribute('aria-expanded')).toBe('true')
    render(1, 2)
    expect(document.activeElement).toBe(second)
    expect(tabStops()).toEqual([second])
    press('ArrowUp')
    expect(document.activeElement).toBe(first)
    expect(tabStops()).toEqual([first])
  } finally {
    act(() => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
  }
})
