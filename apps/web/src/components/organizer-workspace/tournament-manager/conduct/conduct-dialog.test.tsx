// @vitest-environment jsdom
import { StrictMode, act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { ConductDialog } from './conduct-dialog'
import type { Mode, Subject } from './conduct-dialog'
import type { PairingRow } from '../pairings/pairing-row'

const mocks = vi.hoisted(() => ({
  mutate: vi.fn(),
  session: vi.fn(),
}))
vi.mock('convex/react', () => ({
  useMutation: () => mocks.mutate,
  useQuery: () => mocks.session(),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const subject = {
  tournamentId: 'event',
  registrationId: 'entry-123456',
} as Subject
const players = [
  { id: subject.registrationId, name: 'Guest' },
  { id: 'entry-654321' as Subject['registrationId'], name: 'Guest' },
]
const pairing = {
  match: { _id: 'match', tableNumber: 7 },
  players: [],
} as unknown as PairingRow
const facts = {
  category: 'game_play',
  severity: 'minor',
  infraction: 'Test',
  ruling: 'Private fixture',
  remedy: '',
}
const row = {
  id: 'original',
  originalId: 'original',
  at: 1,
  actor: 'Staff',
  outcome: { kind: 'warning' },
  change: { kind: 'issued', facts },
}
let root: ReturnType<typeof createRoot>
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  root = createRoot(document.body.appendChild(document.createElement('div')))
  mocks.session.mockReturnValue({
    viewer: 'staff',
    live: true,
    name: 'Event',
    expiresAt: null,
  })
  mocks.mutate.mockResolvedValue({ page: [row], isDone: true })
})
afterEach(async () => {
  await act(() => root.unmount())
  document.body.innerHTML = ''
  vi.resetAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})
async function render(mode: Mode, fromTable = false) {
  await act(() =>
    root.render(
      <StrictMode>
        <ConductDialog
          tournamentId={subject.tournamentId}
          mode={mode}
          players={fromTable ? players : [players[0]]}
          pairing={fromTable ? pairing : undefined}
          close={() => {}}
        />
      </StrictMode>,
    ),
  )
}
async function click(name: string) {
  const button = Array.from(document.querySelectorAll('button')).find(
    (b) => b.textContent.trim() === name,
  )
  if (!button) throw new Error('Missing action')
  await act(() => button.click())
}
function fill(name: string, value: string) {
  const field = document.querySelector<HTMLInputElement>(`[name="${name}"]`)
  if (!field) throw new Error('Missing field')
  field.value = value
}
test('duplicate names require an explicit entry and recording never looks up history', async () => {
  await render('record', true)
  expect(document.body.textContent).toContain('Table 7')
  expect(document.querySelector('form')).toBeNull()
  await click('Guest · Entry 123456')
  expect(mocks.mutate).not.toHaveBeenCalled()
  for (const [key, value] of Object.entries(facts)) fill(key, value)
  await click('Record warning')
  expect(mocks.mutate).toHaveBeenCalledExactlyOnceWith({
    ...subject,
    matchId: 'match',
    facts,
  })
})
test('one access per page, prior events only on request, revocation clears open history', async () => {
  mocks.mutate.mockResolvedValueOnce({
    page: [row],
    isDone: false,
    continueCursor: 'next',
  })
  await render('history')
  await render('history')
  expect(mocks.mutate).toHaveBeenCalledTimes(1)
  expect(document.body.textContent).toContain('Private fixture')
  await click('Next page')
  expect(mocks.mutate).toHaveBeenLastCalledWith({
    ...subject,
    paginationOpts: { cursor: 'next', numItems: 5 },
  })
  mocks.mutate.mockResolvedValueOnce({
    page: [
      {
        tournamentId: 'past',
        registrationId: 'other',
        name: 'Earlier',
        startDate: 1,
        expiresAt: null,
      },
    ],
    isDone: true,
  })
  await click('Prior events')
  expect(document.body.textContent).toContain('Earlier')
  expect(document.body.textContent).not.toContain('Private fixture')
  await click('This tournament')
  await click('Amend')
  expect(document.querySelector('textarea')).toBeTruthy()
  mocks.session.mockReturnValue(null)
  await render('history')
  expect(document.querySelector('textarea')).toBeNull()
  expect(document.body.textContent).not.toContain('Private fixture')
})
test('void requires a reason and sends no result or participation changes', async () => {
  await render('history')
  await click('Void')
  await click('Void record')
  expect(mocks.mutate).toHaveBeenCalledTimes(1)
  fill('reason', 'Wrong player')
  await click('Void record')
  expect(mocks.mutate).toHaveBeenNthCalledWith(2, {
    ...subject,
    previousId: 'original',
    change: { kind: 'voided', reason: 'Wrong player' },
  })
})

test('an idle panel hides details exactly at expiry without another access', async () => {
  vi.useFakeTimers()
  mocks.session.mockReturnValue({
    viewer: 'staff',
    name: 'Event',
    live: false,
    expiresAt: Date.now() + 1000,
  })
  await render('history')
  await act(() => {
    vi.advanceTimersByTime(999)
  })
  expect(document.body.textContent).toContain('Private fixture')
  await act(() => {
    vi.advanceTimersByTime(1)
  })
  expect(document.body.textContent).not.toContain('Private fixture')
  expect(mocks.mutate).toHaveBeenCalledTimes(1)
})
