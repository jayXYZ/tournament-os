// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { ConventionEventsView } from '../convention-events-view'
import { ConventionSettingsCard } from './convention-settings-card'
import { RefundPolicyCard } from './refund-policy-card'
import type { Doc } from '@paper-pairings/backend/convex/_generated/dataModel'
import {
  formatAdmissionWindow,
  formatSaleWindow,
} from '@/components/conventions/convention-display'
import { unmountDialogRoot } from '@/test/unmount-dialog-root'

const { mutate, error, pages, counted } = vi.hoisted(() => ({
  mutate: vi.fn(),
  pages: vi.fn(),
  counted: vi.fn(),
  error: vi.fn(),
}))
vi.mock('convex/react', () => ({
  useMutation: () => mutate,
  useQuery: () => counted(),
  usePaginatedQuery: pages,
}))
vi.mock('../convention-manager-context', () => ({
  useManagedConvention: () => ({ conventionId: 'con', publicCode: 'ABC123' }),
}))
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error } }))
vi.mock('./convention-visibility-select', () => ({
  ConventionVisibilitySelect: () => null,
}))

const convention = {
  _id: 'con',
  organizationId: 'org',
  name: 'Test weekend',
  playerCapacity: 32,
  lifecycle: 'setup',
  timeZone: 'America/New_York',
  startDate: Date.parse('2027-03-13T15:30:13Z'),
  endDate: Date.parse('2027-03-14T14:30Z'),
  refundDeadline: Date.parse('2027-03-12T15:30:23Z'),
} as Doc<'conventions'>
let container: HTMLDivElement
let root: ReturnType<typeof createRoot>
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.clearAllMocks()
  pages.mockReturnValue({ results: [], status: 'Exhausted' })
  container = document.createElement('div')
  root = createRoot(container)
})
afterEach(async () => {
  await unmountDialogRoot(root)
  vi.unstubAllGlobals()
})
function input(id: string) {
  return container.querySelector<HTMLInputElement>('#' + id)!
}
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
async function submit() {
  await act(() => {
    container
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  })
}

