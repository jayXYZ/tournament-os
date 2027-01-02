// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import {
  CreateConventionEventView,
  CreateTournamentView,
} from './create-tournament-view'
import type { Doc } from '@paper-pairings/backend/convex/_generated/dataModel'

const { reveal, create, error, managed, navigate, blocker, venues } =
  vi.hoisted(() => ({
    venues: { results: [] as Array<unknown> },
    navigate: vi.fn(),
    reveal: vi.fn(),
    blocker: vi.fn(),
    create: vi.fn(),
    managed: vi.fn(),
    error: vi.fn(),
  }))
vi.mock('convex/react', () => ({
  useQuery: (_: unknown, args: unknown) =>
    args === 'skip' ? undefined : managed(),
  useMutation: () => create,
  usePaginatedQuery: () => ({ ...venues, status: 'Exhausted' }),
}))
vi.mock('@tanstack/react-router', () => ({
  Link: ({
    children,
    ref,
  }: {
    children: React.ReactNode
    ref?: React.Ref<HTMLAnchorElement>
  }) => (
    <a href="/" ref={ref}>
      {children}
    </a>
  ),
  useNavigate: () => navigate,
  useBlocker: blocker,
}))
vi.mock('./convention-manager/convention-manager-context', () => ({
  useManagedConvention: () => ({ conventionId: 'con', publicCode: 'SUMCON' }),
}))
vi.mock('./organization-context', () => ({
  useOrganization: () => ({
    selectedOrganization: { organization: { _id: 'org' } },
    guardDraft: () => () => {},
  }),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error } }))
const convention = {
  _id: 'con',
  publicCode: 'SUMCON',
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
  Element.prototype.scrollIntoView = reveal
  venues.results = []
  container = document.body.appendChild(document.createElement('div'))
  root = createRoot(container)
})
afterEach(async () => {
  await act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})
function input(id: string) {
  return document.querySelector<HTMLInputElement>('#tournament-' + id)!
}
function change(id: string, value: string) {
  changeField(input(id), value)
}
function changeField(field: HTMLInputElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(field, value)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
function choose(id: string, value: string) {
  act(() => {
    const select = input(id)
    select.value = value
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
}
function changeZone() {
  return document.querySelector<HTMLButtonElement>(
    '[aria-label="Change time zone"]',
  )
}
async function render(parent?: Doc<'conventions'>) {
  managed.mockReturnValue(parent && { convention: parent })
  await act(() =>
    root.render(
      parent ? <CreateConventionEventView /> : <CreateTournamentView />,
    ),
  )
}
async function open(parent?: Doc<'conventions'>) {
  await render(parent)
  change('name', 'Modern')
}
function press(label: string) {
  const button = Array.from(container.querySelectorAll('button')).find(
    (node) => node.textContent.trim() === label,
  )!
  // Radix tabs switch on mouse down, everything else on click.
  act(() => {
    button.dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, button: 0 }),
    )
    button.click()
  })
}
// Radix mirrors a Select in a form with a native one.
function structures() {
  return input('structure').parentElement!.querySelector('select')!
}
function pick(structure: string) {
  act(() => {
    structures().value = structure
    structures().dispatchEvent(new Event('change', { bubbles: true }))
  })
}
function picked() {
  return input('structure').textContent
}
async function submit() {
  await act(() =>
    document.querySelector<HTMLButtonElement>('button[type=submit]')!.click(),
  )
}

