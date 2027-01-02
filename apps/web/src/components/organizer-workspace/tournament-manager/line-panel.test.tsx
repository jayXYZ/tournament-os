// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { getFunctionName } from 'convex/server'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { LinePanel } from './line-panel'
import type { FunctionReference } from 'convex/server'
import type { Root } from 'react-dom/client'
import type { ManagedTournament } from '@/components/organizer-workspace/managed-event'
import { unmountDialogRoot } from '@/test/unmount-dialog-root'

const state = vi.hoisted(() => ({
  calls: vi.fn(),
  series: { upcoming: [] as Array<object>, playing: [] as Array<object> },
}))
vi.mock('convex/react', () => ({
  useQuery: () => state.series,
  useMutation: (ref: FunctionReference<'mutation'>) => (args: unknown) =>
    Promise.resolve(state.calls(getFunctionName(ref), args)),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@tanstack/react-router', () => ({
  Link: ({
    to,
    params,
    children,
  }: {
    to: string
    params: { tournamentId: string }
    children: React.ReactNode
  }) => (
    <a href={to.replace('$tournamentId', params.tournamentId)}>{children}</a>
  ),
}))

let root: Root
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  root = createRoot(document.body.appendChild(document.createElement('div')))
})
afterEach(async () => {
  await unmountDialogRoot(root)
  document.body.innerHTML = ''
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

const show = (fields: Partial<ManagedTournament>) =>
  act(() =>
    root.render(
      <LinePanel
        tournament={
          {
            _id: 'line',
            name: 'Friday Draft',
            seriesId: 'series',
            lifecycle: 'upcoming',
            playerCapacity: 8,
            confirmedRegistrationCount: 6,
            entryFeeCents: 1500,
            onDemand: { opensAt: 0, closesAt: 1 },
            ...fields,
          } as unknown as ManagedTournament
        }
      />,
    ),
  )
const text = () => document.body.textContent
const button = (label: string) =>
  [...document.querySelectorAll('button')]
    .filter((element) => element.textContent.trim() === label)
    .at(-1)!
const click = (label: string) =>
  act(async () => {
    button(label).click()
    await Promise.resolve()
  })

test('creates a session early from whoever is waiting', async () => {
  show({ confirmedRegistrationCount: 1 })
  expect(button('Create session now').disabled).toBe(true)
  show({})
  expect(text()).toContain('6 of 8 players for the next session')
  await click('Create session now')
  expect(text()).toContain('Create a session for 6 players?')
  expect(text()).toContain('The next 2 to join take its empty seats.')
  await click('Create session')
  expect(state.calls).toHaveBeenCalledExactlyOnceWith('series:createSession', {
    tournamentId: 'line',
  })
})

test('closing the line says what happens to everyone in it', async () => {
  show({})
  await click('Close line')
  expect(text()).toContain('Everyone waiting is released without being charged')
  expect(text()).toContain('Sessions already created carry on')
  await click('Close line')
  expect(state.calls).toHaveBeenCalledExactlyOnceWith(
    'tournaments/lifecycle:cancelTournament',
    { tournamentId: 'line' },
  )
  show({ lifecycle: 'cancelled', confirmedRegistrationCount: 0 })
  expect(text()).toContain('The line is closed')
})

test('lists sessions checking in, then those in play', () => {
  const session = {
    timeZone: 'UTC',
    startDate: 0,
    playerCapacity: 8,
    confirmedRegistrationCount: 8,
    registration: 'closed',
  }
  state.series = {
    upcoming: [
      {
        ...session,
        _id: 'b',
        name: 'Friday Draft #2',
        publicCode: 'BBB222',
        lifecycle: 'upcoming',
        formingFrom: 'line',
      },
    ],
    playing: [
      {
        ...session,
        _id: 'a',
        name: 'Friday Draft #1',
        publicCode: 'AAA111',
        lifecycle: 'in_progress',
      },
    ],
  }
  show({})
  const rows = [...document.querySelectorAll('li')]
  expect(
    rows.map((row) => row.querySelector('a')!.getAttribute('href')),
  ).toEqual([
    '/admin/tournaments/BBB222/registrations',
    '/admin/tournaments/AAA111/registrations',
  ])
  expect(rows[0].textContent).toContain('Checking in')
  expect(rows[1].textContent).toContain('In progress')
})
