// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { getFunctionName } from 'convex/server'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { unmountDialogRoot } from '../../../test/unmount-dialog-root'
import { AwaitingPlayerDetailsCard } from './awaiting-player-details-card'
import { RegistrationsView } from './registrations-view'
import type {
  Doc,
  Id,
} from '@paper-pairings/backend/convex/_generated/dataModel'
import type { ManagedTournament } from '@/components/organizer-workspace/managed-event'

const attendance = vi.hoisted(() => vi.fn())
const drop = vi.hoisted(() => vi.fn())
const dropReview = vi.hoisted(() => vi.fn())
const roster = vi.hoisted(() => vi.fn())
vi.mock('convex/react', () => ({
  useMutation: () => drop,
  useConvex: () => ({}),
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    if (args === 'skip') return undefined
    const name = getFunctionName(ref)
    if (name.endsWith('getDropReview')) return dropReview(args)
    if (name.endsWith('getAttendance')) return attendance(args)
    if (name.endsWith('conduct:session'))
      return {
        viewer: 'staff',
        confirmed: true,
        live: true,
        name: 'Event',
        expiresAt: null,
      }
    return undefined
  },
  usePaginatedQuery: roster,
}))
vi.mock('@tanstack/react-router', () => ({ Link: 'a' }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const seat = {
  _id: 'seat',
  tournamentId: 'event',
  participantId: 'guest',
  entryStatus: 'confirmed',
  participationStatus: 'active',
  fixedTable: 37,
}
const active = {
  registration: seat,
  playerName: 'Bo',
  nameEffect: null,
  disqualifyEffect: null,
  approveEffect: null,
  rejectEffect: null,
  waitlistEffect: null,
  dropEffect: 'drop',
  dropToken: 'between-rounds',
}
const cancel = { ...active, dropEffect: 'cancel', dropToken: 'cancel' }
// What the server says about the one entry under review.
const settled = { dropToken: 'reviewed', refundCount: 0, concedes: false }
const paired = { ...settled, concedes: true, dropToken: 'match-1' }

let host: HTMLDivElement
let root: ReturnType<typeof createRoot>
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  attendance.mockReset()
  drop.mockReset()
  dropReview.mockReset()
  dropReview.mockReturnValue(settled)
})
afterEach(async () => {
  await unmountDialogRoot(root)
  host.remove()
  vi.unstubAllGlobals()
})

const dialog = () => document.querySelector('[role=alertdialog]')
const confirmDrop = () =>
  act(() =>
    Array.from(dialog()!.querySelectorAll('button'))
      .find((b) => b.textContent === 'Drop player')!
      .click(),
  )
async function render(
  row: unknown,
  registrationOnly = false,
  registrationFields?: Doc<'tournaments'>['registrationFields'],
) {
  roster.mockReturnValue({ status: 'Exhausted', results: [row] })
  await act(() =>
    root.render(
      <RegistrationsView
        tournament={
          {
            publicCode: 'ABC123',
            _id: 'event',
            registrationFields,
            format: registrationOnly ? 'registration only' : 'standard',
            lifecycle: registrationOnly ? 'upcoming' : 'in_progress',
          } as ManagedTournament
        }
        filter={undefined}
        setFilter={vi.fn()}
      />,
    ),
  )
}
async function selectAction(label: string) {
  await act(() => {
    host
      .querySelector('button[aria-label="Manage Bo"]')!
      .dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
      )
  })
  const item = Array.from(
    document.querySelectorAll<HTMLElement>('[role=menuitem]'),
  ).find((el) => el.textContent.includes(label))!
  if (label === 'Cancel registration')
    expect(document.querySelector('[role=menu]')?.textContent).not.toMatch(
      /fixed table|penalty|disqualify|drop player/i,
    )
  await act(() => item.click())
}

test('a replacement rejection closes the earlier reversal and clears its answers', async () => {
  const fields = { publisher: 'off', eligibility: 'optional' } as const
  const rejected = {
    ...active,
    registration: {
      ...seat,
      entryStatus: 'rejected',
      participationStatus: undefined,
    },
    dropEffect: null,
    dropToken: null,
    approveEffect: 'rejected',
  }
  await render({ ...rejected, filingVersion: 2 }, false, fields)
  await selectAction('Approve registration')
  const check = () =>
    document.querySelector<HTMLInputElement>(
      '[role=dialog] input[type=checkbox]',
    )
  await act(() => check()!.click())
  expect(check()!.checked).toBe(true)
  await render(
    {
      ...rejected,
      filingVersion: 4,
    },
    false,
    fields,
  )
  expect(check()).toBeNull()
  expect(drop).not.toHaveBeenCalled()
  await selectAction('Approve registration')
  expect(check()!.checked).toBe(false)
  const confirm = Array.from(
    document.querySelectorAll<HTMLButtonElement>('[role=dialog] button'),
  ).find((button) => button.textContent === 'Approve registration')!
  await act(() => confirm.click())
  expect(drop).toHaveBeenCalledWith({
    registrationId: 'seat',
    filingVersion: 4,
    expectedRevision: undefined,
    answers: {},
  })
})