test('copies the saved venue and the precise second occurrence of the parent start', async () => {
  await open(convention)
  expect(input('start').value).toBe('2027-11-07T01:30')
  expect(input('venue').value).toBe('hall')
  await submit()
  expect(create).toHaveBeenCalledWith(
    expect.objectContaining({
      conventionId: 'con',
      venue: 'hall',
      startDate: convention.startDate,
    }),
  )
})
test('rejects newly ambiguous and skipped times and keeps the convention zone without its venue', async () => {
  await open(convention)
  for (const value of ['2027-03-14T02:30', '2027-11-07T01:15']) {
    change('start', value)
    await submit()
    expect(error).toHaveBeenCalledWith(
      expect.stringContaining('skipped or repeated'),
    )
  }
  expect(create).not.toHaveBeenCalled()
  for (const venue of ['hall', 'new', '']) {
    if (venue !== 'hall') choose('venue', venue)
    expect(changeZone()).toBeNull()
    expect(input('zone')).toBeNull()
    expect(document.body.textContent).toContain(
      'Times are in America/New_York, the convention’s time zone.',
    )
  }
  change('start', '2027-11-08T09:45')
  await submit()
  expect(create.mock.lastCall![0]).toMatchObject({
    conventionId: 'con',
    venue: null,
    timeZone: 'America/New_York',
    startDate: Date.parse('2027-11-08T14:45Z'),
  })
})
test('a standalone event without a venue can override the browser zone', async () => {
  await open()
  expect(input('zone')).toBeNull()
  act(() => changeZone()!.click())
  expect(document.activeElement).toBe(input('zone'))
  choose('zone', 'Asia/Tokyo')
  change('start', '2027-11-08T09:45')
  await submit()
  expect(create).toHaveBeenCalledWith(
    expect.objectContaining({
      venue: null,
      timeZone: 'Asia/Tokyo',
      startDate: Date.parse('2027-11-08T00:45Z'),
    }),
  )
})
test('a new venue asks for the zone it is saved with', async () => {
  await open()
  choose('venue', 'new')
  expect(changeZone()).toBeNull()
  choose('zone', 'Asia/Tokyo')
  expect(document.body.textContent).toContain('Times are in Asia/Tokyo,')
  for (const [key, value] of [
    ['name', 'Hall'],
    ['street', '1 Main'],
    ['city', 'Tokyo'],
    ['country', 'JP'],
  ])
    change('venue-' + key, value)
  change('start', '2027-11-08T09:45')
  await submit()
  expect(create).toHaveBeenCalledWith(
    expect.objectContaining({
      venue: expect.objectContaining({ city: 'Tokyo' }),
      timeZone: 'Asia/Tokyo',
      startDate: Date.parse('2027-11-08T00:45Z'),
    }),
  )
})
test('leaving a saved venue drops its zone', async () => {
  const { timeZone } = Intl.DateTimeFormat().resolvedOptions()
  const other = timeZone === 'Asia/Tokyo' ? 'Europe/London' : 'Asia/Tokyo'
  venues.results = [{ _id: 'away', timeZone: other, address: convention.venue }]
  await open()
  choose('venue', 'away')
  expect(document.body.textContent).toContain(`Times are in ${other},`)
  choose('venue', 'new')
  expect(input('zone').value).toBe(timeZone)
  choose('venue', 'away')
  choose('venue', '')
  change('start', '2027-05-10T10:00')
  const note = document.getElementById(
    input('start').getAttribute('aria-describedby')!,
  )
  expect(note?.textContent).toBe(`Times are in ${timeZone}.`)
  await submit()
  expect(create).toHaveBeenCalledWith(
    expect.objectContaining({
      venue: null,
      timeZone,
      startDate: new Date('2027-05-10T10:00').getTime(),
    }),
  )
})
test('a convention event only offers venues in the convention zone', async () => {
  venues.results = [
    { _id: 'near', timeZone: 'America/New_York', address: convention.venue },
    { _id: 'away', timeZone: 'Asia/Tokyo', address: convention.venue },
  ]
  const option = (id: string) =>
    document.querySelector<HTMLOptionElement>(`option[value=${id}]`)!
  await open(convention)
  expect(option('near').disabled).toBe(false)
  expect(option('away').disabled).toBe(true)
  expect(document.body.textContent).toContain(
    'Only venues in America/New_York are available.',
  )
  await act(() => root.render(<span />))
  await open()
  expect(option('away').disabled).toBe(false)
})
test('standalone creation still requires the organizer to enter a start', async () => {
  await open()
  expect(input('start').value).toBe('')
  expect(input('start').required).toBe(true)
  change('capacity', '1')
  await submit()
  expect(create).not.toHaveBeenCalled()
  // Of the two invalid fields, only the first scrolls into view.
  expect(reveal.mock.contexts).toEqual([input('capacity')])
})

