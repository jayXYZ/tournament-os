// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { CopyTournamentDialog } from './copy-tournament-dialog'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import { unmountDialogRoot } from '@/test/unmount-dialog-root'

const { clone, query, navigate } = vi.hoisted(() => ({
  clone: vi.fn(),
  query: vi.fn(),
  navigate: vi.fn(),
}))
vi.mock('convex/react', () => ({ useMutation: () => clone, useQuery: query }))
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => navigate }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const preview = {
  revision: 'reviewed',
  registrationFields: { publisher: 'required', eligibility: 'optional' },
  startingTable: 101,
  timeZone: 'America/New_York',
  name: 'Weekly',
  start: '2027-03-07T10:30:12.345',
  decklistRequired: true,
  entryFeeCents: 1000,
  decklistDeadline: '2027-03-07T09:30:00.000',
  refundDeadline: '2027-03-06T17:00:00.000',
  registrationClosesAt: null,
  visibility: 'private',
}
let container: HTMLDivElement
let root: ReturnType<typeof createRoot>
function render() {
  return act(() =>
    root.render(
      <CopyTournamentDialog tournamentId={'source' as Id<'tournaments'>} />,
    ),
  )
}
const input = (id: string) =>
  document.querySelector<HTMLInputElement>('#copy-' + id)!
const submit = () =>
  document.querySelector<HTMLButtonElement>('button[type=submit]')!
function change(id: string, value: string) {
  act(() => {
    const field = input(id)
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(field, value)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  vi.clearAllMocks()
  query.mockReturnValue(preview)
  clone.mockResolvedValue({ publicCode: 'NEW123' })
  container = document.body.appendChild(document.createElement('div'))
  root = createRoot(container)
  await render()
  await act(() => container.querySelector('button')!.click())
})
afterEach(async () => {
  await unmountDialogRoot(root)
  container.remove()
  vi.unstubAllGlobals()
})

test('reviews a week later in event time, edits a deadline, clears the other and opens the draft', async () => {
  expect(document.body.textContent).toContain(
    '10:30:12.345 in America/New_York',
  )
  expect(document.body.textContent).toContain('Starting table 101')
  expect(document.body.textContent).toContain(
    'Publisher ID required · Eligibility optional',
  )
  expect(input('date').value).toBe('2027-03-14')
  expect(input('decklist').value).toBe('2027-03-14T09:30')
  expect(input('refund').value).toBe('2027-03-13T17:00')
  expect(submit().disabled).toBe(true)
  await act(() => input('reviewed').click())
  expect(submit().disabled).toBe(false)
  change('decklist', '2027-03-14T08:15')
  change('refund', '')
  expect(submit().disabled).toBe(true)
  await act(() => input('reviewed').click())
  await act(() => submit().click())
  expect(clone).toHaveBeenCalledWith({
    tournamentId: 'source',
    revision: 'reviewed',
    date: '2027-03-14',
    decklistDeadline: '2027-03-14T08:15:00.000',
    refundDeadline: null,
    registrationClosesAt: null,
  })
  expect(navigate).toHaveBeenCalledWith({
    to: '/admin/tournaments/$tournamentId/settings',
    params: { tournamentId: 'NEW123' },
  })
})

test('moves the registration closing time with the date', async () => {
  await act(() => root.render(null))
  query.mockReturnValue({
    ...preview,
    decklistRequired: false,
    entryFeeCents: undefined,
    decklistDeadline: null,
    refundDeadline: null,
    registrationClosesAt: '2027-03-06T20:00:00.000',
  })
  await render()
  await act(() => container.querySelector('button')!.click())
  expect(input('registration-closes').value).toBe('2027-03-13T20:00')
  expect(submit().disabled).toBe(true)
  await act(() => input('reviewed').click())
  await act(() => submit().click())
  expect(clone).toHaveBeenCalledWith(
    expect.objectContaining({
      registrationClosesAt: '2027-03-13T20:00:00.000',
    }),
  )
})

test('copies an on-demand event to another day without asking for deadlines', async () => {
  query.mockReturnValue({
    ...preview,
    onDemand: {
      opensAt: Date.parse('2027-03-05T15:00Z'),
      closesAt: Date.parse('2027-03-06T01:00Z'),
    },
    repeats: true,
    start: '2027-03-05T20:00:00',
    conventionId: 'con',
    decklistDeadline: null,
    refundDeadline: null,
    registrationClosesAt: null,
  })
  await render()
  expect(document.body.textContent).toContain(
    'On demand · Fri, Mar 5, 10:00 AM–8:00 PM · private',
  )
  expect(document.body.textContent).toContain('Keeps running')
  // The convention's next day, with the same hours.
  expect(input('day').value).toBe('2027-03-06')
  expect(input('opens').value).toBe('10:00')
  expect(input('lastStart').value).toBe('20:00')
  change('opens', '11:00')
  change('lastStart', '01:00')
  await act(() => submit().click())
  expect(clone).toHaveBeenCalledWith({
    tournamentId: 'source',
    revision: 'reviewed',
    hours: {
      opensAt: '2027-03-06T11:00:00.000',
      closesAt: '2027-03-07T01:00:00.000',
    },
    decklistDeadline: null,
    refundDeadline: null,
    registrationClosesAt: null,
  })
})

test('resets proposals and confirmation on date change and stops a stale review', async () => {
  change('refund', '')
  await act(() => input('reviewed').click())
  change('date', '2027-03-07')
  expect(submit().disabled).toBe(true)
  change('date', '2027-11-07')
  expect(input('refund').value).toBe('2027-11-06T17:00')
  expect(input('decklist').value).toBe('2027-11-07T09:30')
  expect(submit().disabled).toBe(true)
  await act(() => input('reviewed').click())
  query.mockReturnValue({ ...preview, revision: 'new' })
  await render()
  expect(submit().disabled).toBe(true)
  expect(document.querySelector('[role=alert]')?.textContent).toContain(
    'source settings changed',
  )
  expect(clone).not.toHaveBeenCalled()
})

test.each(['decklist', 'refund'])(
  'rejects an unsupported year in the %s deadline and allows correction',
  async (field) => {
    change(field, '20277-05-01T10:00')
    expect(input(field).validity.rangeOverflow).toBe(true)
    expect(document.querySelector('[role=alert]')?.textContent).toContain(
      '9999',
    )
    await act(() => input('reviewed').click())
    expect(submit().disabled).toBe(true)
    expect(clone).not.toHaveBeenCalled()
    change(field, '2027-03-13T10:00')
    expect(document.querySelector('[role=alert]')).toBeNull()
    await act(() => input('reviewed').click())
    expect(submit().disabled).toBe(false)
  },
)

test('warns about a past date in the event zone without blocking a draft', async () => {
  change('date', '2020-01-01')
  expect(document.body.textContent).toContain('in the past in America/New_York')
  await act(() => input('reviewed').click())
  expect(submit().disabled).toBe(false)
  change('date', '2099-01-01')
  expect(document.body.textContent).not.toContain('in the past')
})

test('out-of-range saved or shifted deadlines need an explicit replacement or clear', async () => {
  await act(() => root.render(null))
  query.mockReturnValue({
    ...preview,
    timeZone: 'Asia/Tokyo',
    decklistDeadline: '10000-01-01T08:00:00.000',
    refundDeadline: '9999-12-31T08:00:00.000',
  })
  await render()
  await act(() => container.querySelector('button')!.click())
  expect(document.querySelector('[role=alert]')?.textContent).toContain('9999')
  await act(() => input('reviewed').click())
  expect(submit().disabled).toBe(true)
  change('decklist', '2027-03-14T09:00')
  await act(() =>
    document.querySelector<HTMLButtonElement>('[role=alert] button')!.click(),
  )
  expect(submit().disabled).toBe(true)
  await act(() => input('reviewed').click())
  await act(() => submit().click())
  expect(clone).toHaveBeenCalledWith(
    expect.objectContaining({
      decklistDeadline: '2027-03-14T09:00:00.000',
      refundDeadline: null,
      registrationClosesAt: null,
    }),
  )
})

test('does not submit when the browser marks an incomplete input invalid', async () => {
  await act(() => input('reviewed').click())
  const form = submit().form!
  const check = vi.spyOn(form, 'reportValidity').mockReturnValue(false)
  await act(() => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  })
  expect(check).toHaveBeenCalledOnce()
  expect(clone).not.toHaveBeenCalled()
})

