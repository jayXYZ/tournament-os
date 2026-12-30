// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { ConventionEventsView } from './convention-manager/convention-events-view'
import { CreateTournamentDialog } from './create-tournament-dialog'
import type { Doc } from '@paper-pairings/backend/convex/_generated/dataModel'

const { create, error, managed } = vi.hoisted(() => ({
  create: vi.fn(),
  managed: vi.fn(),
  error: vi.fn(),
}))
vi.mock('convex/react', () => ({
  useQuery: (_: unknown, args: unknown) =>
    args === 'skip' ? undefined : managed(),
  useMutation: () => create,
  usePaginatedQuery: () => ({ results: [], status: 'Exhausted' }),
}))
vi.mock('./convention-manager/convention-manager-context', () => ({
  useManagedConvention: () => ({ conventionId: 'con', publicCode: 'SUMCON' }),
}))
vi.mock('./organization-context', () => ({
  useOrganization: () => ({ selectedOrganizationId: 'org' }),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error } }))
const convention = {
  _id: 'con',
  organizationId: 'org',
  venueId: 'hall',
  venue: {
    name: 'Hudson Hall',
    street: '1 River St',
    city: 'New York',
    region: 'NY',
    postalCode: '',
    country: 'US',
  },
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
    venue: undefined,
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

test('the Events view keeps the child dialog and its overrides open when the venue changes', async () => {
  const render = async (parent: Doc<'conventions'>) => {
    managed.mockReturnValue({ convention: parent })
    await act(() => root.render(<ConventionEventsView />))
  }
  await render(convention)
  await act(() =>
    Array.from(container.querySelectorAll('button'))
      .find((b) => b.textContent === 'Create event')!
      .click(),
  )
  change('name', 'Friday Modern')
  change('start', '2027-11-08T14:45')
  const focused = input('start')
  const london = {
    ...convention,
    venueId: 'london' as Doc<'venues'>['_id'],
    venue: {
      name: 'Thames Hall',
      street: '2 Bridge St',
      city: 'London',
      region: '',
      postalCode: '',
      country: 'GB',
    },
    timeZone: 'Europe/London',
    startDate: Date.parse('2027-11-08T14:45Z'),
  }
  await render(london)
  expect(input('start')).toBe(focused)
  expect(input('name').value).toBe('Friday Modern')
  // Neither venue is in the loaded page. An edit while the two wall
  // times happen to match must not restore inheritance.
  change('name', 'Monday Modern')
  await render({ ...london, startDate: Date.parse('2027-11-08T15:30Z') })
  expect(input('start').value).toBe('2027-11-08T14:45')
  expect(input('zone').value).toBe('America/New_York')
  expect(input('venue').value).toBe('hall')
  expect(input('venue').textContent).toContain('Hudson Hall')
  expect(document.body.textContent).toContain('1 River St')
  expect(document.body.textContent).not.toContain('Thames Hall')
  expect(document.body.textContent).not.toContain('2 Bridge St')
  await submit()
  expect(create).toHaveBeenCalledWith(
    expect.objectContaining({
      conventionId: 'con',
      name: 'Monday Modern',
      startDate: Date.parse('2027-11-08T19:45Z'),
      timeZone: 'America/New_York',
      venue: 'hall',
    }),
  )
})

test('a typed start never picks up seconds from a later parent reschedule', async () => {
  await open(convention)
  change('start', '2027-11-08T14:45')
  const moved = { ...convention, startDate: Date.parse('2027-11-08T19:45:50Z') }
  await act(() => root.render(<CreateTournamentDialog convention={moved} />))
  await submit()
  expect(create).toHaveBeenCalledWith(
    expect.objectContaining({ startDate: Date.parse('2027-11-08T19:45Z') }),
  )
})

test('adds a seeded playoff in one action and submits the displayed cut', async () => {
  await open()
  change('start', '2027-05-10T10:00')
  const editor = document.querySelector('details')!
  const button = (label: string) =>
    Array.from(editor.querySelectorAll('button')).find(
      (node) => node.textContent.trim() === label,
    )
  expect(editor.open).toBe(false)
  expect(editor.querySelector('summary')?.textContent).toContain(
    'Swiss · Dynamic rounds · Best of 3',
  )
  act(() => editor.querySelector('summary')!.click())
  act(() => button('Add playoff')!.click())
  expect(button('Add playoff')).toBeUndefined()
  expect(editor.querySelector('summary')?.textContent).toContain(
    'Top 8 → Single elimination',
  )
  expect(editor.querySelectorAll('[id$="-round-mode"]')).toHaveLength(1)
  act(() => editor.querySelector('summary')!.click())
  await submit()
  expect(create).toHaveBeenCalledWith(
    expect.objectContaining({
      phases: [
        expect.objectContaining({
          phaseType: 'swiss',
          phaseCutoff: { kind: 'top_X_players', playerCount: 8 },
        }),
        expect.objectContaining({ phaseType: 'single_elimination' }),
      ],
    }),
  )
})

test('an on-demand event trades its start for a day and the players it needs', async () => {
  await open(convention)
  act(() => input('on-demand').click())
  expect(input('start')).toBeNull()
  // The convention's day, until the organizer picks another.
  expect(input('day').value).toBe('2027-11-07')
  change('day', '2027-11-06')
  expect(document.body.textContent).toContain('Players needed to start')
  change('capacity', '8')
  await submit()
  expect(create).toHaveBeenCalledWith(
    expect.objectContaining({
      startDate: Date.parse('2027-11-06T16:00Z'),
      onDemand: true,
      playerCapacity: 8,
    }),
  )
})

test('an on-demand event keeps running unless the organizer turns it off', async () => {
  await open(convention)
  expect(input('keep-running')).toBeNull()
  act(() => input('on-demand').click())
  await submit()
  expect(create).toHaveBeenLastCalledWith(
    expect.objectContaining({ onDemand: true, repeats: true }),
  )
  await open(convention)
  act(() => input('on-demand').click())
  act(() => input('keep-running').click())
  await submit()
  expect(create).toHaveBeenLastCalledWith(
    expect.objectContaining({ onDemand: true, repeats: false }),
  )
})

test('a registration-only roster cannot be on demand', async () => {
  await open()
  act(() => input('on-demand').click())
  act(() =>
    document.querySelector<HTMLButtonElement>('#registration-only')!.click(),
  )
  expect(input('on-demand')).toBeNull()
  expect(input('start').required).toBe(true)
  await submit()
  expect(create).not.toHaveBeenCalled()
})