test('a live reschedule updates only the inherited start and retains the draft', async () => {
  await open(convention)
  const moved = { ...convention, startDate: Date.parse('2027-11-07T15:00Z') }
  await render(moved)
  expect(input('start').value).toBe('2027-11-07T10:00')
  change('start', '2027-11-07T11:15')
  await render(convention)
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
  await render(moved)
  expect(input('venue').value).toBe('')
  expect(document.body.textContent).toContain('Times are in Europe/London,')
  expect(input('start').value).toBe('2027-11-07T06:30')
  expect(input('name').value).toBe('Modern')
  await submit()
  expect(create).toHaveBeenCalledWith(
    expect.objectContaining({
      venue: null,
      startDate: convention.startDate,
    }),
  )
})

test('the page keeps its overrides and focus when the convention venue changes', async () => {
  await render(convention)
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
  // An edit while the two wall times happen to match must not restore
  // inheritance. The untouched venue and the zone follow the convention.
  change('name', 'Monday Modern')
  await render({ ...london, startDate: Date.parse('2027-11-08T15:30Z') })
  expect(input('start').value).toBe('2027-11-08T14:45')
  expect(document.body.textContent).toContain('Times are in Europe/London,')
  expect(input('venue').value).toBe('london')
  expect(input('venue').textContent).toContain('Thames Hall')
  expect(document.body.textContent).toContain('2 Bridge St')
  await submit()
  expect(create).toHaveBeenCalledWith(
    expect.objectContaining({
      conventionId: 'con',
      name: 'Monday Modern',
      startDate: Date.parse('2027-11-08T14:45Z'),
      venue: 'london',
    }),
  )
})

test('a typed start never picks up seconds from a later parent reschedule', async () => {
  await open(convention)
  change('start', '2027-11-08T14:45')
  const moved = { ...convention, startDate: Date.parse('2027-11-08T19:45:50Z') }
  await render(moved)
  await submit()
  expect(create).toHaveBeenCalledWith(
    expect.objectContaining({ startDate: Date.parse('2027-11-08T19:45Z') }),
  )
})

test('adds a seeded playoff in one action and submits the displayed cut', async () => {
  await open()
  press('Advanced')
  change('start', '2027-05-10T10:00')
  const button = (label: string) =>
    Array.from(container.querySelectorAll('button')).find(
      (node) => node.textContent.trim() === label,
    )
  act(() => button('Add playoff')!.click())
  expect(button('Add playoff')).toBeUndefined()
  expect(container.querySelectorAll('[id$="-round-mode"]')).toHaveLength(1)
  expect(
    container.querySelector<HTMLInputElement>('[id$="-cutoff-value"]')!.value,
  ).toBe('8')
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
  // The convention's day and start, until the organizer picks others.
  expect(input('day').value).toBe('2027-11-07')
  expect(input('opens').value).toBe('01:30')
  expect(input('lastStart').value).toBe('')
  expect(input('lastStart').required).toBe(true)
  const notes = input('day').getAttribute('aria-describedby')!.split(' ')
  expect(
    notes.map((id) => document.getElementById(id)?.textContent).join(' '),
  ).toContain('Times are in America/New_York, the convention’s time zone.')
  await render({ ...convention, startDate: Date.parse('2027-11-08T15:00Z') })
  expect(input('day').value).toBe('2027-11-08')
  change('day', '2027-11-06')
  await render(convention)
  expect(input('day').value).toBe('2027-11-06')
  expect(document.body.textContent).toContain('Players needed to start')
  change('capacity', '8')
  change('opens', '10:00')
  change('lastStart', '20:00')
  await submit()
  expect(create).toHaveBeenCalledWith(
    expect.objectContaining({
      conventionId: 'con',
      onDemand: {
        opensAt: Date.parse('2027-11-06T14:00Z'),
        closesAt: Date.parse('2027-11-07T00:00Z'),
      },
      playerCapacity: 8,
    }),
  )
  expect(create.mock.lastCall![0]).not.toHaveProperty('startDate')
})

