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

test('focus follows a row that a live update moves to another group', () => {
  render(names(60))
  act(() => button('Review Player 50').focus())
  render(['New player', ...names(60)])
  expect(document.activeElement).toBe(button('Review Player 50'))
  render(names(60))
  expect(document.activeElement).toBe(button('Review Player 50'))
})

test('an update does not take focus back after the reader has left the list', () => {
  render(names(60))
  act(() => button('Player 50').focus())
  act(() => button('Player 50').blur())
  render(['New player', ...names(60)])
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