test('save a convention and new venue across DST, preserving unedited seconds', async () => {
  act(() => root.render(<ConventionSettingsCard convention={convention} />))
  expect(input('convention-settings-start').value).toBe('2027-03-13T10:30')
  expect(input('convention-settings-end').value).toBe('2027-03-14T10:30')
  const select = container.querySelector<HTMLSelectElement>(
    '#convention-settings-venue',
  )!
  act(() => {
    select.value = 'new'
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
  const venue = {
    name: 'Library',
    city: 'Rye',
    street: '1 Elm St',
    country: 'US',
    region: 'NY',
    postalCode: '',
  }
  for (const [key, value] of Object.entries(venue))
    change('convention-settings-venue-' + key, value)
  change('convention-settings-end', '2027-03-14T02:15')
  await submit()
  expect(mutate).not.toHaveBeenCalled()
  expect(error).toHaveBeenCalledWith(
    expect.stringContaining('skipped or repeated'),
  )
  change('convention-settings-end', '2027-03-14T11:00')
  await submit()
  expect(mutate).toHaveBeenCalledWith(
    expect.objectContaining({
      venue,
      timeZone: convention.timeZone,
      startDate: convention.startDate,
      endDate: Date.parse('2027-03-14T15:00Z'),
    }),
  )
})

test('ticket windows and refund edits use the convention zone', async () => {
  const window = formatSaleWindow(
    convention.startDate,
    convention.endDate,
    convention.timeZone,
  )
  expect(window).toMatch(/10:30 AM EST.*10:30 AM EDT.*America\/New_York/)
  act(() => root.render(<RefundPolicyCard convention={convention} />))
  expect(input('convention-refund-deadline').value).toBe('2027-03-12T10:30')
  await submit()
  expect(mutate).toHaveBeenCalledWith({
    conventionId: 'con',
    refundDeadline: convention.refundDeadline,
  })
  change('convention-refund-deadline', '2027-03-12T09:00')
  await submit()
  expect(mutate).toHaveBeenLastCalledWith({
    conventionId: 'con',
    refundDeadline: Date.parse('2027-03-12T14:00Z'),
  })
})

test('admission labels only restrict the bounds explicitly set on the ticket', () => {
  const { startDate, endDate, timeZone } = convention
  expect(formatAdmissionWindow(null, null, timeZone)).toBe('All event dates')
  expect(formatAdmissionWindow(startDate, undefined, timeZone)).toMatch(
    /^From .*10:30 AM EST \(America\/New_York\)$/,
  )
  expect(formatAdmissionWindow(undefined, endDate, timeZone)).toMatch(
    /^Through .*10:30 AM EDT \(America\/New_York\)$/,
  )
  expect(formatAdmissionWindow(startDate, endDate, timeZone)).toMatch(
    /EST.*EDT/,
  )
})

test('the child row shows its venue and the confirmation names only the event', () => {
  pages.mockReturnValue({
    status: 'Exhausted',
    results: [
      {
        _id: 'child',
        name: 'Modern Cup',
        lifecycle: 'upcoming',
        registration: 'open',
        timeZone: convention.timeZone,
        startDate: convention.startDate,
        venue: {
          name: 'Library',
          street: '1 Elm St',
          city: 'Rye',
          region: 'NY',
          postalCode: '',
          country: 'US',
        },
      },
    ],
  })
  act(() => root.render(<ConventionEventsView />))
  expect(container.textContent).toContain('Library, 1 Elm St, Rye, NY, US')
  const detach = [...container.querySelectorAll('button')].find(
    (button) => button.textContent === 'Detach',
  )!
  act(() => detach.click())
  expect(document.querySelector('[role="alertdialog"] h2')?.textContent).toBe(
    'Detach Modern Cup?',
  )
})

test('a convention with events keeps its time zone', async () => {
  counted.mockReturnValue({ count: 0, hasMore: false })
  const render = () =>
    act(() => root.render(<ConventionSettingsCard convention={convention} />))
  const changeZone = () =>
    container.querySelector<HTMLButtonElement>(
      '[aria-label="Change time zone"]',
    )
  render()
  act(() => changeZone()!.click())
  const zone = container.querySelector<HTMLSelectElement>(
    '#convention-settings-zone',
  )!
  act(() => {
    zone.value = 'Asia/Tokyo'
    zone.dispatchEvent(new Event('change', { bubbles: true }))
  })
  const venue = container.querySelector<HTMLSelectElement>(
    '#convention-settings-venue',
  )!
  act(() => {
    venue.value = 'new'
    venue.dispatchEvent(new Event('change', { bubbles: true }))
  })
  change('convention-settings-name', 'Renamed')
  // A colleague adds the first event before this form saves.
  counted.mockReturnValue({ count: 1, hasMore: false })
  render()
  expect(changeZone()).toBeNull()
  expect(venue.value).toBe('')
  expect(container.querySelector('[role=status]')?.textContent).toContain(
    'venue and time zone changes were removed',
  )
  expect(container.textContent).toContain(
    'Times are in America/New_York, which is fixed while the convention has events.',
  )
  await submit()
  expect(mutate).toHaveBeenCalledWith(
    expect.objectContaining({
      name: 'Renamed',
      venue: null,
      timeZone: 'America/New_York',
      startDate: convention.startDate,
    }),
  )
  // The saved form lets go of the notice, and the zone never comes back.
  expect(container.querySelector('[role=status]')).toBeNull()
  counted.mockReturnValue({ count: 0, hasMore: false })
  render()
  expect(changeZone()).not.toBeNull()
  expect(container.textContent).toContain('Times are in America/New_York.')
  await submit()
  expect(mutate).toHaveBeenLastCalledWith(
    expect.objectContaining({ venue: null, timeZone: 'America/New_York' }),
  )
})