test('opening with the convention keeps its exact start', async () => {
  await open(convention)
  act(() => input('on-demand').click())
  change('lastStart', '20:00')
  await submit()
  // 1:30 AM happens twice that day, so only the convention can say which.
  expect(create).toHaveBeenCalledWith(
    expect.objectContaining({
      onDemand: {
        opensAt: convention.startDate,
        closesAt: Date.parse('2027-11-08T01:00Z'),
      },
    }),
  )
})

test('a typed opening time stays exact when the convention moves to it', async () => {
  await open(convention)
  act(() => input('on-demand').click())
  change('opens', '10:00')
  change('lastStart', '20:00')
  await render({
    ...convention,
    startDate: Date.parse('2027-11-07T15:00:50Z'),
  })
  await submit()
  expect(create.mock.lastCall![0].onDemand.opensAt).toBe(
    Date.parse('2027-11-07T15:00Z'),
  )
})

test('a last start before the opening time is the next day, and says so', async () => {
  await open(convention)
  act(() => input('on-demand').click())
  change('day', '2027-11-06')
  change('opens', '18:00')
  change('lastStart', '23:00')
  expect(document.body.textContent).not.toContain('the next day')
  change('lastStart', '02:30')
  expect(document.body.textContent).toContain(
    'The last start is the next day, Sunday, November 7.',
  )
  await submit()
  // Clocks go back at 2 AM that night, so 2:30 AM is in standard time.
  expect(create).toHaveBeenCalledWith(
    expect.objectContaining({
      onDemand: {
        opensAt: Date.parse('2027-11-06T22:00Z'),
        closesAt: Date.parse('2027-11-07T07:30Z'),
      },
    }),
  )
})

test('choosing on demand keeps the date and time typed as the start', async () => {
  await open(convention)
  change('start', '2027-11-06T09:15')
  act(() => input('on-demand').click())
  expect(input('day').value).toBe('2027-11-06')
  expect(input('opens').value).toBe('09:15')
  // A cleared start falls back to the convention's day.
  act(() => input('on-demand').click())
  change('start', '')
  act(() => input('on-demand').click())
  expect(input('day').value).toBe('2027-11-07')
})

test('an on-demand event keeps running unless the organizer turns it off', async () => {
  await open()
  expect(input('keep-running')).toBeNull()
  change('start', '2027-05-10T10:00')
  act(() => input('on-demand').click())
  expect(input('day').value).toBe('2027-05-10')
  change('lastStart', '20:00')
  await submit()
  expect(create).toHaveBeenLastCalledWith(
    expect.objectContaining({ onDemand: expect.anything(), repeats: true }),
  )
  await act(() => root.render(<span />))
  await open(convention)
  act(() => input('on-demand').click())
  act(() => input('keep-running').click())
  change('opens', '10:00')
  change('lastStart', '20:00')
  await submit()
  expect(create).toHaveBeenLastCalledWith(
    expect.objectContaining({ onDemand: expect.anything(), repeats: false }),
  )
})

test('returns to the originating list once the draft exists', async () => {
  await open(convention)
  await submit()
  expect(navigate).toHaveBeenCalledWith({
    to: '/admin/conventions/$conventionId/events',
    params: { conventionId: 'SUMCON' },
    ignoreBlocker: true,
  })
  await act(() => root.render(<span />))
  await open()
  change('start', '2027-05-10T10:00')
  await submit()
  expect(navigate).toHaveBeenLastCalledWith({
    to: '/admin',
    ignoreBlocker: true,
  })
})

