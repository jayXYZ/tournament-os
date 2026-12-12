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
  PublishTournamentButton: () => null,
}))
vi.mock('./settings/visibility-select', () => ({
  VisibilitySelect: () => null,
}))
vi.mock('@/components/player-controller/decklist/decklist-editor', () => ({
  DecklistEditor: () => null,
}))

const standardWindow = {
  from: Date.UTC(2026, 11, 12),
  expires: Date.UTC(2026, 11, 19),
}
const tournament = {
  _id: 't1',
  name: 'Standard',
  playerCapacity: 16,
  startDate: Date.UTC(2027, 0, 2),
  format: 'standard',
  lifecycle: 'registration',
  decklistRequired: true,
  enforceDecklistLegality: true,
  decklistDeadline: Date.UTC(2027, 0, 1),
} as Doc<'tournaments'>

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
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

test('an untouched deadline is omitted, clearing sends null and disabling collection omits the cutoff', async () => {
  act(() =>
    root.render(
      <TournamentSettingsCard
        standardWindow={standardWindow}
        tournament={tournament}
      />,
    ),
  )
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
  expect(container.textContent).toContain('#first')
  expect(container.textContent).toContain('#second')
  act(() => container.querySelectorAll('button')[1].click())
  expect(inspect).toHaveBeenCalledWith(registrationId)
  query.mockReturnValue({
    playerName: 'Alex',
    revision: 0,
    staffEditable: true,
    isGuest: true,
    decklist: null,
  })
  act(() =>
    root.render(
      <DecklistReview registrationId={registrationId} close={() => {}} />,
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

test('unsupported format shows the blocking policy until staff opts out', async () => {
  act(() =>
    root.render(
      <TournamentSettingsCard
        standardWindow={standardWindow}
        tournament={{ ...tournament, format: 'draft' }}
      />,
    ),
  )
  expect(container.textContent).toContain('Players cannot submit')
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

test('an open review queue refreshes on snapshot replacement and expiry', () => {
  const from = Date.UTC(2026, 11, 20)
  vi.useFakeTimers({ now: from })
  try {
    paginate.mockReturnValue({
      results: [],
      status: 'Exhausted',
      loadMore: vi.fn(),
    })
    const renderWindow = (start: number) =>
      act(() =>
        root.render(
          <FlaggedDecklists
            tournamentId={tournament._id}
            inspect={vi.fn()}
            standardWindow={{ from: start, expires: start + 120000 }}
          />,
        ),
      )
    renderWindow(from - 180000)
    expect(paginate.mock.lastCall?.[1].now).toBe(from - 60000)
    renderWindow(from)
    expect(paginate.mock.lastCall?.[1].now).toBe(from)
    act(() => vi.advanceTimersByTime(60001))
    expect(paginate.mock.lastCall?.[1].now).toBe(from)
    act(() => vi.advanceTimersByTime(60000))
    expect(paginate.mock.lastCall?.[1].now).toBe(from + 120000)
  } finally {
    vi.useRealTimers()
  }
})

test('staff see an advance warning if the submission window outlasts coverage', () => {
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 13) })
  try {
    act(() =>
      root.render(
        <TournamentSettingsCard
          standardWindow={standardWindow}
          tournament={tournament}
        />,
      ),
    )
    expect(container.textContent).toContain('submission window extends past')
    act(() =>
      root.render(
        <TournamentSettingsCard
          tournament={tournament}
          standardWindow={{
            ...standardWindow,
            expires: tournament.decklistDeadline!,
          }}
        />,
      ),
    )
    expect(container.textContent).not.toContain(
      'submission window extends past',
    )
    vi.setSystemTime(tournament.decklistDeadline!)
    act(() => window.dispatchEvent(new Event('focus')))
    expect(container.textContent).toContain('Players cannot submit')
    act(() =>
      root.render(
        <TournamentSettingsCard
          tournament={tournament}
          standardWindow={{
            from: Date.UTC(2026, 11, 21),
            expires: Date.UTC(2027, 0, 5),
          }}
        />,
      ),
    )
    expect(container.textContent).toContain('Only verified Standard')
    expect(container.textContent).not.toContain(
      'submission window extends past',
    )
  } finally {
    vi.useRealTimers()
  }
})

test('an empty filtered page advances automatically and shows the verdict at save', () => {
  const loadMore = vi.fn()
  const render = () =>
    act(() =>
      root.render(
        <FlaggedDecklists
          tournamentId={tournament._id}
          inspect={vi.fn()}
          standardWindow={{ from: 0, expires: 1 }}
        />,
      ),
    )
  paginate.mockReturnValue({ results: [], status: 'CanLoadMore', loadMore })
  render()
  expect(loadMore).toHaveBeenCalledWith(8)
  expect(container.textContent).toContain('Checking submissions')
  paginate.mockReturnValue({
    results: [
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
    ],
    status: 'Exhausted',
    loadMore,
  })
  render()
  expect(container.textContent).toContain('needing review (2)')
  expect(container.querySelector('li')?.textContent).toContain(
    'Now unverified · At save illegal',
  )
  expect(loadMore).toHaveBeenCalledTimes(1)
})
