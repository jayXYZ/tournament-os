// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import {
  DecklistReview,
  FlaggedDecklists,
  MissingDecklists,
} from './decklist-review'
import { TournamentSettingsCard } from './settings/tournament-settings-card'
import type {
  Doc,
  Id,
} from '@paper-pairings/backend/convex/_generated/dataModel'
import type { ManagedTournament } from '@/components/organizer-workspace/managed-event'
import { unmountDialogRoot } from '@/test/unmount-dialog-root'

const { mutate, query, paginate } = vi.hoisted(() => ({
  mutate: vi.fn(),
  query: vi.fn(),
  paginate: vi.fn(),
}))
vi.mock('convex/react', () => ({
  useQuery: query,
  useMutation: () => mutate,
  usePaginatedQuery: paginate,
}))
vi.mock('./settings/publish-tournament-button', () => ({
  PublishTournamentButton: () => (
    <button type="button" data-publish>
      Publish
    </button>
  ),
}))
vi.mock('./settings/visibility-select', () => ({
  VisibilitySelect: () => null,
}))
vi.mock('@/components/player-controller/decklist/decklist-editor', () => ({
  DecklistEditor: () => null,
}))

const tournament = {
  _id: 't1',
  name: 'Standard',
  playerCapacity: 16,
  startDate: Date.UTC(2027, 0, 2),
  timeZone: 'America/New_York',
  format: 'standard',
  lifecycle: 'upcoming',
  registration: 'open',
  registrationRequiresApproval: false,
  decklistRequired: true,
  enforceDecklistLegality: true,
  decklistDeadline: Date.UTC(2027, 0, 1),
} as ManagedTournament

let container: HTMLDivElement
let root: ReturnType<typeof createRoot>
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
  mutate.mockReset()
  query.mockReset()
  paginate.mockReturnValue({ results: [], status: 'Exhausted' })
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})
afterEach(async () => {
  await unmountDialogRoot(root)
  container.remove()
  vi.unstubAllGlobals()
})

function toggle(open: boolean) {
  const details = container.querySelector('details')!
  act(() => {
    details.open = open
    details.dispatchEvent(new Event('toggle'))
  })
}

test('a closed review panel checks nothing and does not read as nothing to review', () => {
  query.mockReturnValue({ version: 'v1', updatedAt: Date.now() })
  // convex/react reports a skipped list as still loading its first page.
  paginate.mockImplementation((_query, args) => ({
    results: [],
    status: args === 'skip' ? 'LoadingFirstPage' : 'Exhausted',
  }))
  act(() =>
    root.render(<FlaggedDecklists tournament={tournament} inspect={vi.fn()} />),
  )
  const summary = () => container.querySelector('summary')?.textContent
  expect(paginate.mock.lastCall![1]).toBe('skip')
  expect(summary()).toBe('Submitted lists needing review · Open to check')
  expect(container.textContent).not.toContain('No submitted lists')
  toggle(true)
  expect(paginate.mock.lastCall![1]).toMatchObject({
    tournamentId: tournament._id,
  })
  expect(summary()).toBe('Submitted lists needing review (0)')
  expect(container.textContent).toContain('No submitted lists need review.')
  toggle(false)
  expect(paginate.mock.lastCall![1]).toBe('skip')
  expect(summary()).toContain('Open to check')
})