test('a failed redirect cannot create the tournament twice', async () => {
  navigate.mockRejectedValueOnce(new Error('offline'))
  await open(convention)
  await submit()
  expect(create).toHaveBeenCalledOnce()
  expect(error).toHaveBeenCalledWith('Open the new draft from your event list.')
  expect(document.querySelector('button[type=submit]')).toBeNull()
  expect(input('name').disabled).toBe(true)
  expect(document.activeElement?.textContent).toBe('View events')
  // Nothing is unsaved, so following the link doesn't ask.
  expect(blocker.mock.lastCall![0].disabled).toBe(true)
})

test('a rejected creation stays on the page with the draft', async () => {
  create.mockRejectedValueOnce(new Error('offline'))
  await open(convention)
  await submit()
  expect(error).toHaveBeenCalled()
  expect(navigate).not.toHaveBeenCalled()
  expect(input('name').value).toBe('Modern')
})

test('only an edited form asks before leaving, and never mid-submission', async () => {
  const confirm = vi.fn(() => false)
  vi.stubGlobal('confirm', confirm)
  const guard = () => blocker.mock.lastCall![0]
  await render()
  press('Advanced')
  expect(guard().disabled).toBe(true)
  act(() =>
    document
      .querySelector<HTMLButtonElement>('#tournament-decklist-required')!
      .click(),
  )
  expect(guard().disabled).toBe(false)
  expect(guard().shouldBlockFn()).toBe(true)
  confirm.mockReturnValue(true)
  expect(guard().shouldBlockFn()).toBe(false)
  confirm.mockClear()

  let finish!: () => void
  create.mockReturnValueOnce(new Promise<void>((done) => (finish = done)))
  change('name', 'Modern')
  change('start', '2027-05-10T10:00')
  await submit()
  expect(guard().shouldBlockFn()).toBe(true)
  expect(confirm).not.toHaveBeenCalled()
  await act(async () => {
    finish()
    await Promise.resolve()
  })
})

const swiss = { phaseType: 'swiss', bestOf: 3 }
const topEight = { kind: 'top_X_players', playerCount: 8 }
const playoff = {
  phaseType: 'single_elimination',
  phaseRoundMode: 'dynamic',
  bestOf: 3,
}
test.each([
  [
    'Draft',
    'draft',
    { format: 'draft', playerCapacity: 8 },
    [{ ...swiss, phaseRoundMode: 'dynamic' }],
  ],
  [
    'Swiss only',
    'swiss',
    { format: 'standard', playerCapacity: 32 },
    [{ ...swiss, phaseRoundMode: 'fixed', phaseTotalRounds: 4 }],
  ],
  [
    'Swiss + Top 8',
    'swiss_top_8',
    { format: 'standard', playerCapacity: 32 },
    [{ ...swiss, phaseRoundMode: 'dynamic', phaseCutoff: topEight }, playoff],
  ],
  [
    '2-Day event',
    'two_day',
    { format: 'standard', playerCapacity: 512 },
    [
      {
        ...swiss,
        phaseRoundMode: 'fixed',
        phaseTotalRounds: 9,
        phaseCutoff: { kind: 'X_points_or_more', matchPoints: 18 },
        powerPairFinalRound: false,
      },
      {
        ...swiss,
        phaseRoundMode: 'fixed',
        phaseTotalRounds: 6,
        phaseCutoff: topEight,
      },
      playoff,
    ],
  ],
])('the %s structure creates its event', async (name, id, event, phases) => {
  await open()
  change('start', '2027-05-10T10:00')
  expect(picked()).toBe('Swiss only')
  pick(id)
  expect(picked()).toBe(name)
  await submit()
  // Exact phases: power pairing is on unless the payload turns it off.
  expect(create).toHaveBeenCalledWith(
    expect.objectContaining({
      ...event,
      phases: phases.map((phase, index) => ({
        phaseOrder: index + 1,
        ...phase,
      })),
    }),
  )
})

function pickOption(id: string, value: string) {
  const native = document
    .getElementById(id)!
    .parentElement!.querySelector('select')!
  act(() => {
    native.value = value
    native.dispatchEvent(new Event('change', { bubbles: true }))
  })
}
function pickFormat(format: string) {
  pickOption('tournament-format', format)
}

