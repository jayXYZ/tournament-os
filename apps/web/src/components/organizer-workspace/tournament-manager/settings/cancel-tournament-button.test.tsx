// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { CancelTournamentButton } from './cancel-tournament-button'
import type { Root } from 'react-dom/client'
import type { ManagedTournament } from '@/components/organizer-workspace/managed-event'
import { unmountDialogRoot } from '@/test/unmount-dialog-root'

const hour = 3_600_000
const today = { opensAt: Date.now() - hour, closesAt: Date.now() + hour }
vi.mock('convex/react', () => ({
  useQuery: () => ({ repeats: true, repeatHours: today }),
  useMutation: () => vi.fn(),
}))

let root: Root
let container: HTMLDivElement
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})
afterEach(async () => {
  await unmountDialogRoot(root)
  container.remove()
  vi.unstubAllGlobals()
})

// The same rule as the backend's sessionTakenAway.
test.each<[string, Partial<ManagedTournament>, boolean]>([
  ['with room', {}, true],
  ['with room, its registration closed', { registration: 'closed' }, true],
  ['not yet published', { lifecycle: 'setup' }, true],
  ['that is full', { confirmedRegistrationCount: 2 }, false],
  [
    'that opens later',
    { onDemand: { opensAt: today.closesAt - 1, closesAt: today.closesAt } },
    false,
  ],
  ['for invited players', { inviteOnly: true }, false],
  ['under way', { lifecycle: 'in_progress' }, false],
])('cancelling a session %s', (_, change, warns) => {
  act(() =>
    root.render(
      <CancelTournamentButton
        tournament={
          {
            _id: 'session',
            seriesId: 'series',
            name: 'Pod',
            format: 'draft',
            lifecycle: 'upcoming',
            registration: 'open',
            onDemand: today,
            confirmedRegistrationCount: 1,
            playerCapacity: 2,
            ...change,
          } as ManagedTournament
        }
      />,
    ),
  )
  act(() => container.querySelector('button')!.click())
  const text = document.querySelector(
    '[role="alertdialog"], [role="dialog"]',
  )!.textContent
  expect(text).toContain('Cancel Pod?')
  expect(text.includes('Keep running turns off')).toBe(warns)
})
