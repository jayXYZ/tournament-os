// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { getFunctionName } from 'convex/server'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { unmountDialogRoot } from '../../../test/unmount-dialog-root'
import { AwaitingPlayerDetailsCard } from './awaiting-player-details-card'
import { RegistrationsView } from './registrations-view'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'

const drop = vi.hoisted(() => vi.fn())
const refundReview = vi.hoisted(() => vi.fn())
const roster = vi.hoisted(() => vi.fn())
const setup = vi.hoisted(() => vi.fn())
vi.mock('convex/react', () => ({
  useMutation: () => drop,
  useConvex: () => ({}),
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    if (args === 'skip') return undefined
    const name = getFunctionName(ref)
    if (name.endsWith('getDropCancellationReview')) return refundReview(args)
    if (name.endsWith('getTournamentSetup')) return setup()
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
  dropWouldConcede: false,
}
const cancel = { ...active, dropEffect: 'cancel', dropToken: 'cancel' }
const paired = { ...active, dropWouldConcede: true, dropToken: 'match-1' }

let host: HTMLDivElement
let root: ReturnType<typeof createRoot>
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  drop.mockReset()
  setup.mockReturnValue({ tournament: { lifecycle: 'in_progress' } })
  refundReview.mockReturnValue({ dropToken: 'no-refunds', refundCount: 0 })
})
afterEach(async () => {
  await unmountDialogRoot(root)
  host.remove()
  vi.unstubAllGlobals()
})

const dialog = () => document.querySelector('[role=alertdialog]')
async function render(row: unknown) {
  roster.mockReturnValue({ status: 'Exhausted', results: [row] })
  await act(() =>
    root.render(
      <RegistrationsView
        tournamentId={'event' as Id<'tournaments'>}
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
  await act(() => item.click())
}

test('a replacement rejection closes the earlier reversal and clears its answers', async () => {
  setup.mockReturnValue({
    tournament: {
      lifecycle: 'registration',
      registrationFields: { publisher: 'off', eligibility: 'optional' },
    },
  })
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
  await render({ ...rejected, filingVersion: 2 })
  await selectAction('Approve registration')
  const check = () =>
    document.querySelector<HTMLInputElement>(
      '[role=dialog] input[type=checkbox]',
    )
  await act(() => check()!.click())
  expect(check()!.checked).toBe(true)
  await render({
    ...rejected,
    registration: {
      ...rejected.registration,
      admissionRevision: 'rejected-again',
    },
    filingVersion: 4,
  })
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
    expectedRevision: 'rejected-again',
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
  ['new concession', active, paired],
  ['replacement pairing', paired, { ...paired, dropToken: 'match-2' }],
  ['reported result', paired, active],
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
    await act(() =>
      Array.from(dialog()!.querySelectorAll('button'))
        .find((b) => b.textContent === 'Drop player')!
        .click(),
    )
    expect(drop).toHaveBeenCalledExactlyOnceWith({
      registrationId: seat._id,
      expectedDropToken:
        before.dropEffect === 'cancel' ? 'no-refunds' : before.dropToken,
    })
  },
)

test('a changed drop review preserves the same entry’s private ruling draft and fixed table', async () => {
  await render(active)
  await selectAction('Record warning or penalty')
  const ruling = () =>
    document.querySelector<HTMLTextAreaElement>('[name=ruling]')!
  ruling().value = 'Unsubmitted ruling'
  await render(paired)
  expect(ruling().value).toBe('Unsubmitted ruling')
  expect(host.textContent).toContain('Fixed table 37')
  expect(drop).not.toHaveBeenCalled()
})

test('waits for refundable orders and dismisses a changed refund on the same seat', async () => {
  const button = () =>
    dialog()!.querySelector<HTMLButtonElement>(
      '[data-slot=alert-dialog-action]',
    )!
  refundReview.mockReturnValue(undefined)
  await render(cancel)
  await selectAction('Drop player')
  expect(button().disabled).toBe(true)
  expect(refundReview).toHaveBeenCalledWith({
    registrationId: seat._id,
    expectedDropToken: cancel.dropToken,
  })
  refundReview.mockReturnValue({ dropToken: 'no-refunds', refundCount: 0 })
  await render(cancel)
  expect(button().disabled).toBe(false)
  refundReview.mockReturnValue({ dropToken: 'older-order', refundCount: 1 })
  await render(cancel)
  expect(dialog()).toBeNull()
  expect(drop).not.toHaveBeenCalled()
  await selectAction('Drop player')
  expect(dialog()?.textContent).toContain('full refund')
  refundReview.mockReturnValue({ dropToken: 'another-order', refundCount: 1 })
  await render(cancel)
  expect(dialog()).toBeNull()
  await selectAction('Drop player')
  await act(() => button().click())
  expect(drop).toHaveBeenCalledExactlyOnceWith({
    registrationId: seat._id,
    expectedDropToken: 'another-order',
  })
})

test('the unnamed-entry shortcut drops a stale removal review and requires fresh consent', async () => {
  const registrationId = seat._id as Id<'tournamentRegistrations'>
  const label = 'guest@example.test'
  const renderCard = (dropToken: string | null) =>
    act(() =>
      root.render(
        <AwaitingPlayerDetailsCard
          publicCode="event"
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
    expectedDropToken: 'no-refunds',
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
  })
})