test('Draft fixes the format and size, then gives back the organizer’s own', async () => {
  await open()
  pick('two_day')
  expect(input('capacity').value).toBe('512')
  change('capacity', '64')
  pickFormat('modern')
  pick('draft')
  expect(input('capacity').value).toBe('8')
  expect(input('capacity').disabled).toBe(true)
  expect(input('format').textContent).toBe('draft')
  expect(input('format').disabled).toBe(true)
  pick('swiss_top_8')
  expect(input('capacity').value).toBe('64')
  expect(input('capacity').disabled).toBe(false)
  expect(input('format').textContent).toBe('modern')
  expect(input('format').disabled).toBe(false)

  // The same after customizing Draft, or choosing its format, in Advanced.
  pick('draft')
  press('Advanced')
  pickOption('phase-1-match-structure', '1')
  press('Simple')
  expect(picked()).toBe('Custom')
  pick('swiss')
  expect(input('capacity').value).toBe('64')
  expect(input('format').textContent).toBe('modern')
  press('Advanced')
  pickFormat('draft')
  press('Simple')
  pick('swiss_top_8')
  expect(input('format').textContent).toBe('modern')
})

test('a Draft can start on demand from Simple, and keeps that in Advanced', async () => {
  await open()
  pick('draft')
  change('start', '2027-05-10T10:00')
  act(() => input('on-demand').click())
  expect(container.textContent).toContain('Players needed to start')
  expect(input('capacity').disabled).toBe(true)
  act(() => input('keep-running').click())
  change('lastStart', '20:00')
  press('Advanced')
  expect(input('day').value).toBe('2027-05-10')
  expect(input('lastStart').value).toBe('20:00')
  press('Simple')
  expect(picked()).toBe('Draft')
  await submit()
  expect(create).toHaveBeenCalledWith(
    expect.objectContaining({
      format: 'draft',
      playerCapacity: 8,
      onDemand: expect.anything(),
      repeats: false,
    }),
  )
})

test('a cleared capacity takes the next structure’s suggestion', async () => {
  await open()
  change('capacity', '64')
  pick('draft')
  pick('swiss')
  expect(input('capacity').value).toBe('64')
  change('capacity', '')
  pick('two_day')
  expect(input('capacity').value).toBe('512')
})

test('settings the format hides never make a structure Custom', async () => {
  await open()
  change('start', '2027-05-10T10:00')
  const toggle = (id: string) => act(() => document.getElementById(id)!.click())
  pick('swiss_top_8')
  press('Advanced')
  toggle('phase-1-player-meeting')
  pickFormat('draft')
  toggle('phase-2-draft')
  pickFormat('modern')
  // The meeting is in view again, and the decks setting isn't.
  toggle('phase-1-player-meeting')
  expect(document.getElementById('phase-2-draft')).toBeNull()
  press('Simple')
  expect(picked()).toBe('Swiss + Top 8')
  await submit()
  expect(create.mock.lastCall![0].phases[1]).not.toHaveProperty('keepDecks')
})

test('a drafting phase ignores the meeting it can’t show', async () => {
  await open()
  pick('draft')
  press('Advanced')
  pickFormat('modern')
  act(() => document.getElementById('phase-1-player-meeting')!.click())
  pickFormat('draft')
  expect(document.getElementById('phase-1-player-meeting')).toBeNull()
  press('Simple')
  expect(picked()).toBe('Draft')
})

test('every format but draft offers power pairing', async () => {
  await open()
  change('start', '2027-05-10T10:00')
  pick('draft')
  expect(container.textContent).not.toContain('power paired')
  pick('two_day')
  pickFormat('sealed')
  expect(picked()).toBe('2-Day event')
  expect(container.textContent).toContain('last Swiss round is power paired')
  press('Advanced')
  const boxes = () => container.querySelectorAll('[id$="-power-pairing"]')
  expect(boxes()).toHaveLength(2)
  pickFormat('draft')
  expect(boxes()).toHaveLength(0)
  await submit()
  for (const phase of create.mock.lastCall![0].phases)
    expect(phase).not.toHaveProperty('powerPairFinalRound')
})

