// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { DecklistEditor } from './decklist-editor'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'

const mutate = vi.hoisted(() => vi.fn())
vi.mock('convex/react', () => ({ useMutation: () => mutate }))
vi.mock('@tanstack/react-router', () => ({ useBlocker: vi.fn() }))
vi.mock('./card-search-input', () => ({
  CardSearchInput: ({
    onAdd,
  }: {
    onAdd: (name: string, quantity: number) => void
  }) => (
    <button className="add-card" onClick={() => onAdd('Island', 60)}>
      Add card
    </button>
  ),
}))
vi.mock('../player-access-shell', () => ({ PlayerPageEmpty: () => null }))

const tournamentId = 't1' as Id<'tournaments'>
const registrationId = 'r1' as Id<'tournamentRegistrations'>
let container: HTMLDivElement
let root: ReturnType<typeof createRoot>

beforeEach(() => {
  mutate.mockClear()
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
  vi.unstubAllGlobals()
})

function render(
  revision: number,
  name: string | null,
  submissionOpen: boolean,
  exception?: 'paper',
) {
  const decklist =
    name === null
      ? null
      : {
          tournamentId,
          registrationId,
          _id: 'd1' as Id<'tournamentDecklists'>,
          _creationTime: 1,
          updatedAt: revision,
          maindeck: [{ name, quantity: 60 }],
          sideboard: [],
        }
  act(() =>
    root.render(
      <DecklistEditor
        tournamentId={tournamentId}
        data={{
          registrationId,
          decklist,
          revision,
          submissionOpen,
          exception,
          deadline: undefined,
        }}
        onDirtyChange={() => {}}
      >
        {(editor, bar) => (
          <>
            {editor}
            {bar}
          </>
        )}
      </DecklistEditor>,
    ),
  )
}

test('a cutoff preserves the draft and a remote correction cannot be overwritten after rewind', () => {
  render(1, 'Island', true)
  act(() =>
    container
      .querySelector<HTMLButtonElement>('[aria-label="Add one Island"]')!
      .click(),
  )
  render(1, 'Island', false)
  expect(container.textContent).toContain('61')
  expect(container.textContent).not.toContain('Update decklist')
  render(2, 'Forest', true)
  expect(container.textContent).toContain('Island')
  expect(container.textContent).not.toContain('Keep my draft')
  expect(
    container.querySelector('footer button')?.hasAttribute('disabled'),
  ).toBe(true)
  act(() =>
    container
      .querySelector<HTMLButtonElement>('[role="alert"] button')!
      .click(),
  )
  expect(container.textContent).toContain('Forest')
  expect(container.textContent).not.toContain('Island')
  expect(mutate).not.toHaveBeenCalled()
  render(3, 'Mountain', false)
  expect(container.textContent).toContain('Mountain')
  expect(container.textContent).not.toContain('Forest')
})

test('reversing a paper receipt lets the player keep and submit their first draft', async () => {
  render(0, null, true)
  act(() => container.querySelector<HTMLButtonElement>('.add-card')!.click())
  render(1, null, false, 'paper')
  expect(container.textContent).not.toContain('Keep my draft')
  expect(container.textContent).toContain('Staff recorded a paper decklist.')
  render(2, null, true)
  expect(container.textContent).toContain('Keep my draft')
  act(() =>
    container
      .querySelector<HTMLButtonElement>('[role="alert"] button')!
      .click(),
  )
  await act(() =>
    container.querySelector<HTMLButtonElement>('footer button')!.click(),
  )
  expect(mutate).toHaveBeenCalledWith(
    expect.objectContaining({
      expectedRevision: 2,
      maindeck: [{ name: 'Island', quantity: 60 }],
    }),
  )
})
