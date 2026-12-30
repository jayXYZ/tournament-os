// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { getFunctionName } from 'convex/server'
import { expect, test, vi } from 'vitest'
import { ConventionPublicPage } from './convention-public-page'
import type { ReactNode } from 'react'

const queries = vi.hoisted(() => ({
  convention: vi.fn(),
  badge: vi.fn(),
  order: vi.fn(),
  flag: vi.fn(),
  tickets: vi.fn(),
  write: vi.fn(),
}))

vi.mock('@/components/shared/site-shell', () => ({
  SiteShell: ({ children }: { children: ReactNode }) => children,
  SiteShellBackLink: () => null,
}))
vi.mock('@/components/tournaments', () => ({
  TournamentLifecycleBadge: () => null,
  TournamentTable: () => null,
}))
vi.mock('@/lib/use-app-auth', () => ({ useAppAuth: () => ({}) }))
vi.mock('@/hooks/use-my-order', () => ({ useMyBadgeOrder: queries.order }))
vi.mock(import('@paper-pairings/core'), async (original) => ({
  ...(await original()),
  useViewerAuthGate: () => 'ready' as const,
  useMyBadge: queries.badge,
  useMyBadgeRefundFlag: queries.flag,
  useStableQuery: queries.tickets,
}))
vi.mock('convex/react', () => ({
  useAction: queries.write,
  useMutation: queries.write,
  usePaginatedQuery: () => ({ results: [], status: 'Exhausted' }),
  useQuery: queries.convention,
}))

const warning =
  'If you pay and cancel again by the refund deadline, only the badge cost is refundable.'

function render(
  status: string,
  repeatDropFeesKept: boolean | undefined,
  {
    priceCents = 2000,
    onSale = true,
    soldOut = false,
    pending = status === 'awaiting_payment',
    closed = false,
  } = {},
) {
  queries.convention.mockReturnValue({
    convention: {
      _id: 'convention',
      name: 'Summer Con',
      lifecycle: closed ? 'completed' : 'registration',
      startDate: 1900000000000,
      endDate: 1900100000000,
      timeZone: 'UTC',
      playerCapacity: 100,
    },
    registeredCount: 0,
  })
  queries.tickets.mockReturnValue([
    {
      ticketTypeId: 'weekend',
      name: 'Weekend',
      onSale,
      soldOut,
      priceCents,
      totalWithFeesCents: priceCents ? 2194 : null,
      saleEndDate: 1900000000000,
    },
  ])
  queries.badge.mockReturnValue({
    ticketTypeId: 'weekend',
    entryStatus: pending ? 'pending' : 'cancelled',
  })
  queries.order.mockReturnValue({
    status,
    amountBreakdown: { totalCents: 2194 },
  })
  queries.flag.mockReturnValue(
    repeatDropFeesKept === undefined ? undefined : { repeatDropFeesKept },
  )
  const container = document.createElement('div')
  container.innerHTML = renderToStaticMarkup(
    <ConventionPublicPage publicCode="CONV01" />,
  )
  return container.textContent
}

test.each(['paid', 'refunded', 'awaiting_payment'])(
  'badge checkout explains the next cancellation without claiming receipt (order %s)',
  (status) => {
    const text = render(status, true)
    expect(text).toContain(
      status === 'awaiting_payment' ? 'Complete payment' : 'Get this badge',
    )
    expect(text).toContain(warning)
    expect(text).not.toContain('received a refund')
  },
)

test.each([false, undefined])(
  'no warning for absent or loading history (%s)',
  (flag) => {
    const text = render('refunded', flag)
    expect(text).toContain('Get this badge')
    expect(text).not.toMatch(/cancel again|received a refund/)
  },
)

test.each([
  ['Register', { priceCents: 0 }],
  ['Sold out', { soldOut: true }],
  ['Sale ended', { onSale: false }],
] as const)('no paid badge available (%s)', (label, ticket) => {
  const text = render('refunded', true, ticket)
  expect(text).toContain(label)
  expect(text).not.toMatch(/cancel again|received a refund/)
})

test.each([
  ['expired', false, 'Withdraw'],
  ['awaiting_payment', true, 'Badge registration is closed'],
] as const)(
  'no warning when a pending badge cannot be paid (%s, closed %s)',
  (status, closed, label) => {
    const text = render(status, true, { pending: true, closed })
    expect(text).toContain(label)
    expect(text).not.toContain('Complete payment')
    expect(text).not.toMatch(/cancel again|received a refund/)
  },
)

type Badge = {
  entryStatus: string
  awaitingReview?: true
  admissionRevision?: string
}