test.each([
  ['ineligible', active, { ...active, dropEffect: null, dropToken: null }],
  [
    'another seat',
    active,
    { ...active, registration: { ...seat, _id: 'other' }, dropToken: 'other' },
  ],
  [
    'claimed seat',
    active,
    {
      ...active,
      registration: { ...seat, participantId: 'account' },
      dropToken: 'claimed',
    },
  ],
  [
    'renamed player',
    active,
    { ...active, playerName: 'Ali', dropToken: 'renamed' },
  ],
  ['refund', cancel, { ...cancel, paymentStatus: 'paid', dropToken: 'refund' }],
  ['start', cancel, active],
  ['rewind', active, cancel],
] as const)(
  'dismisses a pending drop after a live change (%s) and requires another review',
  async (_, before, after) => {
    await render(before)
    await selectAction('Drop player')
    expect(dialog()?.textContent).toContain('Drop Bo?')
    await render({ ...before })
    expect(dialog()).not.toBeNull()
    await render(after)
    expect(dialog()).toBeNull()
    await render(before)
    expect(dialog()).toBeNull()
    expect(drop).not.toHaveBeenCalled()
    expect(host.textContent).toContain('Fixed table 37')
    await selectAction('Drop player')
    expect(dialog()?.textContent).toContain('Drop Bo?')
    await confirmDrop()
    expect(drop).toHaveBeenCalledExactlyOnceWith({
      registrationId: seat._id,
      expectedDropToken: 'reviewed',
    })
  },
)

test.each([
  ['new concession', settled, paired],
  ['replacement pairing', paired, { ...paired, dropToken: 'match-2' }],
  ['reported result', paired, settled],
] as const)(
  'dismisses a reviewed drop when its match changes (%s)',
  async (_, before, after) => {
    dropReview.mockReturnValue(before)
    await render(active)
    await selectAction('Drop player')
    expect(dialog()!.textContent.includes('conceded')).toBe(before.concedes)
    dropReview.mockReturnValue(after)
    await render(active)
    expect(dialog()).toBeNull()
    expect(drop).not.toHaveBeenCalled()
    await selectAction('Drop player')
    expect(dialog()!.textContent.includes('conceded')).toBe(after.concedes)
    await confirmDrop()
    expect(drop).toHaveBeenCalledExactlyOnceWith({
      registrationId: seat._id,
      expectedDropToken: after.dropToken,
    })
  },
)

test('staff cannot confirm a drop before they see whether it concedes a match', async () => {
  dropReview.mockReturnValue(undefined)
  await render(active)
  expect(dropReview).not.toHaveBeenCalled()
  await selectAction('Drop player')
  expect(dropReview).toHaveBeenCalledWith({
    registrationId: seat._id,
    expectedDropToken: active.dropToken,
  })
  expect(dialog()?.textContent).toContain('Checking their current match')
  await confirmDrop()
  expect(drop).not.toHaveBeenCalled()
  dropReview.mockReturnValue(paired)
  await render(active)
  expect(dialog()?.textContent).toContain('conceded to their opponent')
  await confirmDrop()
  expect(drop).toHaveBeenCalledExactlyOnceWith({
    registrationId: seat._id,
    expectedDropToken: 'match-1',
  })
})

test('a changed drop review preserves the same entry’s private ruling draft and fixed table', async () => {
  await render(active)
  await selectAction('Record warning or penalty')
  const ruling = () =>
    document.querySelector<HTMLTextAreaElement>('[name=ruling]')!
  ruling().value = 'Unsubmitted ruling'
  await render({ ...active, dropToken: 'changed' })
  expect(ruling().value).toBe('Unsubmitted ruling')
  expect(host.textContent).toContain('Fixed table 37')
  expect(drop).not.toHaveBeenCalled()
})

