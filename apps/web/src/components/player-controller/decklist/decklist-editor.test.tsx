// @vitest-environment jsdom
import { checkDecklist } from '@paper-pairings/shared/decklist-legality'
import { reviewAfter } from '@paper-pairings/shared/decklist-coverage'
import { ConvexError } from 'convex/values'

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { fixtureCatalog } from '../../../../../../packages/shared/src/decklist.fixture'
import { LocalDeckPreview } from './paste-list'
import { DecklistEditor } from './decklist-editor'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import { DropdownMenu } from '@/components/ui/dropdown-menu'

const { mutate, catalog, pages, previous } = vi.hoisted(() => ({
  mutate: vi.fn(),
  catalog: vi.fn(),
  pages: vi.fn(),
  previous: vi.fn(),
}))
vi.mock('convex/react', () => ({
  useMutation: () => mutate,
  useConvexAuth: () => ({ isAuthenticated: true }),
  usePaginatedQuery: pages,
  useQuery: previous,
}))
vi.mock(import('@paper-pairings/core'), async (original) => ({
  ...(await original()),
  useCardCatalog: catalog,
}))
vi.mock(import('@tanstack/react-router'), async (original) => ({
  ...(await original()),
  useBlocker: vi.fn(),
}))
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
vi.mock(import('@/components/ui/dropdown-menu'), async (original) => {
  const menu = await original()
  return { ...menu, DropdownMenu: vi.fn(menu.DropdownMenu) }
})
vi.mock('../player-access-shell', () => ({ PlayerPageEmpty: () => null }))

const tournamentId = 't1' as Id<'tournaments'>
const registrationId = 'r1' as Id<'tournamentRegistrations'>
let container: HTMLDivElement
let root: ReturnType<typeof createRoot>

beforeEach(() => {
  vi.useFakeTimers({
    now: new Date(fixtureCatalog.updatedAt + 60000),
    toFake: ['Date'],
  })
  mutate.mockReset()
  catalog.mockReturnValue(fixtureCatalog)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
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
        fixtureCatalog,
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
          dataVersion: fixtureCatalog.version,
          check,
          registrationId,
          decklist,
          revision,
          submissionOpen,
          exception,
          deadline: undefined,
          timeZone: 'UTC',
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
  const input = container.querySelector('textarea')!
  expect(input.getAttribute('aria-invalid')).toBe('true')
  expect(
    document.getElementById(input.getAttribute('aria-describedby')!)
      ?.textContent,
  ).toContain('Line 2')
  click('Replace draft')
  expect(container.querySelector('textarea')).not.toBeNull()
  paste('60 Mountain')
  expect(input.getAttribute('aria-invalid')).toBe('false')
  expect(input.hasAttribute('aria-describedby')).toBe(false)
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
  click('Replace draft')
  expect(confirm).toHaveBeenCalledOnce()
  click('Cancel')
  expect(container.textContent).toContain('Island')
  expect(container.textContent).not.toContain('Mountain')
  expect(mutate).not.toHaveBeenCalled()
})

