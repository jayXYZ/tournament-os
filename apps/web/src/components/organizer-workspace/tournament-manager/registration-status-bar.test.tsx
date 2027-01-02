// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { RegistrationStatusBar } from './registration-status-bar'
import { PublishTournamentButton } from './settings/publish-tournament-button'
import type { Root } from 'react-dom/client'
import type { Doc } from '@paper-pairings/backend/convex/_generated/dataModel'

const mutate = vi.hoisted(() => vi.fn(() => Promise.resolve()))
vi.mock('convex/react', () => ({
  useMutation: () => mutate,
  useQuery: () => undefined,
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const tournament = {
  _id: 'event',
  name: 'Friday Night',
  format: 'modern',
  lifecycle: 'upcoming',
  registration: 'open',
  startDate: Date.parse('2099-03-07T00:00Z'),
  timeZone: 'America/New_York',
} as Doc<'tournaments'>
const friday = Date.parse('2099-03-06T23:00Z')

let root: Root
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn()
      unobserve = vi.fn()
      disconnect = vi.fn()
    },
  )
  root = createRoot(document.body.appendChild(document.createElement('div')))
})
afterEach(() => {
  act(() => root.unmount())
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

const show = (fields: Partial<Doc<'tournaments'>> = {}) =>
  act(() =>
    root.render(
      <RegistrationStatusBar tournament={{ ...tournament, ...fields }} />,
    ),
  )
const buttons = () =>
  [...document.querySelectorAll('button')].map((button) => button.textContent)
async function click(label: string) {
  const button = [...document.querySelectorAll('button')]
    .reverse()
    .find((el) => el.textContent === label)
  if (!button) throw new Error(`Missing ${label}`)
  await act(async () => {
    button.click()
    await Promise.resolve()
  })
}
function setTime(value: string) {
  const input = document.querySelector<HTMLInputElement>(
    'input[type="datetime-local"]',
  )!
  act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

test('an organizer closes, opens and schedules registration', async () => {
  show()
  expect(document.body.textContent).toContain('Registration is open')
  await click('Close registration')
  expect(mutate).toHaveBeenLastCalledWith({
    tournamentId: 'event',
    registration: 'closed',
  })

  show({ registration: 'closed', automaticWaitlist: true })
  expect(document.body.textContent).toContain('The waitlist is paused')
  await click('Open registration')
  expect(mutate).toHaveBeenLastCalledWith({
    tournamentId: 'event',
    registration: 'open',
  })
  await click('Set opening time')
  // The venue's Friday 6 PM, whatever zone the organizer is in.
  setTime('2099-03-06T18:00')
  await click('Save')
  expect(mutate).toHaveBeenLastCalledWith({
    tournamentId: 'event',
    registration: { opensAt: friday },
  })

  show({ registration: 'closed', registrationOpensAt: friday })
  expect(document.body.textContent.replaceAll('\u202f', ' ')).toContain(
    'Registration opens Friday, March 6, 2099 at 6:00 PM EST',
  )
  await click('Remove opening time')
  expect(mutate).toHaveBeenLastCalledWith({
    tournamentId: 'event',
    registration: 'closed',
  })
})

test('says when registration will close', () => {
  const closes = 'It closes Friday, March 6, 2099 at 6:00 PM EST.'
  const text = () => document.body.textContent.replaceAll('\u202f', ' ')
  show({ registrationClosesAt: friday })
  expect(text()).toContain(closes)
  show({
    registration: 'closed',
    registrationOpensAt: friday - 1,
    registrationClosesAt: friday,
  })
  expect(text()).toContain(closes)
  show({ registration: 'closed', registrationClosesAt: friday })
  expect(text()).not.toContain('It closes')
})

test('only an upcoming event has controls, and some choices are left out', () => {
  show({ lifecycle: 'in_progress', registration: 'closed' })
  expect(buttons()).toEqual([])
  show({ format: 'registration only' })
  expect(buttons()).toEqual([])
  show({
    registration: 'closed',
    onDemand: { opensAt: 0, closesAt: tournament.startDate },
  })
  expect(buttons()).toEqual(['Let players join'])
  expect(document.body.textContent).toContain('Joining is paused')
  expect(document.body.textContent).toContain('decide applications.')
  show({
    registration: 'closed',
    onDemand: {
      opensAt: tournament.startDate - 1,
      closesAt: tournament.startDate,
    },
  })
  expect(document.body.textContent).toContain(
    'decide applications during the event’s hours.',
  )
  // Past its last start nobody can join, so there is nothing to change.
  show({ onDemand: { opensAt: 0, closesAt: 1 } })
  expect(buttons()).toEqual([])
  show({ registration: 'closed', onDemand: { opensAt: 0, closesAt: 1 } })
  expect(buttons()).toEqual([])
  expect(document.body.textContent).not.toContain('add players')
  // Its line decides who gets in.
  show({
    registration: 'closed',
    formingFrom: 'line' as Doc<'tournaments'>['_id'],
  })
  expect(document.body.textContent).toBe('')
})

test('publishing asks when players can register', async () => {
  act(() =>
    root.render(
      <PublishTournamentButton
        tournament={{ ...tournament, lifecycle: 'setup' }}
      />,
    ),
  )
  const choose = (label: string) =>
    act(() =>
      [...document.querySelectorAll('label')]
        .find((el) => el.textContent === label)!
        .click(),
    )
  await click('Publish')
  await click('Publish')
  expect(mutate).toHaveBeenLastCalledWith({
    tournamentId: 'event',
    registration: 'open',
  })
  await click('Publish')
  choose('Keep closed until I open it')
  await click('Publish')
  expect(mutate).toHaveBeenLastCalledWith({
    tournamentId: 'event',
    registration: 'closed',
  })
  await click('Publish')
  choose('Open at a set time')
  await click('Publish')
  expect(mutate).toHaveBeenCalledTimes(2)
  setTime('2099-03-06T18:00')
  await click('Publish')
  expect(mutate).toHaveBeenLastCalledWith({
    tournamentId: 'event',
    registration: { opensAt: friday },
  })
})

test('publishing says whether registration has a closing time', async () => {
  const text = () => document.body.textContent.replaceAll('\u202f', ' ')
  const publish = (fields: Partial<Doc<'tournaments'>>) =>
    act(() =>
      root.render(
        <PublishTournamentButton
          tournament={{ ...tournament, lifecycle: 'setup', ...fields }}
        />,
      ),
    )
  publish({})
  await click('Publish')
  expect(text()).toContain('Registration has no closing time.')
  publish({ registrationClosesAt: friday })
  expect(text()).toContain(
    'Registration closes Friday, March 6, 2099 at 6:00 PM EST.',
  )
  publish({ onDemand: { opensAt: 0, closesAt: friday } })
  expect(text()).not.toContain('closing time')
})

test('publishing a registration-only event warns that closing is permanent', async () => {
  act(() =>
    root.render(
      <PublishTournamentButton
        tournament={{
          ...tournament,
          lifecycle: 'setup',
          format: 'registration only',
        }}
      />,
    ),
  )
  await click('Publish')
  expect(document.body.textContent).toContain(
    'closing it completes the event for good',
  )
  expect(document.body.textContent).not.toContain('You can change this later')
})
