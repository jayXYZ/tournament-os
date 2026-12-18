// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, test, vi } from 'vitest'
import { ConvexError } from 'convex/values'
import { EntrantImportDialog } from './entrant-import-dialog'
import { RegistrationsView } from './registrations-view'
import type {
  Doc,
  Id,
} from '@paper-pairings/backend/convex/_generated/dataModel'

const { query, confirmImport } = vi.hoisted(() => ({
  query: vi.fn(),
  confirmImport: vi.fn(),
}))
vi.mock('convex/react', () => ({
  useQuery: (_ref: unknown, args: unknown) => (args === 'skip' ? undefined : 3),
  usePaginatedQuery: () => ({ status: 'Exhausted', results: [] }),
  useConvex: () => ({ query }),
  useMutation: () => confirmImport,
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn() } }))
const tournamentId = 'event' as Id<'tournaments'>
const csv = 'name,email\nAda,\nAda,'
const review = {
  token: 'reviewed',
  checkIn: true,
  seatsRemaining: 3,
  late: null,
  rows: [
    { line: 2, name: 'Ada', email: '', status: 'ready', detail: '' },
    {
      line: 3,
      name: 'Ada',
      email: '',
      status: 'duplicate',
      detail: 'Matches line 2.',
    },
  ],
}
let root: ReturnType<typeof createRoot>
afterEach(async () => {
  await act(() => root.unmount())
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})
function button(label: string) {
  const found = Array.from(document.querySelectorAll('button')).find(
    (b) => b.textContent.trim() === label,
  )
  if (!found) throw new Error(`Missing button ${label}`)
  return found
}
async function open(inProgress = false) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  root = createRoot(document.body.appendChild(document.createElement('div')))
  await act(() =>
    root.render(
      <EntrantImportDialog
        tournamentId={tournamentId}
        mode={inProgress ? 'late' : 'registration'}
      />,
    ),
  )
  await act(() => button('Import CSV').click())
  expect(
    document.querySelector('[role="dialog"][data-sentry-block]'),
  ).toBeTruthy()
  expect(document.querySelector('a[download]')?.getAttribute('href')).toBe(
    '/entrants.csv',
  )
}
async function choose(contents: string) {
  const input = document.querySelector<HTMLInputElement>('input[type=file]')!
  const file = new File([contents], 'synthetic.csv')
  Object.defineProperty(file, 'arrayBuffer', {
    value: () => Promise.resolve(new TextEncoder().encode(contents).buffer),
  })
  Object.defineProperty(input, 'files', { value: [file], configurable: true })
  await act(() => {
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
}
async function click(label: string) {
  await act(() => button(label).click())
}
test('correct a file, review skipped duplicates, re-preview a stale result and confirm only the reviewed CSV', async () => {
  await open()
  const invalid = csv + '\n,'
  query
    .mockResolvedValueOnce({
      ...review,
      rows: [
        ...review.rows,
        {
          line: 4,
          name: '',
          email: '',
          status: 'error',
          detail: 'Enter a name or email.',
        },
      ],
    })
    .mockResolvedValue(review)
  await choose(invalid)
  await click('Preview CSV')
  expect(document.body.textContent).toContain('1 ready · 1 duplicate · 1 error')
  expect(document.body.textContent).toContain('Line 4')
  expect(document.body.textContent).toContain('Enter a name or email.')
  expect(button('Confirm import (1)').disabled).toBe(true)
  await choose(csv)
  expect(document.body.textContent).not.toContain('Line 4')
  await click('Preview CSV')
  expect(query).toHaveBeenLastCalledWith(expect.anything(), {
    tournamentId,
    csv,
  })
  expect(document.body.textContent).toContain('Matches line 2.')
  expect(document.body.textContent).toContain('await check-in')
  expect(confirmImport).not.toHaveBeenCalled()
  confirmImport
    .mockRejectedValueOnce(new ConvexError('The preview changed.'))
    .mockResolvedValueOnce(1)
  await click('Confirm import (1)')
  expect(document.querySelector('[role=alert]')?.textContent).toContain(
    'preview changed',
  )
  query.mockResolvedValueOnce({ ...review, token: 'updated' })
  await click('Preview CSV')
  await click('Confirm import (1)')
  expect(confirmImport).toHaveBeenLastCalledWith({
    tournamentId,
    csv,
    token: 'updated',
  })
  expect(document.querySelector('[role=dialog]')).toBeNull()
})

test('late entry requires explicit loss confirmation and a reason', async () => {
  await open(true)
  query.mockResolvedValueOnce({
    ...review,
    late: { gameLossesPerRound: 2, rounds: [{ state: 'held' }] },
  })
  await choose(csv)
  await click('Preview CSV')
  expect(document.body.textContent).toContain('play from round 2')
  expect(document.body.textContent).toContain('Round 1 (held) · 0–2')
  const label = 'Confirm losses and import (1)'
  expect(button(label).disabled).toBe(true)
  const input = document.querySelector<HTMLInputElement>('#import-reason')!
  await act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )?.set?.call(input, ' Train delay ')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  confirmImport.mockResolvedValueOnce(1)
  await click(label)
  expect(confirmImport).toHaveBeenCalledWith({
    tournamentId,
    csv,
    token: 'reviewed',
    reason: 'Train delay',
  })
})

test('a late response cannot restore the preview after reopening the file picker', async () => {
  await open()
  let finish!: (value: typeof review) => void
  const pending = new Promise<typeof review>((resolve) => {
    finish = resolve
  })
  query.mockReturnValueOnce(pending)
  await choose(csv)
  await click('Preview CSV')
  expect(query).toHaveBeenCalledOnce()
  await act(() =>
    document.querySelector<HTMLInputElement>('input[type=file]')!.click(),
  )
  await act(async () => {
    finish(review)
    await pending
  })
  expect(button('Preview CSV').disabled).toBe(true)
  expect(document.body.textContent).not.toContain('Confirm import')
  expect(confirmImport).not.toHaveBeenCalled()
})

test('a standalone roster imports without competition controls and discards an open review on closure', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  root = createRoot(document.body.appendChild(document.createElement('div')))
  const show = (lifecycle: Doc<'tournaments'>['lifecycle']) =>
    act(() =>
      root.render(
        <RegistrationsView
          tournament={
            {
              _id: tournamentId,
              format: 'registration only',
              lifecycle,
            } as Doc<'tournaments'>
          }
          filter="awaiting_check_in"
          setFilter={vi.fn()}
        />,
      ),
    )
  await show('setup')
  expect(document.body.textContent).not.toMatch(
    /Import CSV|Download confirmed roster/,
  )
  await show('registration')
  await click('Import CSV')
  expect(document.body.textContent).toContain('Roster downloads omit emails')
  query.mockResolvedValue({ ...review, checkIn: false })
  await choose(csv)
  await click('Preview CSV')
  expect(document.body.textContent).not.toMatch(
    /late entry|decklist|check-in|match loss|entry fee|starting table|pairings/i,
  )
  confirmImport.mockResolvedValueOnce(1)
  await click('Confirm import (1)')
  expect(confirmImport).toHaveBeenCalledExactlyOnceWith({
    tournamentId,
    csv,
    token: 'reviewed',
  })
  await click('Import CSV')
  await choose(csv)
  await click('Preview CSV')
  expect(button('Confirm import (1)').disabled).toBe(false)
  await show('completed')
  expect(document.querySelector('[role=dialog]')).toBeNull()
  expect(document.body.textContent).not.toMatch(
    /Import CSV|Confirm import|Enroll player|Add guest|Invite by email/,
  )
  expect(document.body.textContent).toContain('Download confirmed roster')
  await show('cancelled')
  expect(document.body.textContent).not.toMatch(
    /Import CSV|Download confirmed roster/,
  )
  expect(confirmImport).toHaveBeenCalledTimes(1)
})
