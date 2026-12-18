// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { CreateTournamentDialog } from './create-tournament-dialog'
import type { Doc } from '@paper-pairings/backend/convex/_generated/dataModel'

const { create, error } = vi.hoisted(() => ({
  create: vi.fn(),
  error: vi.fn(),
}))
vi.mock('convex/react', () => ({
  useMutation: () => create,
  usePaginatedQuery: () => ({ results: [], status: 'Exhausted' }),
}))
vi.mock('./organization-context', () => ({
  useOrganization: () => ({ selectedOrganizationId: 'org' }),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error } }))
const convention = {
  _id: 'con',
  organizationId: 'org',
  venueId: 'hall',
  timeZone: 'America/New_York',
  startDate: Date.parse('2027-11-07T06:30:41.123Z'),
} as Doc<'conventions'>
let root: ReturnType<typeof createRoot>
let container: HTMLDivElement
beforeEach(() => {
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
  container = document.body.appendChild(document.createElement('div'))
  root = createRoot(container)
})
afterEach(async () => {
  await act(() => root.unmount())
  // Let Radix dispatch its deferred focus restoration in this DOM.
  await new Promise((resolve) => setTimeout(resolve, 0))
  container.remove()
  vi.unstubAllGlobals()
})
function input(id: string) {
  return document.querySelector<HTMLInputElement>('#tournament-' + id)!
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
async function open(parent?: Doc<'conventions'>) {
  await act(() => root.render(<CreateTournamentDialog convention={parent} />))
  await act(() => container.querySelector('button')!.click())
  change('name', 'Modern')
}
async function submit() {
  await act(() =>
    document.querySelector<HTMLButtonElement>('button[type=submit]')!.click(),
  )
}

test('copies the saved venue and the precise second occurrence of the parent start', async () => {
  await open(convention)
  expect(input('start').value).toBe('2027-11-07T01:30')
  expect(document.querySelector('#registration-only')).toBeNull()
  expect(input('venue').value).toBe('hall')
  await submit()
  expect(create).toHaveBeenCalledWith(
    expect.objectContaining({
      conventionId: 'con',
      venue: 'hall',
      timeZone: convention.timeZone,
      startDate: convention.startDate,
    }),
  )
})
test('rejects newly ambiguous and skipped times and converts an override in the selected zone', async () => {
  await open(convention)
  for (const value of ['2027-03-14T02:30', '2027-11-07T01:15']) {
    change('start', value)
    await submit()
    expect(error).toHaveBeenCalledWith(
      expect.stringContaining('skipped or repeated'),
    )
  }
  expect(create).not.toHaveBeenCalled()
  for (const [field, value] of [
    ['venue', ''],
    ['zone', 'Asia/Tokyo'],
  ] as const) {
    act(() => {
      const select = input(field)
      select.value = value
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
  }
  change('start', '2027-11-08T09:45')
  await submit()
  expect(create).toHaveBeenCalledWith(
    expect.objectContaining({
      conventionId: 'con',
      venue: null,
      timeZone: 'Asia/Tokyo',
      startDate: Date.parse('2027-11-08T00:45Z'),
    }),
  )
})
test('standalone creation still requires the organizer to enter a start', async () => {
  await open()
  expect(input('start').value).toBe('')
  expect(input('start').required).toBe(true)
  await submit()
  expect(create).not.toHaveBeenCalled()
})

test('switching to a standalone roster still requires a start', async () => {
  await open()
  act(() =>
    document.querySelector<HTMLButtonElement>('#registration-only')!.click(),
  )
  expect(document.querySelector('#tournament-format')).toBeNull()
  expect(input('start').value).toBe('')
  expect(input('start').required).toBe(true)
  await submit()
  expect(create).not.toHaveBeenCalled()
})

test('a live reschedule updates only the inherited start and retains the draft', async () => {
  await open(convention)
  const moved = { ...convention, startDate: Date.parse('2027-11-07T15:00Z') }
  await act(() => root.render(<CreateTournamentDialog convention={moved} />))
  expect(input('start').value).toBe('2027-11-07T10:00')
  change('start', '2027-11-07T11:15')
  await act(() =>
    root.render(<CreateTournamentDialog convention={convention} />),
  )
  expect(input('start').value).toBe('2027-11-07T11:15')
  expect(input('name').value).toBe('Modern')
  await submit()
  expect(create).toHaveBeenCalledWith(
    expect.objectContaining({ startDate: Date.parse('2027-11-07T16:15Z') }),
  )
})

test('a change to the parent venue refreshes an untouched zone and time even after editing the child name', async () => {
  await open(convention)
  const moved = {
    ...convention,
    venueId: undefined,
    timeZone: 'Europe/London',
  }
  await act(() => root.render(<CreateTournamentDialog convention={moved} />))
  expect(input('venue').value).toBe('')
  expect(input('zone').value).toBe('Europe/London')
  expect(input('start').value).toBe('2027-11-07T06:30')
  expect(input('name').value).toBe('Modern')
  await submit()
  expect(create).toHaveBeenCalledWith(
    expect.objectContaining({
      venue: null,
      timeZone: moved.timeZone,
      startDate: convention.startDate,
    }),
  )
})
