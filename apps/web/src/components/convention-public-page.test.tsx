// @vitest-environment jsdom

import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test, vi } from 'vitest'
import { ConventionPublicPage } from './convention-public-page'
import type { ReactNode } from 'react'

const queries = vi.hoisted(() => ({
  convention: vi.fn(),
  badge: vi.fn(),
  order: vi.fn(),
  flag: vi.fn(),
  tickets: vi.fn(),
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
  useAction: vi.fn(),
  useMutation: vi.fn(),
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