test('typing a custom draft’s capacity through 8 never locks the field', async () => {
  await open()
  pick('draft')
  press('Advanced')
  change('capacity', '16')
  press('Simple')
  expect(picked()).toBe('Custom')
  change('capacity', '8')
  expect(picked()).toBe('Draft')
  expect(input('capacity').disabled).toBe(false)
  change('capacity', '80')
  expect(picked()).toBe('Custom')
})

test('an invalid phase setting keeps Advanced open until it is fixed', async () => {
  await open()
  press('Advanced')
  const rounds = () =>
    container.querySelector<HTMLInputElement>('#phase-1-total-rounds')
  for (const value of ['4.5', '']) {
    changeField(rounds()!, value)
    press('Simple')
    expect(rounds()?.value).toBe(value)
  }
  changeField(rounds()!, '5')
  press('Simple')
  expect(rounds()).toBeNull()
  expect(picked()).toBe('Custom')

  // The backend refuses a cut to more players than a tournament holds.
  pick('swiss_top_8')
  press('Advanced')
  const cut = () =>
    container.querySelector<HTMLInputElement>('#phase-1-cutoff-value')
  changeField(cut()!, '2049')
  press('Simple')
  expect(cut()?.value).toBe('2049')
})

test('each mode tab controls a panel on the page', async () => {
  await open()
  const tabs = Array.from(container.querySelectorAll('[role=tab]'))
  expect(tabs).toHaveLength(2)
  for (const tab of tabs)
    expect(
      document.getElementById(tab.getAttribute('aria-controls')!),
    ).not.toBeNull()
})

test('Advanced starts from the structure, and Simple keeps what it changed', async () => {
  await open()
  change('start', '2027-05-10T10:00')
  pick('two_day')
  press('Advanced')
  expect(input('name').value).toBe('Modern')
  const power = () =>
    Array.from(
      container.querySelectorAll('[id$="-power-pairing"]'),
      (box) => box.getAttribute('aria-checked') === 'true',
    )
  expect(power()).toEqual([false, true])
  // A round trip without edits is still the structure.
  press('Simple')
  expect(picked()).toBe('2-Day event')

  press('Advanced')
  act(() =>
    container
      .querySelector<HTMLButtonElement>('#phase-1-power-pairing')!
      .click(),
  )
  act(() => input('test-event').click())
  press('Simple')
  expect(picked()).toBe('Custom')
  expect(container.textContent).toContain('Uses your setup from Advanced')
  expect(container.textContent).toContain(
    'Also set in Advanced: mark as test event.',
  )
  await submit()
  const [{ phases, isTestEvent }] = create.mock.lastCall!
  expect(isTestEvent).toBe(true)
  expect(phases).toHaveLength(3)
  expect(phases[0]).not.toHaveProperty('powerPairFinalRound')
  pick('swiss')
  expect(picked()).toBe('Swiss only')
  expect(container.textContent).not.toContain('Uses your setup from Advanced')
})

test('registration has no closing time unless the organizer sets one', async () => {
  await open(convention)
  expect(input('registration-closes').value).toBe('')
  await submit()
  expect(create.mock.lastCall![0].registrationClosesAt).toBeUndefined()
})

test('a closing time is read in the event’s zone, and on demand has none', async () => {
  await open(convention)
  change('registration-closes', '2027-11-06T18:00')
  await submit()
  expect(create.mock.lastCall![0].registrationClosesAt).toBe(
    Date.parse('2027-11-06T22:00Z'),
  )
  await act(() => root.unmount())
  root = createRoot(container)
  await open(convention)
  change('registration-closes', '2027-11-06T18:00')
  act(() => input('on-demand').click())
  expect(input('registration-closes')).toBeNull()
})