test('warns once the start on the selected local day is in the past', () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    vi.setSystemTime(new Date('2027-03-15T14:15:00Z'))
    change('date', '2027-03-15')
    expect(document.body.textContent).not.toContain('in the past')
    vi.setSystemTime(new Date('2027-03-15T14:45:00Z'))
    change('date', '2027-03-16')
    change('date', '2027-03-15')
    expect(document.body.textContent).toContain(
      'in the past in America/New_York',
    )
  } finally {
    vi.useRealTimers()
  }
})

test('copies a registration-only event without competition or payment controls', async () => {
  await act(() => root.render(null))
  query.mockReturnValue({
    ...preview,
    format: 'registration only',
    decklistRequired: false,
    entryFeeCents: undefined,
    decklistDeadline: null,
    refundDeadline: null,
    registrationClosesAt: null,
  })
  await render()
  await act(() => container.querySelector('button')!.click())
  expect(document.body.textContent).toContain('free registration-only draft')
  expect(document.body.textContent).toContain(
    'Publisher ID required · Eligibility optional',
  )
  expect(document.body.textContent).toContain(
    'excludes answers and sharing choices',
  )
  expect(document.body.textContent).not.toMatch(/phases|decklist|refund|table/i)
  expect(input('reviewed')).toBeNull()
  await act(() => submit().click())
  expect(clone).toHaveBeenCalledExactlyOnceWith({
    tournamentId: 'source',
    revision: 'reviewed',
    date: '2027-03-14',
    decklistDeadline: null,
    refundDeadline: null,
    registrationClosesAt: null,
  })
})

test('a convention copy names an automatic starting table', async () => {
  expect(document.body.textContent).toContain('Starting table 101.')
  query.mockReturnValue({
    ...preview,
    startingTable: undefined,
    conventionId: 'convention',
  })
  // An open form keeps the settings it was reviewed with.
  await act(() => root.render(null))
  await render()
  await act(() => container.querySelector('button')!.click())
  expect(document.body.textContent).toContain('Starting table automatic.')
})
