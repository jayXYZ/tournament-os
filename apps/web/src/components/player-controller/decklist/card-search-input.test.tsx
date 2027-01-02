// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { fixtureCatalog } from '../../../../../../packages/shared/src/decklist.fixture'
import { CardSearchInput } from './card-search-input'
import { suggestCards } from './suggest-cards'

const { cards } = fixtureCatalog

test('ranks names that start with the query, then words that do, then the rest', () => {
  expect(suggestCards(cards, 'is')).toEqual([
    'Island',
    'Snow-Covered Island',
    'Screaming Nemesis',
    "This Town Ain't Big Enough",
  ])
  expect(suggestCards(cards, '  LIGHTNING   bolt ')).toEqual(['Lightning Bolt'])
  // Words match in any order, so skipped punctuation is fine.
  expect(suggestCards(cards, 'ajani pariah')).toEqual([
    'Ajani, Nacatl Pariah // Ajani, Nacatl Avenger',
  ])
  expect(suggestCards(cards, 'agadeems')).toEqual([
    "Agadeem's Awakening // Agadeem, the Undercrypt",
  ])
  expect(suggestCards(cards, 'abuelo’s')).toEqual(["Abuelo's Awakening"])
  expect(suggestCards(cards, 'i')).toEqual([])
  expect(suggestCards(cards, 'zzz')).toEqual([])
  const many = new Map(
    Array.from({ length: 50 }, (_, i) => [`card ${i}`, [`Card ${i}`, '', 4]]),
  ) as unknown as typeof cards
  expect(suggestCards(many, 'card')).toHaveLength(20)
})

test('an alias suggests its card once', () => {
  expect(suggestCards(cards, 'dain')).toEqual(['Dáin Ironfoot'])
  expect(suggestCards(cards, 'dáin')).toEqual(['Dáin Ironfoot'])
  expect(suggestCards(cards, 'treasure map')).toEqual([
    'Treasure Map // Treasure Cove',
  ])
})

let container: HTMLDivElement
let root: ReturnType<typeof createRoot>
const fetched = vi.fn()
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('fetch', fetched)
  Element.prototype.scrollIntoView = () => {}
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

test('the add bar takes typed names until the catalog arrives, then suggests without a request', () => {
  const onAdd = vi.fn()
  const show = (loaded: boolean) =>
    act(() =>
      root.render(
        <CardSearchInput
          board="maindeck"
          cards={loaded ? cards : undefined}
          onAdd={onAdd}
        />,
      ),
    )
  const input = () => container.querySelector('input')!
  const type = (value: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!.call(input(), value)
      input().dispatchEvent(new Event('input', { bubbles: true }))
    })
  const enter = () =>
    act(() => {
      input().dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
      )
    })
  const options = () =>
    Array.from(
      container.querySelectorAll('[role=option] > span:first-child'),
      (option) => option.textContent,
    )
  show(false)
  type('4 lightning')
  expect(options()).toEqual(['lightning'])
  show(true)
  expect(options()).toEqual(['Lightning Bolt'])
  enter()
  expect(onAdd).toHaveBeenLastCalledWith('Lightning Bolt', 4)
  type('Brand New Card')
  expect(options()).toEqual(['Brand New Card'])
  enter()
  expect(onAdd).toHaveBeenLastCalledWith('Brand New Card', 1)
  expect(fetched).not.toHaveBeenCalled()
})