// The same page on a convention that approves badges.
function mockReviewed(
  badge: Badge | null,
  {
    lifecycle = 'registration',
    order = null as { status: string; purpose: string } | null,
    onSale = true,
    soldOut = false,
    playerCapacity = 100,
    priceCents = 2000,
  } = {},
) {
  queries.convention.mockReturnValue({
    convention: {
      _id: 'convention',
      name: 'Summer Con',
      lifecycle,
      registrationRequiresApproval: true,
      startDate: 1900000000000,
      endDate: 1900100000000,
      timeZone: 'UTC',
      playerCapacity,
    },
    registeredCount: 0,
  })
  queries.tickets.mockReturnValue([
    {
      ticketTypeId: 'weekend',
      name: 'Weekend',
      onSale,
      soldOut,
      priceCents,
      totalWithFeesCents: priceCents ? 2194 : null,
      saleEndDate: 1900000000000,
    },
  ])
  queries.badge.mockReturnValue(badge && { ticketTypeId: 'weekend', ...badge })
  queries.order.mockReturnValue(
    order && { ...order, amountBreakdown: { totalCents: 2194 } },
  )
  queries.flag.mockReturnValue({ repeatDropFeesKept: true })
}

function renderReviewed(...args: Parameters<typeof mockReviewed>) {
  mockReviewed(...args)
  const container = document.createElement('div')
  container.innerHTML = renderToStaticMarkup(
    <ConventionPublicPage publicCode="CONV01" />,
  )
  return container.textContent
}

test.each([0, 2000])(
  'a reviewed convention takes requests, never a payment (price %s)',
  (priceCents) => {
    const text = renderReviewed(null, { priceCents })
    expect(text).toContain('Request this badge')
    expect(text).toContain('charged only after approval')
    expect(text).not.toMatch(/Get this badge|Register$|cancel again/)
  },
)

test.each([
  [
    { entryStatus: 'pending', awaitingReview: true },
    'Badge request pending organizer approval — Weekend',
  ],
  [{ entryStatus: 'waitlisted' }, "You're on the badge waitlist — Weekend"],
] as const)('an undecided badge can only be withdrawn', (badge, label) => {
  const open = renderReviewed(badge)
  expect(open).toContain(label)
  expect(open).toContain('No email is sent.')
  expect(open).toContain('Withdraw')
  expect(open).not.toMatch(/Payment required|Complete payment|cancel again/)

  const closed = renderReviewed(badge, { lifecycle: 'completed' })
  expect(closed).toContain(label)
  expect(closed).toContain('Badge registration is closed')
  expect(closed).not.toContain('Withdraw')
})

const approvedOrder = { status: 'requires_payment', purpose: 'post_approval' }

test('an approved badge can be paid for', () => {
  const text = renderReviewed(
    { entryStatus: 'pending' },
    { order: approvedOrder },
  )
  expect(text).toContain('Payment required to finish registering — Weekend')
  expect(text).toContain('Complete payment — $21.94')
  expect(text).toContain('Withdraw')
  expect(text).toContain(warning)
})

test.each([{ onSale: false }, { soldOut: true }, { playerCapacity: 0 }])(
  'an approved badge that cannot be bought offers no payment (%o)',
  (options) => {
    const text = renderReviewed(
      { entryStatus: 'pending' },
      { order: approvedOrder, ...options },
    )
    expect(text).toContain('cannot be paid for right now')
    expect(text).toContain('Withdraw')
    expect(text).not.toMatch(/Complete payment|cancel again/)
  },
)

test('a rejected badge offers nothing further', () => {
  const text = renderReviewed({ entryStatus: 'rejected' })
  expect(text).toContain('Your convention registration was declined')
  expect(text).not.toMatch(/Request this badge|Withdraw/)
})

test('an approved badge offers no payment until its ticket has loaded', () => {
  mockReviewed({ entryStatus: 'pending' }, { order: approvedOrder })
  queries.tickets.mockReturnValue(undefined)
  const markup = renderToStaticMarkup(
    <ConventionPublicPage publicCode="CONV01" />,
  )
  expect(markup).toContain('Payment required')
  expect(markup).not.toMatch(/Complete payment|cannot be paid for/)
})

// Without the revision the server refuses every click as stale.
test.each([
  [
    'Request this badge',
    { entryStatus: 'cancelled' },
    null,
    'conventions/registrations:registerSelfForConvention',
  ],
  [
    'Withdraw',
    { entryStatus: 'pending', awaitingReview: true },
    null,
    'conventions/registrations:cancelMyBadge',
  ],
  [
    'Complete payment',
    { entryStatus: 'pending' },
    approvedOrder,
    'payments/checkout:createBadgeCheckout',
  ],
  [
    'Cancel',
    { entryStatus: 'confirmed' },
    null,
    'conventions/registrations:cancelMyBadge',
  ],
] as const)(
  '%s names the badge the player was looking at',
  async (label, badge, order, name) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    const sent = vi.fn()
    // Never settles, so Checkout does not leave the page.
    queries.write.mockImplementation(
      (ref: Parameters<typeof getFunctionName>[0]) => (args: unknown) => {
        sent(getFunctionName(ref), args)
        return new Promise(() => {})
      },
    )
    mockReviewed({ ...badge, admissionRevision: 'seen' }, { order })
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    await act(() => root.render(<ConventionPublicPage publicCode="CONV01" />))
    const button = Array.from(host.querySelectorAll('button')).find((el) =>
      el.textContent.includes(label),
    )
    await act(() => button!.click())
    expect(sent).toHaveBeenCalledWith(
      name,
      expect.objectContaining({ expectedRevision: 'seen' }),
    )
    await act(() => root.unmount())
    host.remove()
    queries.write.mockReset()
    vi.unstubAllGlobals()
  },
)
