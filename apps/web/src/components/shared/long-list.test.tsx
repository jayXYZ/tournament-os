// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { LongList } from './long-list'

let container: HTMLDivElement
let root: ReturnType<typeof createRoot>
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  container = document.body.appendChild(document.createElement('div'))
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

const names = (count: number, from = 1) =>
  Array.from({ length: count }, (_, i) => `Player ${from + i}`)
const render = (items: Array<string>) =>
  act(() =>
    root.render(
      <LongList items={items} getKey={(name) => name} rowHeight={33}>
        {(name) => (
          <>
            <button>{name}</button>
            <button>Review {name}</button>
          </>
        )}
      </LongList>,
    ),
  )
const button = (text: string) =>
  [...container.querySelectorAll('button')].find(
    (node) => node.textContent === text,
  )!
const skipped = () =>
  container.querySelectorAll('[class*=content-visibility]').length

test('a list keeps its rows and focus as it crosses the size worth skipping', () => {
  render(names(100))
  const focused = button('Review Player 3')
  act(() => focused.focus())
  expect(skipped()).toBe(0)
  render(names(101))
  expect(skipped()).toBe(3)
  expect(document.activeElement).toBe(focused)
  render(names(100))
  expect(skipped()).toBe(0)
  expect(document.activeElement).toBe(focused)
})

test('a live update never replaces the row in use, wherever it lands', () => {
  const all = names(230)
  render(all)
  const opener = button('Review Player 50')
  act(() => opener.focus())
  for (const place of [0, 50, 49, 51, 229, 100, 99, 1, 150]) {
    const rest = all.filter((name) => name !== 'Player 50')
    const items = [...rest.slice(0, place), 'Player 50', ...rest.slice(place)]
    render(items)
    expect(document.activeElement).toBe(opener)
    const rows = [...container.querySelectorAll('[role=listitem]')]
    expect(rows.map((row) => row.querySelector('button')?.textContent)).toEqual(
      items,
    )
    expect(rows.map((row) => row.getAttribute('aria-posinset'))).toEqual(
      items.map((_, i) => String(i + 1)),
    )
    // Using another row, then this one again, starts from the new layout.
    act(() => button('Review Player 120').focus())
    act(() => opener.focus())
  }
})

test('a clicked row stays on the page for its dialog to return focus to', () => {
  render(names(120))
  const opener = button('Review Player 50')
  // WebKit sends a click without focus.
  act(() => opener.click())
  render(['New player', ...names(120)])
  expect(button('Review Player 50')).toBe(opener)
  expect(document.activeElement).toBe(document.body)
})

test('a removed row leaves focus alone', () => {
  render(names(60))
  act(() => button('Player 50').focus())
  render(names(49))
  expect(document.activeElement).toBe(document.body)
  render(names(60))
  expect(document.activeElement).toBe(document.body)
})

test('each row gives its place in the whole list', () => {
  render(names(120))
  const rows = container.querySelectorAll('[role=listitem]')
  expect(rows).toHaveLength(120)
  expect(rows[119].getAttribute('aria-posinset')).toBe('120')
  expect(rows[119].getAttribute('aria-setsize')).toBe('120')
})