test('waits for refundable orders and dismisses a changed refund on the same seat', async () => {
  const button = () =>
    dialog()!.querySelector<HTMLButtonElement>(
      '[data-slot=alert-dialog-action]',
    )!
  dropReview.mockReturnValue(undefined)
  await render(cancel)
  await selectAction('Drop player')
  expect(button().disabled).toBe(true)
  expect(dropReview).toHaveBeenCalledWith({
    registrationId: seat._id,
    expectedDropToken: cancel.dropToken,
  })
  dropReview.mockReturnValue({ dropToken: 'reviewed', refundCount: 0 })
  await render(cancel)
  expect(button().disabled).toBe(false)
  dropReview.mockReturnValue({ dropToken: 'older-order', refundCount: 1 })
  await render(cancel)
  expect(dialog()).toBeNull()
  expect(drop).not.toHaveBeenCalled()
  await selectAction('Drop player')
  expect(dialog()?.textContent).toContain('full refund')
  dropReview.mockReturnValue({ dropToken: 'another-order', refundCount: 1 })
  await render(cancel)
  expect(dialog()).toBeNull()
  await selectAction('Drop player')
  await act(() => button().click())
  expect(drop).toHaveBeenCalledExactlyOnceWith({
    registrationId: seat._id,
    expectedDropToken: 'another-order',
  })
})

test('a player with a seat is skipped until they check in', async () => {
  const seated = { ...cancel, registration: { ...seat, checkInBy: 1 } }
  await render(seated)
  await selectAction('Skip player')
  expect(dialog()?.textContent).toContain('Skip Bo?')
  expect(dialog()?.textContent).toContain('the next player in line')
  await act(() =>
    dialog()!
      .querySelector<HTMLButtonElement>('[data-slot=alert-dialog-action]')!
      .click(),
  )
  expect(drop).toHaveBeenCalledExactlyOnceWith({
    registrationId: seat._id,
    expectedDropToken: 'reviewed',
  })
  await render({
    ...seated,
    registration: {
      ...seated.registration,
      attendance: { kind: 'checked_in' },
    },
  })
  await selectAction('Drop player')
  expect(dialog()?.textContent).toContain('Drop Bo?')
})

test('removing a player whose card is on hold says the hold ends', async () => {
  dropReview.mockReturnValue({
    dropToken: 'held',
    refundCount: 0,
    cardHeld: true,
  })
  await render(cancel)
  await selectAction('Drop player')
  expect(dialog()?.textContent).toContain(
    'The hold on their card will be released, or they’ll be refunded in full if they were just charged.',
  )
  expect(dialog()?.textContent).not.toContain('A full refund will be requested')
})

test('the unnamed-entry shortcut drops a stale removal review and requires fresh consent', async () => {
  const registrationId = seat._id as Id<'tournamentRegistrations'>
  const label = 'guest@example.test'
  const renderCard = (dropToken: string | null) =>
    act(() =>
      root.render(
        <AwaitingPlayerDetailsCard
          entrants={[{ registrationId, label, dropToken }]}
        />,
      ),
    )
  const remove = () =>
    host.querySelector<HTMLButtonElement>(
      `button[aria-label="Remove ${label}"]`,
    )!
  await renderCard('original')
  await act(() => remove().click())
  expect(dialog()?.textContent).toContain(`Remove ${label}?`)
  await renderCard('replacement')
  expect(dialog()).toBeNull()
  await renderCard('original')
  expect(dialog()).toBeNull()
  await act(() => remove().click())
  await renderCard(null)
  expect(dialog()).toBeNull()
  expect(remove().disabled).toBe(true)
  expect(drop).not.toHaveBeenCalled()
  await renderCard('current')
  await act(() => remove().click())
  await act(() =>
    dialog()!
      .querySelector<HTMLButtonElement>('[data-slot=alert-dialog-action]')!
      .click(),
  )
  expect(drop).toHaveBeenCalledExactlyOnceWith({
    registrationId,
    expectedDropToken: 'reviewed',
  })
})

