// @vitest-environment jsdom
import { StrictMode, act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { ConductDialog } from './conduct-dialog'
import type { Mode, Subject } from './conduct-dialog'
import type { PairingRow } from '../pairings/pairing-row'
import { unmountDialogRoot } from '@/test/unmount-dialog-root'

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
  registrationId: '12345678-entry',
} as Subject
const players = [
  { id: subject.registrationId, name: 'Guest' },
  { id: '65432100-entry' as Subject['registrationId'], name: 'Guest' },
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
    confirmed: true,
    live: true,
    name: 'Event',
    expiresAt: null,
  })
  mocks.mutate.mockResolvedValue({ page: [row], isDone: true })
})
afterEach(async () => {
  await unmountDialogRoot(root)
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
  await click('Guest · Entry #12345678')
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

async function choosePenalty(value: string) {
  const field = document.querySelector<HTMLSelectElement>(
    'select[name=penalty]',
  )!
  await act(() => {
    field.value = value
    field.dispatchEvent(new Event('change', { bubbles: true }))
  })
}

async function reviewForfeit() {
  mocks.session.mockReturnValue({
    name: 'Event',
    live: true,
    viewer: 'staff',
    canDisqualify: true,
    matchId: 'match',
    reviewToken: 'current',
    roundNumber: 1,
    tableNumber: 7,
    requiredWins: 2,
    players: players.map((p) => ({
      registrationId: p.id,
      name: p.name,
      status: 'active',
    })),
    kind: null,
  })
  await render('record', true)
  await click('Guest · Entry #12345678')
  for (const [key, value] of Object.entries(facts)) fill(key, value)
  await choosePenalty('forfeit')
  await click('Review penalty')
  expect(mocks.mutate).not.toHaveBeenCalled()
  expect(document.body.textContent).toContain('wins 2–0')
}

test('revocation clears a private ruling and pending penalty confirmation', async () => {
  await reviewForfeit()
  expect(document.body.textContent).toContain('Record forfeit')
  const ruling = document.querySelector<HTMLTextAreaElement>(
    'textarea[name="ruling"]',
  )
  expect(ruling?.value).toBe(facts.ruling)
  mocks.session.mockReturnValue(null)
  await render('record', true)
  expect(document.body.textContent).toContain('This history is unavailable.')
  expect(document.body.textContent).not.toContain('Record forfeit')
  expect(document.querySelector('textarea')).toBeNull()
  expect(mocks.mutate).not.toHaveBeenCalled()
})

test('review locks the selected player and saves the ruling and award in one mutation', async () => {
  await reviewForfeit()
  await click('Record forfeit')
  expect(mocks.mutate).toHaveBeenCalledExactlyOnceWith({
    ...subject,
    facts,
    matchId: 'match',
    penalty: {
      apply: {
        expectedReviewToken: 'current',
        decision: {
          kind: 'forfeit',
          registrationId: subject.registrationId,
          matchId: 'match',
        },
      },
    },
  })
})

test('link an earlier decision without submitting another award', async () => {
  mocks.mutate.mockResolvedValueOnce({
    page: [{ auditEventId: 'award', at: 1, actor: 'Staff', kind: 'dq' }],
    isDone: true,
  })
  await render('record')
  for (const [key, value] of Object.entries(facts)) fill(key, value)
  await choosePenalty('link')
  await act(() =>
    document.querySelector<HTMLInputElement>('input[name=decision]')!.click(),
  )
  await click('Link decision')
  expect(mocks.mutate).toHaveBeenNthCalledWith(2, {
    ...subject,
    facts,
    penalty: { auditEventId: 'award' },
  })
})

test('a registration draft survives a round change and reviews only the new match', async () => {
  const session = { name: 'Event', live: true, viewer: 'staff' }
  mocks.session.mockReturnValue({ ...session, matchId: 'old', tableNumber: 7 })
  await render('record')
  expect(document.body.textContent).toContain('Event only')
  expect(document.body.textContent).not.toContain('Table 7')
  for (const [key, value] of Object.entries(facts)) fill(key, value)
  await choosePenalty('forfeit')
  mocks.session.mockReturnValue(session)
  await render('record')
  await click('Review penalty')
  expect(document.body.textContent).toContain('no longer available')
  mocks.session.mockReturnValue({
    ...session,
    matchId: 'new',
    tableNumber: 3,
    roundNumber: 2,
    reviewToken: 'updated',
    requiredWins: 2,
    kind: null,
    players: players.map((p) => ({
      registrationId: p.id,
      name: p.name,
      status: 'active',
    })),
  })
  await render('record')
  expect(document.body.textContent).toContain('Table 3')
  await click('Review new pairing')
  expect(mocks.mutate).not.toHaveBeenCalled()
  await click('Record forfeit')
  expect(mocks.mutate).toHaveBeenCalledExactlyOnceWith({
    ...subject,
    facts,
    matchId: 'new',
    penalty: {
      apply: {
        expectedReviewToken: 'updated',
        decision: {
          kind: 'forfeit',
          registrationId: subject.registrationId,
          matchId: 'new',
        },
      },
    },
  })
})

test('an entry cancellation closes prior events and permits only local history', async () => {
  await render('history')
  mocks.session.mockReturnValue({
    viewer: 'staff',
    confirmed: false,
    live: false,
    name: 'Event',
    expiresAt: null,
  })
  await render('history')
  expect(document.body.textContent).not.toContain('Prior events')
  expect(document.body.textContent).toContain('Private fixture')
  expect(mocks.mutate).toHaveBeenCalledTimes(1)
})

test('paging through decisions cannot submit an award from a hidden page', async () => {
  let finish!: (value: unknown) => void
  const pending = new Promise((resolve) => {
    finish = resolve
  })
  mocks.mutate
    .mockResolvedValueOnce({
      page: [{ auditEventId: 'award', at: 1, actor: 'Staff', kind: 'dq' }],
      isDone: false,
      continueCursor: 'next',
    })
    .mockReturnValueOnce(pending)
  await render('record')
  for (const [key, value] of Object.entries(facts)) fill(key, value)
  await choosePenalty('link')
  const radio = document.querySelector<HTMLInputElement>(
    'input[name=decision]',
  )!
  await act(() => radio.click())
  await click('Earlier activity')
  await act(() => radio.click())
  expect.soft(radio.matches(':disabled')).toBe(true)
  await act(() => finish({ page: [], isDone: true }))
  expect(document.body.textContent).toContain('No matching decisions')
  await click('Link decision')
  expect(mocks.mutate).toHaveBeenCalledTimes(2)
})