test('choosing a corrected deck requires an explicit replacement, then rechecks and retains rejected edits', async () => {
  const companion = 'Keruga, the Macrosage'
  const source = {
    deckName: 'Travel deck',
    corrected: true,
    maindeck: [{ name: 'Forest', quantity: 60 }],
    companion,
    sideboard: [
      { name: 'Badgermole Cub', quantity: 1 },
      { name: companion, quantity: 2 },
    ],
  }
  pages.mockReturnValue({
    results: [
      {
        registrationId: 'prior',
        deckName: source.deckName,
        tournamentName: 'Winter Cup',
        format: 'modern',
        timeZone: 'UTC',
        startDate: 1,
      },
    ],
    status: 'Exhausted',
  })
  previous.mockImplementation((_, args) =>
    args === 'skip' ? undefined : source,
  )
  render(3, 'Island', true)
  act(() =>
    container
      .querySelector<HTMLButtonElement>('[aria-label="Add one Island"]')!
      .click(),
  )
  function choose() {
    click('Use a previous decklist')
    const choice = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent.includes('Winter Cup'),
    )!
    act(() => choice.click())
    expect(container.textContent).toContain('Includes staff corrections')
    expect(container.textContent).toContain('including unsaved edits')
  }
  choose()
  expect(previous).toHaveBeenLastCalledWith(expect.anything(), {
    destinationId: registrationId,
    sourceId: 'prior',
    now: Date.now(),
  })
  click('Cancel')
  expect(document.activeElement?.textContent).toBe('Use a previous decklist')
  expect(container.textContent).toContain('61')
  expect(container.textContent).not.toContain('Forest')
  choose()
  click('Replace draft')
  expect(document.activeElement?.textContent).toBe('Use a previous decklist')
  expect(mutate).not.toHaveBeenCalled()
  expect(container.querySelector('select')?.value).toBe(companion)
  expect(container.textContent).toContain('mana value 3')
  expect(container.textContent).toContain('Draft · Illegal')
  expect(container.textContent).toContain('Forest')
  mutate.mockRejectedValueOnce(
    new ConvexError({
      code: 'DECKLIST_REFUSED',
      status: 'illegal',
      rules: ['banned'],
    }),
  )
  const submit = () =>
    act(() =>
      container.querySelector<HTMLButtonElement>('footer button')!.click(),
    )
  await submit()
  expect(container.textContent).toContain('Your draft is still here')
  expect(mutate.mock.calls[0][0]).toEqual({
    expectedRevision: 3,
    expectedRegistrationId: registrationId,
    tournamentId,
    deckName: source.deckName,
    maindeck: source.maindeck,
    sideboard: source.sideboard,
    companion,
  })
  act(() =>
    container
      .querySelector<HTMLButtonElement>('[aria-label="Add one Forest"]')!
      .click(),
  )
  expect(source.maindeck[0].quantity).toBe(60)
  expect(container.querySelector('select')?.value).toBe(companion)
  render(3, 'Island', true, undefined, false)
  expect(container.textContent).toContain('Manual review')
  const select = container.querySelector('select')!
  act(() => {
    select.value = ''
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await submit()
  expect(mutate.mock.calls[1][0].companion).toBeUndefined()
  expect(mutate.mock.calls[1][0].sideboard).toEqual(source.sideboard)
  expect(mutate.mock.calls[1][0].maindeck).toEqual([
    { name: 'Forest', quantity: 61 },
  ])
})

test('losing access to a selected source leaves an unsaved pasted declaration intact', () => {
  const companion = 'Keruga, the Macrosage'
  pages.mockReturnValue({
    results: [
      {
        registrationId: 'old',
        tournamentName: 'Earlier event',
        format: 'modern',
        startDate: 1,
        timeZone: 'UTC',
      },
    ],
    status: 'Exhausted',
  })
  previous.mockReturnValue({
    maindeck: [{ name: 'Forest', quantity: 60 }],
    sideboard: [],
  })
  render(0, null, true)
  click('Paste list')
  paste(`Companion
1 ${companion}
Deck
60 Island`)
  click('Replace draft')
  click('Use a previous decklist')
  act(() =>
    Array.from(container.querySelectorAll('button'))
      .find((b) => b.textContent.includes('Earlier event'))!
      .click(),
  )
  expect(container.textContent).toContain('Replace draft')
  previous.mockReturnValue(null)
  render(0, null, true)
  expect(container.textContent).toContain('This decklist is unavailable.')
  expect(container.textContent).not.toContain('Replace draft')
  click('Cancel')
  expect(container.querySelector('select')?.value).toBe(companion)
  expect(container.textContent).toContain('Island')
  expect(mutate).not.toHaveBeenCalled()
})

test('reuse is unavailable during paste, after cutoff and while resolving a stale draft', () => {
  render(0, null, true)
  click('Paste list')
  paste('60 Forest')
  expect(container.textContent).not.toContain('Use a previous decklist')
  click('Replace draft')
  render(0, null, false)
  expect(container.textContent).not.toContain('Use a previous decklist')
  render(1, 'Island', true)
  expect(container.textContent).not.toContain('Use a previous decklist')
  expect(container.textContent).toContain('Forest')
})

test('look past empty pages, forget a withdrawn selection and discard a copy without submitting', () => {
  const loadMore = vi.fn()
  pages.mockReturnValue({ results: [], status: 'CanLoadMore', loadMore })
  previous.mockReturnValue({
    maindeck: [{ name: 'Forest', quantity: 60 }],
    sideboard: [],
  })
  render(1, 'Island', true)
  click('Use a previous decklist')
  expect(loadMore).toHaveBeenCalledWith(25)
  expect(container.textContent).not.toContain('No previous submissions.')
  const result = {
    results: [
      {
        registrationId: 'earlier',
        tournamentName: 'Earlier cup',
        format: 'modern',
        startDate: 1,
        timeZone: 'UTC',
      },
    ],
    status: 'Exhausted',
  }
  function choose() {
    pages.mockReturnValue(result)
    render(1, 'Island', true)
    expect(container.textContent).not.toContain('Copy to draft')
    const button = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent.includes('Earlier cup · Modern'),
    )!
    act(() => button.click())
    expect(container.textContent).toContain('Copy to draft')
  }
  choose()
  pages.mockReturnValue({ results: [], status: 'Exhausted' })
  render(1, 'Island', true)
  expect(container.textContent).toContain('No previous submissions.')
  choose()
  click('Copy to draft')
  expect(container.textContent).toContain('Forest')
  click('Discard copied draft')
  expect(container.textContent).toContain('Island')
  expect(container.textContent).not.toContain('Forest')
  expect(container.textContent).toContain('On file')
  expect(mutate).not.toHaveBeenCalled()
})

