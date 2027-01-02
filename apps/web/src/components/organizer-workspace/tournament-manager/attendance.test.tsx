// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, test, vi } from 'vitest'
import { getFunctionName } from 'convex/server'
import { RegistrationsView } from './registrations-view'
import { AttendanceControl, AttendanceSummary } from './attendance'
import type {
  Doc,
  Id,
} from '@paper-pairings/backend/convex/_generated/dataModel'
import type { ManagedTournament } from '@/components/organizer-workspace/managed-event'
import { unmountDialogRoot } from '@/test/unmount-dialog-root'

const mutate = vi.hoisted(() => vi.fn().mockResolvedValue(null))
const loadMore = vi.hoisted(() => vi.fn())
vi.mock('convex/react', () => ({
  useMutation: () => mutate,
  useConvex: () => ({}),
  usePaginatedQuery: () => ({ status: 'CanLoadMore', results: [], loadMore }),
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    if (args === 'skip') return undefined
    const name = getFunctionName(ref)
    if (name.endsWith('getAttendance'))
      return {
        frozenAtStart: false,
        checkInEnabled: true,
        canRecord: true,
        canConfigure: true,
        checkedIn: 100,
        included: 0,
        awaiting: 2,
      }
    if (name.endsWith('getPairingsBoard'))
      return {
        playersAwaitingDetails: [
          { registrationId: 'unnamed', label: 'new@example.test' },
        ],
      }
    return undefined
  },
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const tournamentId = 'event' as Id<'tournaments'>
const registration = {
  _id: 'abcd1234seat',
  tournamentId,
  attendanceRevision: 4,
} as Doc<'tournamentRegistrations'>
let root: ReturnType<typeof createRoot>
async function mount(element: React.ReactElement) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  await act(() => root.render(element))
}
afterEach(async () => {
  await unmountDialogRoot(root)
  document.body.innerHTML = ''
  mutate.mockClear()
  vi.unstubAllGlobals()
})

function button(label: string, scope: HTMLElement = document.body) {
  const found = Array.from(scope.querySelectorAll('button')).find(
    (item) => item.textContent.trim() === label,
  )
  if (!found) throw new Error(label)
  return found
}

test('confirm one tagged guest and require an override reason', async () => {
  await mount(
    <AttendanceControl registration={registration} name="Sam" editable />,
  )
  const trigger = button('Check in')
  expect(trigger.getAttribute('aria-label')).toContain('Sam #abcd1234')
  trigger.focus()
  await act(() => trigger.click())
  const dialog = document.querySelector<HTMLElement>('[role=dialog]')!
  expect(dialog.textContent).toContain('Sam #abcd1234')
  const input = dialog.querySelector('input')!
  expect(document.activeElement).toBe(button('Check in', dialog))
  const include = button('Include without check-in', dialog)
  expect(include.disabled).toBe(true)
  await act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(input, '  Traffic  ')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(() => include.click())
  expect(mutate).toHaveBeenCalledExactlyOnceWith({
    tournamentId,
    registrationId: registration._id,
    expectedRevision: 4,
    decision: { kind: 'override', reason: 'Traffic' },
  })
})

test('Escape cancels the dialog, and undo submits the observed revision', async () => {
  await mount(
    <AttendanceControl
      registration={{ ...registration, attendance: { kind: 'checked_in' } }}
      name="Sam"
      editable
    />,
  )
  const trigger = button('Undo check-in')
  await act(() => trigger.click())
  await act(() => {
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    )
  })
  expect(document.querySelector('[role=dialog]')).toBeNull()
  expect(mutate).not.toHaveBeenCalled()
  await act(() => trigger.click())
  await act(() =>
    button(
      'Undo check-in',
      document.querySelector<HTMLElement>('[role=dialog]')!,
    ).click(),
  )
  expect(mutate).toHaveBeenCalledExactlyOnceWith({
    tournamentId,
    registrationId: registration._id,
    expectedRevision: 4,
    decision: null,
  })
})

test('announces all three totals and confirms disabling saved decisions', async () => {
  await mount(
    <AttendanceSummary
      tournamentId={tournamentId}
      onShowAwaiting={vi.fn()}
      summary={{
        frozenAtStart: false,
        checkInEnabled: true,
        canConfigure: true,
        canRecord: true,
        checkedIn: 16,
        included: 1,
        awaiting: 0,
      }}
    />,
  )
  const totals = document.querySelector('[role=status]')!.textContent
  expect(totals).toContain('16 checked in')
  expect(totals).toContain('1 included by override')
  expect(totals).toContain('0 awaiting check-in')
  await act(() => button('Turn off check-in').click())
  expect(mutate).not.toHaveBeenCalled()
  await act(() =>
    button(
      'Turn off check-in',
      document.querySelector<HTMLElement>('[role=alertdialog]')!,
    ).click(),
  )
  expect(mutate).toHaveBeenCalledExactlyOnceWith({
    tournamentId,
    enabled: false,
    confirmDisable: true,
  })
})

