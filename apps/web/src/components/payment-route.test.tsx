// @vitest-environment jsdom

import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, test, vi } from 'vitest'
import type { ReactNode } from 'react'
import type { Doc } from '@paper-pairings/backend/convex/_generated/dataModel'
import { Route as Tournament } from '@/routes/tournaments.$tournamentId.payment'
import { Route as Convention } from '@/routes/conventions.$conventionId.payment'

const queries = vi.hoisted(() => ({
  order: vi.fn(),
  format: vi.fn(),
  redirect: vi.fn(),
  entry: vi.fn(),
}))

vi.mock('@tanstack/react-router', () => ({
  createFileRoute: () => (options: unknown) => ({
    options,
    useSearch: () => ({}),
    useParams: () => ({ tournamentId: 'TOUR01', conventionId: 'CONV01' }),
  }),
  Navigate: (props: unknown) => {
    queries.redirect(props)
    return null
  },
  Link: ({
    to,
    params,
    children,
  }: {
    to: string
    params: Record<string, string>
    children: ReactNode
  }) => (
    <a href={to.replace(/\$(\w+)/, (_, key: string) => params[key])}>
      {children}
    </a>
  ),
}))
vi.mock('@/components/shared/site-shell', () => ({
  SiteShell: ({ children }: { children: ReactNode }) => children,
  SiteShellBackLink: () => null,
}))
vi.mock('@/lib/use-app-auth', () => ({ useAppAuth: () => ({}) }))
vi.mock(import('@paper-pairings/core'), async (original) => ({
  ...(await original()),
  useViewerAuthGate: () => 'ready' as const,
  useMyRegistration: queries.entry,
  useMyBadge: queries.entry,
}))
vi.mock('convex/react', () => ({
  useQuery: (_query: unknown, { publicCode }: { publicCode: string }) =>
    publicCode === 'TOUR01'
      ? { tournament: { _id: 'tournament', format: queries.format() } }
      : { convention: { _id: 'convention' } },
}))
vi.mock('@/hooks/use-my-order', () => ({
  useMyEntryOrder: queries.order,
  useMyBadgeOrder: queries.order,
}))

describe.each([
  {
    page: 'tournament',
    route: Tournament,
    entry: 'seat',
    href: '/tournaments/TOUR01',
  },
  {
    page: 'convention',
    route: Convention,
    entry: 'badge',
    href: '/conventions/CONV01',
  },
])('$page payment return', ({ route, entry, href }) => {
  function render(
    status: Doc<'paymentOrders'>['status'] | undefined,
    entryStatus: Doc<'tournamentRegistrations'>['entryStatus'] | undefined,
  ) {
    queries.order.mockReturnValue(status && { status })
    queries.entry.mockReturnValue(entryStatus && { entryStatus })
    const Page = route.options.component!
    const container = document.createElement('div')
    container.innerHTML = renderToStaticMarkup(<Page />)
    return container
  }

  // The player queries return this same pair after a late cancellation
  // and while a lost seat's automatic refund is still queued.
  test('paid without confirmation leaves the refund outcome open', () => {
    const card = render('paid', 'cancelled')
    expect(card.textContent).toContain(
      `Payment received — ${entry} not confirmed`,
    )
    expect(card.textContent).toContain('can’t tell whether you’ll get a refund')
    expect(card.textContent).toContain('contact the organizer')
    expect(card.textContent).not.toMatch(
      /automatically|in full|being refunded|on its way|sold out/i,
    )
    expect(card.querySelector('a')?.getAttribute('href')).toBe(href)
  })

  test('a confirmed purchase shows registration success', () => {
    const card = render('paid', 'confirmed')
    expect(card.textContent).toContain(`${entry} is confirmed`)
    expect(card.textContent).not.toMatch(/refund/i)
  })

  test('a partial refund does not identify which part was refunded', () => {
    const card = render('partially_refunded', 'cancelled')
    expect(card.textContent).toContain('Partial refund')
    expect(card.textContent).not.toMatch(/cost refunded|fees|repeat|in full/i)
  })

  test('a settled full refund confirms the entire payment was refunded', () => {
    expect(render('refunded', 'cancelled').textContent).toContain(
      'This payment was refunded in full.',
    )
  })

  test('waits for both reads and for payment confirmation', () => {
    expect(render(undefined, 'cancelled').textContent).toBe(
      'Checking your payment',
    )
    expect(render('paid', undefined).textContent).toBe('Checking your payment')
    const pending = render('awaiting_payment', 'pending')
    expect(pending.textContent).toContain('Confirming your payment')
    expect(pending.textContent).not.toMatch(/refund|registered/i)
  })
})

test('a standalone payment return goes back to the event without querying an order or a seat', () => {
  queries.format.mockReturnValueOnce('registration only')
  queries.order.mockClear()
  queries.entry.mockClear()
  const Page = Tournament.options.component!
  expect(renderToStaticMarkup(<Page />)).toBe('')
  expect(queries.redirect).toHaveBeenCalledExactlyOnceWith({
    to: '/tournaments/$tournamentId',
    params: { tournamentId: 'TOUR01' },
    replace: true,
  })
  expect(queries.order).not.toHaveBeenCalled()
  expect(queries.entry).not.toHaveBeenCalled()
})
