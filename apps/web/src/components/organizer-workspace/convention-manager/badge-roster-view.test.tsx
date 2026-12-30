// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { getFunctionName } from 'convex/server'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { unmountDialogRoot } from '../../../test/unmount-dialog-root'
import { BadgeRosterView } from './badge-roster-view'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'

const mutate = vi.hoisted(() => vi.fn())
const roster = vi.hoisted(() => vi.fn())
vi.mock('convex/react', () => ({
  useMutation:
    (ref: Parameters<typeof getFunctionName>[0]) => (args: unknown) =>
      mutate(getFunctionName(ref), args),
  useQuery: (ref: Parameters<typeof getFunctionName>[0]) =>
    getFunctionName(ref) === 'conventions/lifecycle:getManagedConvention'
      ? { convention: { lifecycle: 'registration' } }
      : undefined,
  usePaginatedQuery: roster,
}))
vi.mock('./convention-manager-context', () => ({
  useManagedConvention: () => ({ publicCode: 'CONV01' }),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const direct = {
  registration: { _id: 'badge', entryStatus: 'confirmed' },
  playerName: 'Bo',
  isGuest: false,
  ticketTypeName: 'Weekend',
  paymentStatus: null,
  approveEffect: null,
  approveSoldOut: false,
  rejectEffect: null,
  waitlistEffect: null,
}
const application = {
  ...direct,
  registration: {
    _id: 'badge',
    entryStatus: 'pending',
    awaitingReview: true,
    admissionRevision: 'first',
  },
  approveEffect: 'pending',
  rejectEffect: 'decline',
  waitlistEffect: 'waitlist',
}
const paid = {
  ...direct,
  registration: {
    _id: 'badge',
    entryStatus: 'confirmed',
    admissionRevision: 'second',
  },
  paymentStatus: 'paid',
  rejectEffect: 'remove',
}
const reviewed = { registrationId: 'badge', expectedRevision: 'first' }

let host: HTMLDivElement
let root: ReturnType<typeof createRoot>
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  Element.prototype.scrollIntoView = vi.fn()
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  mutate.mockReset().mockResolvedValue('badge')
})
afterEach(async () => {
  await unmountDialogRoot(root)
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
  host.remove()
  vi.unstubAllGlobals()
})

async function render(row: unknown) {
  roster.mockReturnValue({ status: 'Exhausted', results: [row] })
  await act(() =>
    root.render(<BadgeRosterView conventionId={'con' as Id<'conventions'>} />),
  )
}
const dialog = () => document.querySelector('[role=alertdialog]')
const button = (label: string, within: ParentNode = document) =>
  Array.from(within.querySelectorAll('button')).find((el) =>
    el.textContent.includes(label),
  )
const menuButton = () => host.querySelector('button[aria-label="Review Bo"]')
async function openMenu() {
  await act(() => {
    menuButton()!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    )
  })
  return Array.from(document.querySelectorAll<HTMLElement>('[role=menuitem]'))
}
async function choose(label: string) {
  const item = (await openMenu()).find((el) => el.textContent.includes(label))!
  await act(() => item.click())
}

test('a direct sale shows only Remove', async () => {
  await render(direct)
  expect(menuButton()).toBeNull()
  await act(() => button('Remove', host)!.click())
  await act(() => button('Remove badge', dialog()!)!.click())
  expect(mutate).toHaveBeenCalledWith('conventions/registrations:removeBadge', {
    registrationId: 'badge',
    expectedRevision: undefined,
  })
})

test.each([
  ['Approve badge', 'approveBadge'],
  ['Move to waitlist', 'waitlistBadge'],
])('%s sends the reviewed application', async (label, verb) => {
  await render(application)
  expect(host.textContent).toContain('pending review')
  expect(button('Remove', host)).toBeUndefined()
  await choose(label)
  expect(mutate).toHaveBeenCalledWith(
    `conventions/badgeReview:${verb}`,
    reviewed,
  )
})

test('rejecting asks first', async () => {
  await render(application)
  await choose('Reject badge')
  expect(dialog()?.textContent).toContain('request will be declined')
  // An earlier badge's payment may still be held, whatever this row shows.
  expect(dialog()?.textContent).toContain('returned in full')
  expect(mutate).not.toHaveBeenCalled()
  await act(() => button('Reject badge', dialog()!)!.click())
  expect(mutate).toHaveBeenCalledWith(
    'conventions/badgeReview:rejectBadge',
    reviewed,
  )
})

test.each([
  ['Reject badge', application, 'Reject badge'],
  ['Remove', { ...paid, paymentStatus: null }, ''],
])('a change to the badge closes an open %s', async (label, row, item) => {
  await render(row)
  if (item) await choose(item)
  else await act(() => button(label, host)!.click())
  expect(dialog()).not.toBeNull()
  await render({
    ...row,
    registration: { ...row.registration, admissionRevision: 'later' },
  })
  expect(dialog()).toBeNull()
  expect(mutate).not.toHaveBeenCalled()
})

test('a sold-out convention can still waitlist or reject', async () => {
  await render({ ...application, approveEffect: null, approveSoldOut: true })
  const items = await openMenu()
  expect(
    items.map((el) => [el.textContent, el.hasAttribute('data-disabled')]),
  ).toEqual([
    ['Approve badge (sold out)', true],
    ['Move to waitlist', false],
    ['Reject badge', false],
  ])
})

test('a rejection that is only blocked by capacity says so', async () => {
  await render({
    ...direct,
    registration: { _id: 'badge', entryStatus: 'rejected' },
    approveSoldOut: true,
  })
  expect((await openMenu()).map((el) => el.textContent)).toEqual([
    'Approve badge (sold out)',
  ])
})