test('an empty live page advances, and the count clears an unrelated search', async () => {
  const setFilter = vi.fn()
  await mount(
    <RegistrationsView
      tournament={
        {
          publicCode: 'ABC123',
          _id: tournamentId,
          format: 'standard',
          lifecycle: 'upcoming',
          registration: 'open',
        } as ManagedTournament
      }
      filter="awaiting_check_in"
      setFilter={setFilter}
    />,
  )
  expect(loadMore).toHaveBeenCalledExactlyOnceWith(100)
  expect(document.body.textContent).toContain('Loading registrations')
  expect(document.body.textContent).not.toContain(
    'No players awaiting check-in',
  )
  const search = document.querySelector<HTMLInputElement>('input[type=search]')!
  await act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(search, 'Sam')
    search.dispatchEvent(new Event('input', { bubbles: true }))
  })
  expect(search.value).toBe('Sam')
  await act(() => button('2 awaiting check-in').click())
  expect(setFilter).toHaveBeenCalledWith('awaiting_check_in')
  expect(search.value).toBe('')
})

test('registrations list the unnamed entries holding the start', async () => {
  const event = {
    publicCode: 'ABC123',
    _id: tournamentId,
    format: 'standard',
    lifecycle: 'upcoming',
    confirmedRegistrationCount: 12,
    playerCapacity: 32,
  } as ManagedTournament
  await mount(
    <RegistrationsView
      tournament={event}
      filter={undefined}
      setFilter={vi.fn()}
    />,
  )
  expect(document.body.textContent).toContain('12 of 32 registered')
  expect(document.body.textContent).toContain(
    '1 player is awaiting player details',
  )
  expect(document.body.textContent).toContain('new@example.test')
})

test('a reactive decision change returns focus to the same registration', async () => {
  await mount(
    <AttendanceControl
      key={4}
      registration={registration}
      name="Sam"
      editable
    />,
  )
  await act(() => button('Check in').click())
  await act(() =>
    root.render(
      <AttendanceControl
        key={5}
        registration={{
          ...registration,
          attendanceRevision: 5,
          attendance: { kind: 'checked_in' },
        }}
        name="Sam"
        editable
      />,
    ),
  )
  await vi.waitFor(() =>
    expect(document.activeElement).toBe(button('Undo check-in')),
  )
})

test('off-mode shows the setting without suggesting outstanding work', async () => {
  const summary = {
    frozenAtStart: false,
    checkInEnabled: false,
    canRecord: false,
    canConfigure: true,
    checkedIn: 0,
    included: 0,
    awaiting: 17,
  }
  await mount(
    <AttendanceSummary
      tournamentId={tournamentId}
      onShowAwaiting={vi.fn()}
      summary={summary}
    />,
  )
  expect(button('Enable check-in')).toBeDefined()
  expect(document.body.textContent).not.toContain('awaiting check-in')
  await act(() =>
    root.render(
      <AttendanceSummary
        tournamentId={tournamentId}
        onShowAwaiting={vi.fn()}
        summary={{ ...summary, canConfigure: false }}
      />,
    ),
  )
  expect(document.body.textContent).toBe('')
})

test('a seat shows its time left to check in, and a line has no totals', async () => {
  const line = (open: boolean) => (
    <AttendanceSummary
      line
      tournamentId={tournamentId}
      onShowAwaiting={vi.fn()}
      summary={{
        frozenAtStart: false,
        checkInEnabled: true,
        canRecord: true,
        canConfigure: open,
        checkedIn: 0,
        included: 0,
        awaiting: 20,
      }}
    />
  )
  await mount(
    <AttendanceControl
      registration={{ ...registration, checkInBy: Date.now() + 90_000 }}
      name="Sam"
      editable
    />,
  )
  expect(document.body.textContent).toMatch(/1:3[01] left to check in/)
  await act(() => root.render(line(true)))
  expect(document.body.textContent).toContain('replaced by the next player')
  expect(document.body.textContent).not.toContain('awaiting check-in')
  await act(() => root.render(line(false)))
  expect(document.body.textContent).toBe('')
})
