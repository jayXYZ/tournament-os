// @vitest-environment jsdom
import {
  checkDecklist,
  standardVersion,
} from '@paper-pairings/shared/decklist-legality'
import { ConvexError } from 'convex/values'

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { LocalStandardPreview } from './paste-list'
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
    <>
      <button className="add-card" onClick={() => onAdd('Island', 60)}>
        Add card
      </button>
      <button className="add-banned" onClick={() => onAdd('Badgermole Cub', 1)}>
        Add banned
      </button>
    </>
  ),
}))
vi.mock('../player-access-shell', () => ({ PlayerPageEmpty: () => null }))

const tournamentId = 't1' as Id<'tournaments'>
const registrationId = 'r1' as Id<'tournamentRegistrations'>
let container: HTMLDivElement
let root: ReturnType<typeof createRoot>

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-13T00:00:00Z'), toFake: ['Date'] })
  mutate.mockReset()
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
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function render(
  revision: number,
  name: string | null,
  submissionOpen: boolean,
  exception?: 'paper',
  enforceDecklistLegality = true,
) {
  const policy = { format: 'standard' as const, enforceDecklistLegality }
  const check = name
    ? checkDecklist(
        { maindeck: [{ name, quantity: 60 }], sideboard: [] },
        policy,
        revision,
        Date.now(),
      )
    : null
  const decklist =
    name === null
      ? null
      : {
          tournamentId,
          registrationId,
          _id: 'd1' as Id<'tournamentDecklists'>,
          _creationTime: 1,
          updatedAt: revision,
          verdict: check!,
          maindeck: [{ name, quantity: 60 }],
          sideboard: [],
        }
  act(() =>
    root.render(
      <DecklistEditor
        tournamentId={tournamentId}
        data={{
          ...policy,
          dataVersion: standardVersion,
          check,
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

function click(text: string) {
  act(() =>
    Array.from(container.querySelectorAll('button'))
      .find((button) => button.textContent === text)!
      .click(),
  )
}
function paste(text: string) {
  const input = container.querySelector('textarea')!
  act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      'value',
    )!.set!.call(input, text)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
test('preview, cancel and declined replacement preserve existing cards without saving', () => {
  render(1, 'Island', true)
  click('Paste list')
  paste('4 Island\nUnknown header\nSideboard\n1 Plains')
  expect(container.textContent).toContain('Line 2')
  click('Replace draft')
  expect(container.querySelector('textarea')).not.toBeNull()
  paste('60 Mountain')
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
  click('Replace draft')
  expect(confirm).toHaveBeenCalledOnce()
  click('Cancel')
  expect(container.textContent).toContain('Island')
  expect(container.textContent).not.toContain('Mountain')
  expect(mutate).not.toHaveBeenCalled()
})

test('a banned paste survives refusal, shows manual review after a settings change and drops source on edits', async () => {
  render(0, null, true)
  click('Paste list')
  const source = '59 Island\n1 Badgermole Cub (TLA) 167'
  paste(source)
  click('Replace draft')
  expect(mutate).not.toHaveBeenCalled()
  expect(container.textContent).toContain(
    'Badgermole Cub (1 main, 0 side) is banned',
  )
  mutate.mockRejectedValueOnce(
    new ConvexError({
      code: 'DECKLIST_REFUSED',
      status: 'illegal',
      rules: ['banned'],
    }),
  )
  const submit = () =>
    act(() => {
      container.querySelector<HTMLButtonElement>('footer button')!.click()
    })
  await submit()
  expect(mutate.mock.calls[0][0].rawText).toBe(source)
  expect(container.textContent).toContain('Your draft is still here')
  render(0, null, true, undefined, false)
  expect(container.textContent).toContain('Manual review')
  act(() =>
    container
      .querySelector<HTMLButtonElement>('[aria-label="Add one Island"]')!
      .click(),
  )
  await submit()
  expect(mutate.mock.calls[1][0].rawText).toBeUndefined()
  expect(mutate.mock.calls[1][0].expectedRevision).toBe(0)
  expect(mutate.mock.calls[1][0].maindeck[1].name).toBe('Badgermole Cub')
})
test('manual entry shows a ban and preserves the draft if the server can no longer verify', async () => {
  render(1, 'Island', true)
  click('Add banned')
  expect(container.textContent).toContain(
    'Badgermole Cub (1 main, 0 side) is banned',
  )
  mutate.mockRejectedValueOnce(
    new ConvexError({
      code: 'DECKLIST_REFUSED',
      status: 'unverified',
      rules: ['expired'],
    }),
  )
  await act(() =>
    container.querySelector<HTMLButtonElement>('footer button')!.click(),
  )
  expect(container.textContent).toContain('Retry or contact staff')
  expect(container.textContent).toContain('Unsaved changes')
  expect(mutate.mock.calls[0][0].expectedRevision).toBe(1)
  expect(mutate.mock.calls[0][0]).not.toHaveProperty('enforceDecklistLegality')
})

test('free Standard preview is local and cannot submit', () => {
  act(() => root.render(<LocalStandardPreview />))
  click('Check a Standard list for free')
  paste('59 Island\n1 Badgermole Cub')
  expect(container.textContent).toContain('is banned in Standard')
  expect(container.textContent).not.toContain('Replace draft')
  expect(mutate).not.toHaveBeenCalled()
})

test('remote corrections do not relabel the boards behind an open paste', () => {
  render(1, 'Island', true)
  click('Paste list')
  paste('60 Mountain')
  render(2, 'Badgermole Cub', true)
  expect(container.textContent).toContain('Draft · Legal')
  expect(container.textContent).not.toContain('On file · Illegal')
  expect(container.textContent).toContain('record changed')
  expect(container.querySelector('textarea')?.value).toBe('60 Mountain')
})