test('same-day choices show the event time and distinguish simultaneous unnamed decks', () => {
  const event = {
    tournamentName: 'Monthly Cup',
    format: 'modern',
    timeZone: 'America/New_York',
    startDate: Date.parse('2026-12-12T14:00:00Z'),
  }
  pages.mockReturnValue({
    results: [
      { ...event, registrationId: 'abcdefgh-one' },
      { ...event, registrationId: 'ijklmnop-two' },
      {
        ...event,
        registrationId: 'qrstuvwx-three',
        startDate: event.startDate + 3600000,
      },
    ],
    status: 'Exhausted',
  })
  previous.mockReturnValue(null)
  render(0, null, true)
  click('Use a previous decklist')
  const choices = Array.from(container.querySelectorAll('button')).filter((b) =>
    b.textContent.includes('Monthly Cup'),
  )
  expect(choices).toHaveLength(3)
  expect(choices[0].textContent).toContain('#abcdefgh')
  expect(choices[1].textContent).toContain('#ijklmnop')
  expect(choices[2].textContent).not.toContain('#')
  act(() => choices[1].click())
  expect(previous).toHaveBeenLastCalledWith(
    expect.anything(),
    expect.objectContaining({ sourceId: 'ijklmnop-two' }),
  )
})

test('a copy matching the saved cards still starts a new draft and respects a later correction', () => {
  pages.mockReturnValue({
    results: [
      {
        registrationId: 'previous',
        tournamentName: 'Last event',
        format: 'modern',
        timeZone: 'UTC',
        startDate: 1,
      },
    ],
    status: 'Exhausted',
  })
  previous.mockImplementation((_, args) =>
    args === 'skip'
      ? undefined
      : {
          maindeck: [{ name: 'Island', quantity: 60 }],
          sideboard: [],
        },
  )
  render(1, 'Island', true)
  click('Use a previous decklist')
  act(() =>
    Array.from(container.querySelectorAll('button'))
      .find((b) => b.textContent.includes('Last event'))!
      .click(),
  )
  expect(container.textContent).not.toContain('including unsaved edits')
  expect(container.textContent).toContain(
    'Submitting it will replace your list on file.',
  )
  click('Copy to draft')
  expect(container.textContent).toContain('Draft · Legal')
  expect(
    container.querySelector<HTMLButtonElement>('footer button')!.disabled,
  ).toBe(false)
  render(2, 'Forest', true)
  expect(container.textContent).toContain('Island')
  expect(
    container.querySelector<HTMLButtonElement>('footer button')!.disabled,
  ).toBe(true)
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
test('editing one card, or the deck name, re-renders no other card', () => {
  render(1, 'Island', true)
  click('Add banned')
  // One menu per card.
  const rows = vi.mocked(DropdownMenu).mockClear()
  act(() =>
    container
      .querySelector<HTMLButtonElement>(
        '[aria-label="Add one Badgermole Cub"]',
      )!
      .click(),
  )
  expect(container.textContent).toContain('62 main')
  expect(rows).toHaveBeenCalledOnce()
  rows.mockClear()
  const deckName = container.querySelector<HTMLInputElement>(
    'input[placeholder^="Optional"]',
  )!
  act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(deckName, 'Cubs')
    deckName.dispatchEvent(new Event('input', { bubbles: true }))
  })
  expect(deckName.value).toBe('Cubs')
  expect(rows).not.toHaveBeenCalled()
})

test('manual entry preserves the draft after a confirmed ban', async () => {
  render(1, 'Island', true)
  click('Add banned')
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
  await act(() =>
    container.querySelector<HTMLButtonElement>('footer button')!.click(),
  )
  expect(container.textContent).toContain('Submission blocked')
  expect(container.textContent).toContain('Unsaved changes')
  expect(mutate.mock.calls[0][0].expectedRevision).toBe(1)
  expect(mutate.mock.calls[0][0]).not.toHaveProperty('enforceDecklistLegality')
})