test('a new rejection invalidates a pending approval and clears its private answers', async () => {
  const fields = { publisher: 'off', eligibility: 'required' } as const
  const rejected = (admissionRevision: string) =>
    render(
      {
        ...active,
        registration: { ...seat, entryStatus: 'rejected', admissionRevision },
        filingVersion: 3,
        dropEffect: null,
        approveEffect: 'rejected',
      },
      true,
      fields,
    )
  const eligibility = () =>
    document.querySelector<HTMLInputElement>(
      '[role=dialog] input[type=checkbox]',
    )
  await rejected('first')
  await selectAction('Approve registration')
  await act(() => eligibility()!.click())
  await rejected('first')
  expect(eligibility()?.checked).toBe(true)
  await rejected('replacement')
  expect(eligibility()).toBeNull()
  expect(drop).not.toHaveBeenCalled()
  await selectAction('Approve registration')
  expect(eligibility()?.checked).toBe(false)
  await act(() => eligibility()!.click())
  await act(() =>
    Array.from(
      document.querySelectorAll<HTMLButtonElement>('[role=dialog] button'),
    )
      .find((button) => button.textContent === 'Approve registration')!
      .click(),
  )
  expect(drop).toHaveBeenCalledExactlyOnceWith({
    registrationId: seat._id,
    expectedRevision: 'replacement',
    filingVersion: 3,
    answers: { eligible: true },
  })
})