test('publication waits for qualifier fields to save', async () => {
  const setup = {
    ...tournament,
    lifecycle: 'setup' as const,
    confirmedRegistrationCount: 0,
  }
  act(() => root.render(<TournamentSettingsCard tournament={setup} />))
  expect(container.querySelector('[data-publish]')).not.toBeNull()
  const select = container.querySelector<HTMLSelectElement>(
    '#registration-publisher + select',
  )!
  act(() => {
    select.value = 'required'
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
  expect(container.textContent).toContain(
    'Save registration fields before publishing',
  )
  expect(container.querySelector('[data-publish]')).toBeNull()
  let finish!: () => void
  const saving = new Promise<void>((resolve) => {
    finish = resolve
  })
  mutate.mockReturnValueOnce(saving)
  act(() => {
    container
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  })
  expect(container.querySelector('[data-publish]')).toBeNull()
  expect(mutate.mock.calls[0][0].registrationFields).toEqual({
    expected: null,
    next: { publisher: 'required', eligibility: 'off' },
  })
  await act(async () => {
    finish()
    await saving
  })
  expect(container.querySelector('[data-publish]')).not.toBeNull()
})

test('the closing time is saved in venue time, cleared, and saved before publishing', async () => {
  const saved = Date.UTC(2027, 0, 1, 17)
  const show = (fields: Partial<ManagedTournament>) =>
    act(() =>
      root.render(
        <TournamentSettingsCard tournament={{ ...tournament, ...fields }} />,
      ),
    )
  const field = () =>
    container.querySelector<HTMLInputElement>('#settings-registration-closes')
  const type = (value: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!.call(field(), value)
      field()!.dispatchEvent(new Event('input', { bubbles: true }))
    })
  const save = async () => {
    await act(() => {
      container
        .querySelector('form')!
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    return mutate.mock.lastCall![0].registrationClosesAt
  }
  const publish = () => container.querySelector('[data-publish]')

  show({ lifecycle: 'setup', registration: 'closed' })
  expect(field()!.value).toBe('')
  expect(await save()).toBeUndefined()
  expect(publish()).not.toBeNull()
  type('2027-01-01T12:00')
  expect(publish()).toBeNull()
  expect(container.textContent).toContain(
    'Save the registration closing time before publishing',
  )
  expect(await save()).toBe(saved)
  expect(publish()).not.toBeNull()

  show({ registrationClosesAt: saved })
  expect(field()!.value).toBe('2027-01-01T12:00')
  expect(container.textContent).not.toContain('won’t open it')
  type('')
  expect(await save()).toBeNull()
  show({ registration: 'closed', registrationClosesAt: saved })
  expect(container.textContent).toContain('won’t open it')
  show({ format: 'registration only' })
  expect(field()).toBeNull()
})

test('editing the venue zone keeps the wall time and saves the corresponding instant', async () => {
  act(() => root.render(<TournamentSettingsCard tournament={tournament} />))
  const start = container.querySelector<HTMLInputElement>('#settings-start')!
  act(() =>
    container
      .querySelector<HTMLButtonElement>('[aria-label="Change time zone"]')!
      .click(),
  )
  const zone = container.querySelector<HTMLSelectElement>('#settings-zone')!
  expect(start.value).toBe('2027-01-01T19:00')
  act(() => {
    zone.value = 'America/Los_Angeles'
    zone.dispatchEvent(new Event('change', { bubbles: true }))
  })
  expect(start.value).toBe('2027-01-01T19:00')
  await act(() => {
    container
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  })
  expect(mutate.mock.calls[0][0]).toMatchObject({
    timeZone: 'America/Los_Angeles',
    startDate: Date.UTC(2027, 0, 2, 3),
  })
})

test('joining a convention drops an unsaved zone and keeps the other edits', async () => {
  const changeZone = () =>
    container.querySelector<HTMLButtonElement>(
      '[aria-label="Change time zone"]',
    )
  act(() => root.render(<TournamentSettingsCard tournament={tournament} />))
  act(() => changeZone()!.click())
  const zone = container.querySelector<HTMLSelectElement>('#settings-zone')!
  act(() => {
    zone.value = 'Asia/Tokyo'
    zone.dispatchEvent(new Event('change', { bubbles: true }))
  })
  act(() =>
    container
      .querySelector<HTMLButtonElement>('#settings-registration-approval')!
      .click(),
  )
  const conventionId = 'con' as Doc<'conventions'>['_id']
  act(() =>
    root.render(
      <TournamentSettingsCard tournament={{ ...tournament, conventionId }} />,
    ),
  )
  expect(changeZone()).toBeNull()
  expect(container.textContent).toContain(
    `Times are in ${tournament.timeZone}, the convention’s time zone.`,
  )
  const notice = 'venue and time zone changes were removed'
  expect(container.textContent).toContain(notice)
  // Another edit keeps the notice, and detaching never restores the zone.
  const name = container.querySelector<HTMLInputElement>('#settings-name')!
  act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(name, 'Renamed')
    name.dispatchEvent(new Event('input', { bubbles: true }))
  })
  expect(container.textContent).toContain(notice)
  act(() => root.render(<TournamentSettingsCard tournament={tournament} />))
  expect(changeZone()).not.toBeNull()
  expect(container.textContent).toContain(
    `Times are in ${tournament.timeZone}.`,
  )
  await act(() => {
    container
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  })
  // The schedule is untouched again, so the save leaves it out.
  expect(mutate.mock.calls[0][0]).toMatchObject({
    name: 'Renamed',
    registrationRequiresApproval: true,
  })
  expect(mutate.mock.calls[0][0]).not.toHaveProperty('timeZone')
  expect(mutate.mock.calls[0][0]).not.toHaveProperty('startDate')
  expect(container.textContent).not.toContain(notice)
})

test('an unrelated save preserves a live venue correction by another organizer', async () => {
  const render = (timeZone: string, startDate: number) =>
    act(() =>
      root.render(
        <TournamentSettingsCard
          tournament={{ ...tournament, timeZone, startDate }}
        />,
      ),
    )
  render('America/New_York', Date.UTC(2027, 0, 2, 15))
  const start = container.querySelector<HTMLInputElement>('#settings-start')!
  expect(start.value).toBe('2027-01-02T10:00')
  act(() =>
    container
      .querySelector<HTMLButtonElement>('#settings-registration-approval')!
      .click(),
  )
  render('America/Los_Angeles', Date.UTC(2027, 0, 2, 18))
  expect(container.textContent).toContain('Times are in America/Los_Angeles.')
  expect(start.value).toBe('2027-01-02T10:00')
  render('America/Los_Angeles', Date.UTC(2027, 0, 2, 18, 30))
  expect(start.value).toBe('2027-01-02T10:30')
  await act(() => {
    container
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  })
  const args = mutate.mock.calls[0][0]
  expect(args.registrationRequiresApproval).toBe(true)
  expect(args).not.toHaveProperty('timeZone')
  expect(args).not.toHaveProperty('startDate')
})

test('an on-demand event edits its hours, and an unrelated save leaves them alone', async () => {
  const submit = () =>
    act(() => {
      container
        .querySelector('form')!
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
  const input = (id: string) =>
    container.querySelector<HTMLInputElement>(`#settings-${id}`)!
  const change = (id: string, value: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!.call(input(id), value)
      input(id).dispatchEvent(new Event('input', { bubbles: true }))
    })
  // Neither kind of event turns into the other.
  act(() => root.render(<TournamentSettingsCard tournament={tournament} />))
  expect(input('on-demand')).toBeNull()
  // Milliseconds the form can't show survive an edit of the other bound.
  const hours = {
    opensAt: Date.UTC(2027, 0, 2, 15),
    closesAt: Date.UTC(2027, 0, 3, 1) + 500,
  }
  act(() =>
    root.render(
      <TournamentSettingsCard
        tournament={{
          ...tournament,
          startDate: hours.closesAt,
          onDemand: hours,
        }}
      />,
    ),
  )
  expect(input('on-demand')).toBeNull()
  expect(input('start')).toBeNull()
  expect(input('day').value).toBe('2027-01-02')
  act(() => input('registration-approval').click())
  await submit()
  expect(mutate.mock.calls[0][0]).not.toHaveProperty('startDate')
  expect(mutate.mock.calls[0][0]).not.toHaveProperty('onDemand')
  change('opens', '09:00')
  await submit()
  expect(mutate.mock.calls[1][0]).toMatchObject({
    onDemand: { opensAt: Date.UTC(2027, 0, 2, 14), closesAt: hours.closesAt },
  })
  expect(mutate.mock.calls[1][0]).not.toHaveProperty('startDate')
})

test('an untouched deadline is omitted, clearing sends null and disabling collection omits the cutoff', async () => {
  act(() => root.render(<TournamentSettingsCard tournament={tournament} />))
  const submit = () =>
    act(() => {
      container
        .querySelector('form')!
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
  await submit()
  expect(mutate.mock.calls[0][0].decklistDeadline).toBeUndefined()
  const deadline = container.querySelector<HTMLInputElement>(
    '#settings-decklist-deadline',
  )!
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    'value',
  )!.set!
  act(() => {
    setter.call(deadline, '')
    deadline.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await submit()
  expect(mutate.mock.calls[1][0].decklistDeadline).toBeNull()
  act(() =>
    container
      .querySelector<HTMLButtonElement>('#settings-decklist-required')!
      .click(),
  )
  await submit()
  expect(mutate.mock.calls[2][0].decklistRequired).toBe(false)
  expect(mutate.mock.calls[2][0].decklistDeadline).toBeUndefined()
})

test('same-name entries keep their identity from missing queue to guest exception', async () => {
  const inspect = vi.fn()
  const registrationId = 'second' as Id<'tournamentRegistrations'>
  query.mockReturnValue([
    { registrationId: 'first', playerName: 'Alex' },
    { registrationId, playerName: 'Alex' },
  ])
  act(() =>
    root.render(<MissingDecklists tournament={tournament} inspect={inspect} />),
  )
  expect(query).toHaveBeenLastCalledWith(expect.anything(), 'skip')
  expect(container.textContent).toContain('Missing decklists · Open to check')
  toggle(true)
  expect(query).toHaveBeenLastCalledWith(expect.anything(), {
    tournamentId: tournament._id,
  })
  expect(container.textContent).toContain('Missing decklists (2)')
  expect(container.textContent).toContain('#first')
  expect(container.textContent).toContain('#second')
  act(() => container.querySelectorAll('button')[1].click())
  expect(inspect).toHaveBeenCalledWith({
    registrationId,
    opener: container.querySelectorAll('button')[1],
  })
  query.mockReturnValue({
    playerName: 'Alex',
    revision: 0,
    staffEditable: true,
    isGuest: true,
    decklist: null,
  })
  act(() =>
    root.render(
      <DecklistReview
        registrationId={registrationId}
        opener={document.body}
        close={() => {}}
      />,
    ),
  )
  expect(document.body.textContent).toContain('#second')
  const excuse = Array.from(document.querySelectorAll('button')).find(
    (button) => button.textContent === 'Excuse guest',
  )
  await act(() => excuse!.click())
  expect(mutate).toHaveBeenCalledWith({
    registrationId,
    expectedRevision: 0,
    exception: 'guest',
  })
})

test('closing a review returns focus to its opener, unless focus has moved on', async () => {
  const [opener, other] = ['opener', 'other'].map((name) => {
    const button = document.createElement('button')
    button.textContent = name
    return container.parentElement!.appendChild(button)
  })
  const closeReview = async (then: () => void) => {
    act(() =>
      root.render(
        <DecklistReview
          registrationId={'first' as Id<'tournamentRegistrations'>}
          opener={opener}
          close={() => {}}
        />,
      ),
    )
    act(() => root.render(null))
    then()
    // Radix returns focus on a timer.
    await new Promise((done) => setTimeout(done))
  }
  await closeReview(() => {})
  expect(document.activeElement).toBe(opener)
  await closeReview(() => other.focus())
  expect(document.activeElement).toBe(other)
  opener.remove()
  other.remove()
})

test('a new page of flagged rows does not redraw the rows before it', () => {
  query.mockReturnValue({ version: 'v1', updatedAt: Date.now() })
  let drawn: Array<string> = []
  const flagged = (registrationId: string) => ({
    registrationId,
    get playerName() {
      drawn.push(registrationId)
      return 'Alex'
    },
    status: 'illegal',
    acceptedStatus: 'illegal',
  })
  const first = flagged('first')
  const inspect = vi.fn()
  const show = (results: Array<unknown>) => {
    paginate.mockReturnValue({ results, status: 'Exhausted' })
    act(() =>
      root.render(
        <FlaggedDecklists tournament={tournament} inspect={inspect} />,
      ),
    )
  }
  show([first])
  toggle(true)
  expect(drawn).toContain('first')
  drawn = []
  show([first, flagged('second')])
  expect(container.querySelectorAll('[role=listitem]')).toHaveLength(2)
  expect(new Set(drawn)).toEqual(new Set(['second']))
})

test('missing rows are not drawn again when only the panel changes', () => {
  let drawn = 0
  const rows = [
    {
      registrationId: 'first',
      get playerName() {
        drawn++
        return 'Alex'
      },
    },
  ]
  query.mockReturnValue(rows)
  const inspect = vi.fn()
  const show = (lifecycle: 'upcoming' | 'completed') =>
    act(() =>
      root.render(
        <MissingDecklists
          tournament={{ ...tournament, lifecycle }}
          inspect={inspect}
        />,
      ),
    )
  show('upcoming')
  toggle(true)
  expect(drawn).toBeGreaterThan(0)
  drawn = 0
  show('completed')
  expect(container.textContent).toContain('Player submissions closed.')
  expect(drawn).toBe(0)
})

test('Limited events explain pool review and allow staff to opt out of the minimum', async () => {
  act(() =>
    root.render(
      <TournamentSettingsCard
        tournament={{ ...tournament, format: 'draft' }}
      />,
    ),
  )
  expect(container.textContent).toContain('at least 40 maindeck cards')
  act(() =>
    container.querySelector<HTMLButtonElement>('#enforce-legality')!.click(),
  )
  expect(container.textContent).toContain('Manual review')
  await act(() => {
    container
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  })
  expect(mutate.mock.calls[0][0]).toMatchObject({
    tournamentId: tournament._id,
    enforceDecklistLegality: false,
  })
})

test('constructed events allow unverified lists for staff review', () => {
  query.mockReturnValue({ updatedAt: Date.now(), delayed: true })
  act(() =>
    root.render(
      <TournamentSettingsCard
        tournament={{ ...tournament, format: 'modern' }}
      />,
    ),
  )
  expect(container.textContent).toContain('Lists we can’t verify go to staff')
  expect(container.textContent).toContain('Card updates are delayed')
})

test('an empty queue is not an all-clear while stored flags are being rechecked', () => {
  query.mockReturnValue({ version: 'v1', updatedAt: Date.now() })
  const render = (decklistRecheck?: number) =>
    act(() =>
      root.render(
        <FlaggedDecklists
          tournament={{ ...tournament, decklistRecheck }}
          inspect={vi.fn()}
        />,
      ),
    )
  render(1)
  toggle(true)
  expect(container.textContent).toContain('Checking submissions')
  expect(container.textContent).toContain('may still change')
  expect(container.textContent).not.toContain('No submitted lists need review')
  // New card data is out, but the recheck has not reached this event yet.
  query.mockReturnValue({
    version: 'v2',
    updatedAt: Date.now(),
    rechecking: true,
  })
  render()
  expect(container.textContent).not.toContain('No submitted lists need review')
  query.mockReturnValue({ version: 'v2', updatedAt: Date.now() })
  render()
  expect(container.textContent).toContain('needing review (0)')
  expect(container.textContent).toContain('No submitted lists need review')
})

test('a long list stops loading by itself and shows the verdict at save', () => {
  const loadMore = vi.fn()
  const render = () =>
    act(() =>
      root.render(
        <FlaggedDecklists tournament={tournament} inspect={vi.fn()} />,
      ),
    )
  const more = () =>
    Array.from(container.querySelectorAll('button')).find((button) =>
      /^Load(ing…| more)$/.test(button.textContent),
    )
  query.mockReturnValue({ version: 'v1', updatedAt: Date.now() })
  paginate.mockImplementation((_query, args) => ({
    results: [],
    status: args === 'skip' ? 'LoadingFirstPage' : 'CanLoadMore',
    loadMore,
  }))
  render()
  expect(loadMore).not.toHaveBeenCalled()
  // Pages emptied by dropped players are skipped, but never without limit.
  toggle(true)
  const lookahead = loadMore.mock.calls.length
  expect(lookahead).toBeGreaterThan(0)
  expect(lookahead).toBeLessThanOrEqual(5)
  render()
  expect(loadMore).toHaveBeenCalledTimes(lookahead)
  expect(container.textContent).not.toContain('No submitted lists need review')

  const results = [
    {
      playerName: 'Alex',
      registrationId: 'first',
      status: 'unverified',
      acceptedStatus: 'legal',
    },
    {
      playerName: 'Joe',
      registrationId: 'second',
      status: 'unverified',
      acceptedStatus: 'illegal',
    },
  ]
  paginate.mockReturnValue({ results, status: 'CanLoadMore', loadMore })
  loadMore.mockClear()
  render()
  expect(container.textContent).toContain('needing review (2+)')
  expect(loadMore).not.toHaveBeenCalled()
  act(() => more()!.click())
  expect(loadMore).toHaveBeenCalled()
  // The button keeps its place, and keyboard focus, while the page loads.
  paginate.mockReturnValue({ results, status: 'LoadingMore', loadMore })
  loadMore.mockClear()
  render()
  expect(more()!.textContent).toBe('Loading…')
  act(() => more()!.click())
  expect(loadMore).not.toHaveBeenCalled()
  paginate.mockReturnValue({ results, status: 'Exhausted', loadMore })
  render()
  expect(container.textContent).toContain('needing review (2)')
  expect(more()).toBeUndefined()
  expect(container.querySelector('[role=listitem]')?.textContent).toContain(
    'Now unverified · At save illegal',
  )
})

test('publication defaults, private lists, collection off and a locked event', () => {
  const show = (settings: Partial<ManagedTournament>) =>
    act(() =>
      root.render(
        <TournamentSettingsCard tournament={{ ...tournament, ...settings }} />,
      ),
    )
  const field = (name: string) =>
    container.querySelector<HTMLButtonElement>('#settings-' + name)
  show({})
  expect(field('pairings-audience')?.textContent).toBe('Event page visitors')
  expect(field('standings-audience')?.textContent).toBe('Event page visitors')
  expect(field('decklist-publication')?.textContent).toBe(
    'At tournament completion',
  )
  expect(field('decklist-audience')?.textContent).toBe('Event page visitors')
  show({ decklistPublication: 'private' })
  expect(field('decklist-audience')).toBeNull()
  show({ decklistRequired: false })
  expect(field('decklist-publication')).toBeNull()
  expect(field('decklist-audience')).toBeNull()
  show({})
  act(() => field('decklist-required')!.click())
  expect(field('decklist-publication')).toBeNull()
  show({
    lifecycle: 'in_progress',
    pairingsAudience: 'registered',
    decklistPublication: 'start',
  })
  expect(field('decklist-required')?.getAttribute('aria-checked')).toBe('true')
  expect(field('pairings-audience')?.textContent).toBe('Registered players')
  expect(field('decklist-publication')?.textContent).toBe('At tournament start')
  for (const name of [
    'pairings-audience',
    'standings-audience',
    'decklist-publication',
    'decklist-audience',
  ])
    expect(field(name)?.disabled).toBe(true)
})

test('choosing a saved venue locks the zone and saves its local start', async () => {
  paginate.mockReturnValue({
    results: [
      {
        _id: 'hall',
        timeZone: 'America/Los_Angeles',
        address: {
          name: 'Games Hall',
          street: '1 Pine',
          city: 'Oakland',
          region: 'CA',
          country: 'US',
          postalCode: '',
        },
      },
    ],
  })
  act(() => root.render(<TournamentSettingsCard tournament={tournament} />))
  expect(container.querySelectorAll('#settings-venue')).toHaveLength(1)
  const venue = container.querySelector<HTMLSelectElement>(
    'select#settings-venue',
  )!
  expect(venue.disabled).toBe(false)
  act(() => {
    venue.value = 'hall'
    venue.dispatchEvent(new Event('change', { bubbles: true }))
  })
  expect(container.textContent).toContain(
    'Times are in America/Los_Angeles, the venue’s time zone.',
  )
  expect(container.querySelector('[aria-label="Change time zone"]')).toBeNull()
  expect(container.textContent).toContain('Games Hall, 1 Pine, Oakland, CA, US')
  await act(() => {
    container
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  })
  expect(mutate.mock.calls[0][0]).toMatchObject({
    venue: 'hall',
    timeZone: 'America/Los_Angeles',
    startDate: Date.UTC(2027, 0, 2, 3),
  })
})

test('a venue in the same zone leaves on-demand hours alone', async () => {
  paginate.mockReturnValue({
    results: [
      {
        _id: 'hall',
        timeZone: 'America/New_York',
        address: {
          name: 'East Hall',
          street: '4 Elm',
          city: 'Rye',
          region: 'NY',
          postalCode: '',
          country: 'US',
        },
      },
    ],
  })
  // From 1:45 to the second 1:15 as clocks go back, which wall times can't say.
  const fold = {
    opensAt: Date.parse('2027-11-07T05:45Z'),
    closesAt: Date.parse('2027-11-07T06:15Z'),
  }
  act(() =>
    root.render(
      <TournamentSettingsCard
        tournament={{ ...tournament, startDate: fold.closesAt, onDemand: fold }}
      />,
    ),
  )
  const venue = container.querySelector<HTMLSelectElement>('#settings-venue')!
  act(() => {
    venue.value = 'hall'
    venue.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await act(() => {
    container
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  })
  expect(mutate.mock.calls[0][0]).toMatchObject({ venue: 'hall' })
  expect(mutate.mock.calls[0][0]).not.toHaveProperty('onDemand')
})

test('a same-zone venue draft saves the start shown after another organizer moves the event across zones', async () => {
  const venue = {
    name: 'East Hall',
    street: '4 Elm',
    city: 'Rye',
    region: 'NY',
    postalCode: '',
    country: 'US',
  }
  paginate.mockReturnValue({
    results: [{ _id: 'east', timeZone: 'America/New_York', address: venue }],
  })
  const render = (timeZone: string, hour: number) =>
    act(() =>
      root.render(
        <TournamentSettingsCard
          tournament={{
            ...tournament,
            timeZone,
            startDate: Date.UTC(2027, 0, 2, hour),
          }}
        />,
      ),
    )
  render('America/New_York', 15)
  const select = container.querySelector<HTMLSelectElement>('#settings-venue')!
  act(() => {
    select.value = 'east'
    select.dispatchEvent(new Event('change', { bubbles: true }))
  })
  render('America/Los_Angeles', 18)
  expect(
    container.querySelector<HTMLInputElement>('#settings-start')!.value,
  ).toBe('2027-01-02T10:00')
  expect(container.textContent).toContain('Times are in America/New_York,')
  await act(() => {
    container
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  })
  expect(mutate.mock.calls[0][0]).toMatchObject({
    venue: 'east',
    timeZone: 'America/New_York',
    startDate: Date.UTC(2027, 0, 2, 15),
  })
})