test.each(['failure', 'age'])(
  'a refusal clears when the same release enters review due to %s',
  async (reason) => {
    render(1, 'Island', true)
    click('Add banned')
    mutate.mockRejectedValueOnce(
      new ConvexError({
        code: 'DECKLIST_REFUSED',
        status: 'illegal',
        rules: ['banned'],
      }),
    )
    await act(() =>
      container.querySelector<HTMLButtonElement>('footer button')!.click(),
    )
    expect(container.textContent).toContain('Submission blocked')
    if (reason === 'age') {
      vi.setSystemTime(fixtureCatalog.updatedAt + reviewAfter + 60000)
      act(() => {
        window.dispatchEvent(new Event('focus'))
      })
    } else {
      catalog.mockReturnValue({ ...fixtureCatalog, delayed: true })
      render(1, 'Island', true)
    }
    expect(container.textContent).toContain('Card updates are delayed')
    expect(container.textContent).not.toContain('Submission blocked')
    expect(container.textContent).toContain('Badgermole Cub')
    expect(container.textContent).toContain('Unsaved changes')
  },
)

test('free format preview is local and cannot submit', () => {
  act(() => root.render(<LocalDeckPreview />))
  click('Check a decklist for free')
  paste('59 Island\n1 Badgermole Cub')
  expect(container.textContent).toContain('is banned in this format')
  const select = container.querySelector('select')!
  act(() => {
    select.value = 'modern'
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
  expect(container.textContent).toContain('modern · legal')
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

test('a declaration can change or clear without changing sideboard totals or preserving stale paste', async () => {
  render(0, null, true)
  click('Paste list')
  const name = 'Keruga, the Macrosage'
  const source = `Companion\n1 ${name}\nDeck\n60 Island\nSideboard\n1 ${name}\n1 Mystery`
  paste(source)
  expect(container.textContent).toContain('1 declared Companion')
  click('Replace draft')
  expect(container.textContent).toContain('outside this format')
  const select = container.querySelector('select')!
  expect(select.value).toBe(name)
  const choose = (value: string) =>
    act(() => {
      select.value = value
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
  choose('')
  expect(container.textContent).not.toContain('Staff must verify')
  choose('Mystery')
  expect(container.textContent).toContain('Declared Companion · Mystery')
  await act(() => click('Submit decklist'))
  expect(mutate.mock.calls[0][0]).toMatchObject({
    companion: 'Mystery',
    sideboard: [
      { name, quantity: 1 },
      { name: 'Mystery', quantity: 1 },
    ],
  })
  expect(mutate.mock.calls[0][0].rawText).toBeUndefined()
})

test('staff can correct only the declaration after reviewing the starting deck restriction', async () => {
  const name = 'Keruga, the Macrosage'
  const boards = {
    maindeck: [{ name: 'Island', quantity: 60 }],
    sideboard: [{ name, quantity: 1 }],
    companion: name,
  }
  const policy = { format: 'modern' as const, enforceDecklistLegality: true }
  const check = checkDecklist(boards, policy, 2, Date.now(), fixtureCatalog)
  act(() =>
    root.render(
      <DecklistEditor
        tournamentId={tournamentId}
        staff={{ registrationId, editable: true }}
        data={{
          ...policy,
          registrationId,
          revision: 2,
          timeZone: 'UTC',
          exception: undefined,
          deadline: undefined,
          submissionOpen: false,
          check,
          dataVersion: fixtureCatalog.version,
          decklist: {
            ...boards,
            tournamentId,
            registrationId,
            _id: 'd1' as Id<'tournamentDecklists'>,
            _creationTime: 1,
            updatedAt: 2,
            verdict: check,
          },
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
  expect(container.textContent).not.toContain('Use a previous decklist')
  expect(container.textContent).toContain('mana value 3')
  expect(container.textContent).toContain('Unable to verify')
  const select = container.querySelector('select')!
  expect(select.value).toBe(name)
  act(() => {
    select.value = ''
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
  expect(container.textContent).toContain('Draft · Legal')
  click('Save correction')
  expect(mutate).not.toHaveBeenCalled()
  const reason = container.querySelector('input')!
  act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(reason, 'Ordinary sideboard copy')
    reason.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(() => click('Save correction'))
  expect(mutate).toHaveBeenCalledWith({
    registrationId,
    expectedRevision: 2,
    maindeck: boards.maindeck,
    sideboard: boards.sideboard,
    reason: 'Ordinary sideboard copy',
  })
})