test.each([true, false])(
  're-enrollment clears stale answers (standalone %s)',
  async (registrationOnly) => {
    const fields = { publisher: 'off', eligibility: 'required' } as const
    const cancelled = (admissionRevision: string) =>
      render(
        {
          ...active,
          registration: {
            ...seat,
            entryStatus: 'cancelled',
            admissionRevision,
          },
          dropEffect: null,
          rejectEffect: 'bar',
          canReenrollByEmail: true,
        },
        registrationOnly,
        fields,
      )
    const email = () =>
      document.querySelector<HTMLInputElement>('#enroll-player-email')
    const enter = async () => {
      const input = email()!
      await act(() => {
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          'value',
        )!.set!.call(input, 'bo@example.test')
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await act(() =>
        document
          .querySelector<HTMLInputElement>(
            '[role=dialog] input[type=checkbox]',
          )!
          .click(),
      )
    }
    await cancelled('first')
    await selectAction('Re-enroll by email')
    await enter()
    await cancelled('second')
    expect(email()).toBeNull()
    expect(drop).not.toHaveBeenCalled()
    await selectAction('Re-enroll by email')
    expect(email()?.value).toBe('')
    expect(
      document.querySelector<HTMLInputElement>(
        '[role=dialog] input[type=checkbox]',
      )?.checked,
    ).toBe(false)
    await enter()
    await act(() => email()!.form!.requestSubmit())
    expect(drop).toHaveBeenCalledExactlyOnceWith({
      tournamentId: 'event',
      email: 'bo@example.test',
      expectedRevision: 'second',
      answers: { eligible: true },
    })
  },
)

test('a rejection review expires on promotion or a new filing', async () => {
  const waiting = {
    ...active,
    dropEffect: null,
    rejectEffect: 'decline',
    registration: {
      ...seat,
      entryStatus: 'waitlisted',
      admissionRevision: 'first',
    },
  }
  await render(waiting, true)
  await selectAction('Reject registration')
  expect(dialog()?.textContent).toContain('Reject Bo?')
  const promoted = {
    ...cancel,
    rejectEffect: 'remove',
    registration: { ...seat, admissionRevision: 'second' },
  }
  await render(promoted, true)
  expect(dialog()).toBeNull()
  await selectAction('Reject registration')
  expect(dialog()).not.toBeNull()
  await render(
    {
      ...promoted,
      registration: { ...seat, admissionRevision: 'replacement' },
    },
    true,
  )
  expect(dialog()).toBeNull()
  expect(drop).not.toHaveBeenCalled()
})

test('registration only uses the reviewed cancellation token and closes stale reviews', async () => {
  const entry = {
    ...cancel,
    canSetFixedTable: true,
    registration: { ...seat, decklistId: 'stale' },
  }
  await render(entry, true)
  expect(attendance).not.toHaveBeenCalled()
  expect(host.textContent).not.toMatch(/fixed table|decklist|late entry/i)
  expect(host.textContent).toContain('Download confirmed roster')
  await selectAction('Cancel registration')
  expect(dialog()?.textContent).toContain('Remove Bo?')
  expect(dialog()?.textContent).not.toMatch(
    /pairing|result|Drop player|concede/i,
  )
  expect(dropReview).toHaveBeenCalledWith({
    registrationId: seat._id,
    expectedDropToken: 'cancel',
  })
  await render({ ...entry, dropToken: 'changed' }, true)
  expect(dialog()).toBeNull()
  expect(drop).not.toHaveBeenCalled()
  await selectAction('Cancel registration')
  await act(() =>
    Array.from(dialog()!.querySelectorAll('button'))
      .find((b) => b.textContent === 'Remove entry')!
      .click(),
  )
  expect(drop).toHaveBeenCalledExactlyOnceWith({
    registrationId: seat._id,
    expectedDropToken: 'reviewed',
  })
})

test.each(['pending', 'confirmed'])(
  'promotion to %s invalidates a waitlist rejection before confirmation',
  async (entryStatus) => {
    const waiting = {
      ...active,
      registration: {
        ...seat,
        entryStatus: 'waitlisted',
        admissionRevision: 'ticket',
      },
      rejectEffect: 'decline',
      dropEffect: null,
      dropToken: null,
    }
    await render(waiting)
    await selectAction('Reject registration')
    expect(dialog()?.textContent).toContain('Reject Bo?')
    const promoted = {
      ...waiting,
      registration: { ...seat, entryStatus, admissionRevision: 'promoted' },
      rejectEffect: entryStatus === 'pending' ? 'decline' : 'remove',
    }
    await render(promoted)
    expect(dialog()).toBeNull()
    expect(drop).not.toHaveBeenCalled()
    await selectAction('Reject registration')
    await act(() =>
      dialog()!
        .querySelector<HTMLButtonElement>('[data-slot=alert-dialog-action]')!
        .click(),
    )
    expect(drop).toHaveBeenCalledExactlyOnceWith({
      registrationId: seat._id,
      expectedRevision: 'promoted',
    })
  },
)

test('reinstatement submits the reviewed admission and closes if it changes', async () => {
  const dropped = (admissionRevision: string) => ({
    ...active,
    registration: {
      ...seat,
      participationStatus: 'dropped',
      admissionRevision,
    },
    reinstateVersion: 2,
    dropEffect: null,
    dropToken: null,
    canReinstate: true,
  })
  await render(dropped('original'))
  await selectAction('Reinstate player')
  expect(dialog()?.textContent).toContain('Reinstate Bo?')
  await render(dropped('replacement'))
  expect(dialog()).toBeNull()
  expect(drop).not.toHaveBeenCalled()
  await selectAction('Reinstate player')
  await act(() =>
    dialog()!
      .querySelector<HTMLButtonElement>('[data-slot=alert-dialog-action]')!
      .click(),
  )
  expect(drop).toHaveBeenCalledExactlyOnceWith({
    registrationId: seat._id,
    expectedEffect: 'reinstate',
    expectedRevision: 'replacement',
    expectedReinstateVersion: 2,
  })
})

test('a second drop on the same admission dismisses the first reinstatement', async () => {
  const dropped = {
    ...active,
    registration: {
      ...seat,
      participationStatus: 'dropped',
      admissionRevision: 'same',
    },
    canReinstate: true,
    dropEffect: null,
    dropToken: null,
  }
  await render({ ...dropped, reinstateVersion: 2 })
  await selectAction('Reinstate player')
  expect(dialog()?.textContent).toContain('Reinstate Bo?')
  // A reconnect can skip the intermediate active row entirely.
  await render({ ...dropped, reinstateVersion: 4 })
  expect(dialog()).toBeNull()
  expect(drop).not.toHaveBeenCalled()
  await selectAction('Reinstate player')
  await act(() =>
    dialog()!
      .querySelector<HTMLButtonElement>('[data-slot=alert-dialog-action]')!
      .click(),
  )
  expect(drop).toHaveBeenCalledExactlyOnceWith({
    registrationId: seat._id,
    expectedEffect: 'reinstate',
    expectedRevision: 'same',
    expectedReinstateVersion: 4,
  })
})

test('a dropped player who missed the draft is listed with the reason and does nothing', async () => {
  const dropped = {
    ...active,
    registration: { ...seat, participationStatus: 'dropped' },
    dropEffect: null,
    dropToken: null,
    canReinstate: true,
    reinstateVersion: 2,
  }
  await render(dropped)
  await selectAction('Reinstate player')
  expect(dialog()).not.toBeNull()
  // Seating the draft without them closes a confirmation already open.
  const { reinstateVersion: _, ...refused } = dropped
  await render({
    ...refused,
    canReinstate: false,
    reinstateRefusal: 'This player has no draft seat.',
  })
  expect(dialog()).toBeNull()
  await selectAction('Reinstate player')
  const item = Array.from(document.querySelectorAll('[role=menuitem]')).find(
    (el) => el.textContent.includes('Reinstate player'),
  )
  expect(item?.getAttribute('aria-disabled')).toBe('true')
  expect(item?.textContent).toContain('This player has no draft seat.')
  expect(dialog()).toBeNull()
  expect(drop).not.toHaveBeenCalled()
})
