// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, test, vi } from 'vitest'
import { ConvexError } from 'convex/values'
import { unmountDialogRoot } from '../../../test/unmount-dialog-root'
import { EntrantImportDialog } from './entrant-import-dialog'
import { RegistrationsView } from './registrations-view'
import type {
  Doc,
  Id,
} from '@paper-pairings/backend/convex/_generated/dataModel'
import type { ManagedTournament } from '@/components/organizer-workspace/managed-event'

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
  await unmountDialogRoot(root)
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
async function open(
  inProgress = false,
  fields?: Doc<'tournaments'>['registrationFields'],
) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  root = createRoot(document.body.appendChild(document.createElement('div')))
  await act(() =>
    root.render(
      <EntrantImportDialog
        tournamentId={tournamentId}
        mode={inProgress ? 'late' : 'registration'}
        fields={fields}
      />,
    ),
  )
  await act(() => button('Import CSV').click())
  expect(
    document.querySelector('[role="dialog"][data-sentry-block]'),
  ).toBeTruthy()
  const href = document.querySelector('a[download]')?.getAttribute('href')
  if (fields)
    expect(decodeURIComponent(href ?? '')).toBe(
      'data:text/csv;charset=utf-8,name,email,publisher_id,eligibility\r\n',
    )
  else expect(href).toBe('/entrants.csv')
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
  await enterReason()
  confirmImport.mockResolvedValueOnce(1)
  await click(label)
  expect(confirmImport).toHaveBeenCalledWith({
    tournamentId,
    csv,
    token: 'reviewed',
    reason: 'Train delay',
  })
})

async function enterReason() {
  const input = document.querySelector<HTMLInputElement>('#import-reason')!
  await act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )?.set?.call(input, ' Train delay ')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

test.each([false, true])(
  'review configured columns without displaying answers, correct errors and import, late=%s',
  async (late) => {
    await open(late, { publisher: 'required', eligibility: 'optional' })
    const valid =
      'name,email,eligibility,publisher_id\nAda,,yes,SYN-CSV\nAda,,,SYN-SKIP'
    const terms = late
      ? { gameLossesPerRound: 2, rounds: [{ state: 'held' }] }
      : null
    query
      .mockResolvedValueOnce({
        ...review,
        columns: [],
        late: terms,
        rows: [
          {
            line: 2,
            name: 'Ada',
            email: '',
            status: 'error',
            detail: 'Enter the publisher ID.',
          },
        ],
      })
      .mockResolvedValueOnce({
        ...review,
        columns: ['eligibility', 'publisher_id'],
        late: terms,
      })
    await choose('name,email\nAda,')
    await click('Preview CSV')
    const label = late ? 'Confirm losses and import' : 'Confirm import'
    expect(document.body.textContent).toContain('No column')
    expect(document.body.textContent).toContain('Enter the publisher ID.')
    expect(button(label + ' (0)').disabled).toBe(true)
    await choose(valid)
    await click('Preview CSV')
    expect(document.body.textContent).toContain(
      'Column 4 (publisher_id) · required',
    )
    expect(document.body.textContent).toContain(
      'Column 3 (eligibility) · optional',
    )
    expect(document.body.textContent).toContain('1 ready · 1 duplicate')
    expect(document.body.innerHTML).not.toMatch(/SYN-CSV|SYN-SKIP/)
    if (late) await enterReason()
    confirmImport.mockResolvedValueOnce(1)
    await click(label + ' (1)')
    expect(confirmImport).toHaveBeenCalledExactlyOnceWith({
      tournamentId,
      csv: valid,
      token: review.token,
      ...(late ? { reason: 'Train delay' } : {}),
    })
    expect(document.querySelector('[role=dialog]')).toBeNull()
  },
)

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
  const rosterCsv =
    'name,email,eligibility,publisher_id\nAda,,yes,SYN-CSV\nAda,,yes,SYN-SKIP'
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
              registrationFields: {
                publisher: 'required',
                eligibility: 'required',
              },
              lifecycle,
            } as ManagedTournament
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
  await show('upcoming')
  await click('Import CSV')
  expect(document.body.textContent).toContain('Roster downloads omit emails')
  query.mockResolvedValue({
    ...review,
    columns: ['eligibility', 'publisher_id'],
    checkIn: false,
  })
  await choose(rosterCsv)
  await click('Preview CSV')
  expect(document.body.textContent).toContain(
    'Column 3 (eligibility) · required',
  )
  expect(document.body.textContent).toContain(
    'Column 4 (publisher_id) · required',
  )
  expect(document.body.textContent).not.toContain('SYN-')
  expect(document.body.textContent).not.toMatch(
    /late entry|decklist|check-in|match loss|entry fee|starting table|pairings/i,
  )
  confirmImport.mockResolvedValueOnce(1)
  await click('Confirm import (1)')
  expect(confirmImport).toHaveBeenCalledExactlyOnceWith({
    tournamentId,
    csv: rosterCsv,
    token: 'reviewed',
  })
  await click('Import CSV')
  await choose(rosterCsv)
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
