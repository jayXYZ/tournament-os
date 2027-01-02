// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { ReactNode } from 'react'
import type { Root } from 'react-dom/client'
import type { Doc } from '@paper-pairings/backend/convex/_generated/dataModel'
import { Route as Tournament } from '@/routes/tournaments.$tournamentId.payment'
import { Route as Convention } from '@/routes/conventions.$conventionId.payment'

const queries = vi.hoisted(() => ({
  viewer: vi.fn(),
  search: vi.fn(),
  event: vi.fn(),
  order: vi.fn(),
  redirect: vi.fn(),
  entry: vi.fn(),
  seat: vi.fn(),
  missed: vi.fn(),
}))

beforeEach(() => {
  queries.viewer.mockReturnValue('ready')
  queries.search.mockReturnValue({})
  queries.event.mockReturnValue({
    tournament: { _id: 'tournament', format: 'standard' },
  })
  vi.clearAllMocks()
})

vi.mock('@tanstack/react-router', () => ({
  createFileRoute: () => (options: unknown) => ({
    options,
    useSearch: queries.search,
    useParams: () => ({ tournamentId: 'ABC123', conventionId: 'CONV01' }),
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
  SiteShell: ({
    children,
    subtitle,
  }: {
    children: ReactNode
    subtitle: string
  }) => <section data-subtitle={subtitle}>{children}</section>,
  SiteShellBackLink: () => null,
}))
vi.mock('@/lib/use-app-auth', () => ({ useAppAuth: () => ({}) }))
vi.mock(import('@paper-pairings/core'), async (original) => ({
  ...(await original()),
  useViewerAuthGate: queries.viewer,
  useRestartConvexAuth: () => vi.fn(),
  useMyRegistration: queries.entry,
  useMyBadge: queries.entry,
  useMySeat: (id: string | null) => (id ? queries.seat() : undefined),
  useMissedCheckIn: (id: string | null) => (id ? queries.missed() : undefined),
  useCheckInSelf: vi.fn(),
}))
vi.mock('convex/react', () => ({
  useQuery: (_query: unknown, { publicCode }: { publicCode: string }) =>
    publicCode === 'ABC123'
      ? queries.event()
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
    destination: 'event',
    href: '/tournaments/ABC123',
  },
  {
    page: 'convention',
    route: Convention,
    entry: 'badge',
    destination: 'convention',
    href: '/conventions/CONV01',
  },
])('$page payment return', ({ route, entry, destination, href }) => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    container = document.createElement('div')
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    vi.unstubAllGlobals()
  })

  function render(
    status: Doc<'paymentOrders'>['status'] | undefined,
    entryStatus: Doc<'tournamentRegistrations'>['entryStatus'] | undefined,
  ) {
    queries.order.mockReturnValue(status && { status })
    queries.entry.mockReturnValue(entryStatus && { entryStatus })
    const Page = route.options.component!
    act(() => root.render(<Page />))
    return container
  }

  test('waits for late confirmation without prompting another checkout', () => {
    queries.search.mockReturnValue({ session_id: 'cs_example' })
    const card = render('awaiting_payment', 'pending')
    expect(card.textContent).toContain('Confirming your payment')

    // A completed session can be detached before its webhook arrives.
    render('requires_payment', 'pending')
    expect(card.textContent).toContain('Payment not yet confirmed')
    expect(card.textContent).toContain('If you just paid, don’t pay again')
    expect(card.textContent).toContain('Confirmation may still arrive')
    expect(card.textContent).toContain('this page updates automatically')
    expect(card.textContent).toContain('contact the organizer')
    expect(card.textContent).toContain('If you haven’t paid, go back')
    expect(card.textContent).not.toMatch(
      /failed|didn't finish|start again|registered/i,
    )
    expect(card.querySelector('a')?.getAttribute('href')).toBe(href)

    render('paid', undefined)
    expect(card.textContent).toBe('Checking your payment')
    render('paid', 'confirmed')
    expect(card.textContent).toContain(`${entry} is confirmed`)
    expect(card.textContent).not.toMatch(/don’t pay again|refund/i)
  })

  test('a confirmed roster entry alone cannot confirm payment', () => {
    const card = render('requires_payment', 'confirmed')
    expect(card.textContent).toContain('Payment not yet confirmed')
    expect(card.textContent).not.toMatch(/registered|payment received/i)
  })

  test.each(['expired', 'failed', 'canceled'] as const)(
    'keeps retry guidance for an order marked %s',
    (status) => {
      const card = render('awaiting_payment', 'pending')
      expect(card.textContent).not.toContain('start again')
      render(status, 'cancelled')
      expect(card.textContent).toContain('Payment not completed')
      expect(card.textContent).toContain(
        `start again from the ${destination} page`,
      )
      expect(card.querySelector('a')?.getAttribute('href')).toBe(href)
    },
  )

  test.each([
    ['signedOut', 'Sign in to view your payment'],
    ['pending', 'Checking your account'],
    ['unverified', 'Try again'],
  ])('protects private reads while the viewer is %s', (viewer, prompt) => {
    queries.viewer.mockReturnValue(viewer)
    const card = render('requires_payment', 'pending')
    expect(card.textContent).toContain(prompt)
    expect(queries.redirect).not.toHaveBeenCalled()
    expect(queries.order).not.toHaveBeenCalled()
    expect(queries.entry).not.toHaveBeenCalled()
  })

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
    expect(render('requires_payment', undefined).textContent).toBe(
      'Checking your payment',
    )
    const pending = render('awaiting_payment', 'pending')
    expect(pending.textContent).toContain('Confirming your payment')
    expect(pending.textContent).not.toMatch(/refund|registered/i)
  })
})

test('paying for an on-demand event says they are in line, then that they have a seat', () => {
  queries.event.mockReturnValue({
    tournament: {
      _id: 'line',
      format: 'draft',
      onDemand: { opensAt: 0, closesAt: 1 },
    },
  })
  queries.order.mockReturnValue({ status: 'authorized' })
  queries.entry.mockReturnValue({ entryStatus: 'confirmed' })
  queries.missed.mockReturnValue(null)
  queries.seat.mockReturnValue(undefined)
  expect(renderTournament().textContent).toBe('Checking your payment')
  queries.seat.mockReturnValue(null)
  const waiting = renderTournament().textContent
  expect(waiting).toContain('You’re in line!')
  expect(waiting).toContain('You pay when your session starts')

  // The entry left the line with them.
  queries.entry.mockReturnValue(null)
  queries.seat.mockReturnValue({
    tournamentId: 'session',
    publicCode: 'POD003',
    name: 'Friday Draft #3',
    lifecycle: 'upcoming',
    checkIn: { by: Date.now() + 60_000, done: false, waitingFor: 4 },
  })
  const seated = renderTournament().textContent
  expect(seated).toContain('You have a seat in Friday Draft #3')
  expect(seated).toContain('Check in')
  expect(seated).toContain('not charged')
  expect(seated).not.toContain('seat not confirmed')

  // Their hold is released with the seat, which isn't a failed payment.
  queries.entry.mockReturnValue({ entryStatus: 'cancelled' })
  queries.order.mockReturnValue({ status: 'canceled' })
  queries.seat.mockReturnValue(null)
  queries.missed.mockReturnValue(undefined)
  expect(renderTournament().textContent).toBe('Checking your payment')
  queries.missed.mockReturnValue({ session: 'Friday Draft #3', held: true })
  const missed = renderTournament().textContent
  expect(missed).toContain('so you lost your seat. Your card wasn’t charged.')
  expect(missed).not.toContain('Payment not completed')
})

const attempt = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const appReturn = { returnTo: 'app', attempt }
describe.each([
  { flow: 'web', search: { session_id: 'cs_example' } },
  { flow: 'app success', search: appReturn },
  { flow: 'app cancel', search: { ...appReturn, cancelled: true } },
])('$flow', ({ search }) => {
  test.each(['ready', 'signedOut', 'pending', 'unverified'])(
    'a standalone payment return redirects before payment authentication (%s)',
    (viewer) => {
      queries.search.mockReturnValue(search)
      queries.viewer.mockReturnValue(viewer)
      queries.event.mockReturnValueOnce({
        tournament: { _id: 'tournament', format: 'registration only' },
      })
      const Page = Tournament.options.component!
      expect(renderToStaticMarkup(<Page />)).toBe('')
      expect(queries.redirect).toHaveBeenCalledExactlyOnceWith({
        to: '/tournaments/$tournamentId',
        params: { tournamentId: 'ABC123' },
        replace: true,
      })
      expect(queries.viewer).not.toHaveBeenCalled()
      expect(queries.order).not.toHaveBeenCalled()
      expect(queries.entry).not.toHaveBeenCalled()
    },
  )
})

test('unresolved private and missing links make no payment claim before sign-in', () => {
  queries.viewer.mockReturnValue('signedOut')
  const Page = Tournament.options.component!
  queries.event.mockReturnValueOnce(undefined)
  expect(renderToStaticMarkup(<Page />)).toContain('Loading the event')
  queries.event.mockReturnValueOnce(null)
  const prompt = document.createElement('div')
  prompt.innerHTML = renderToStaticMarkup(<Page />)
  expect(prompt.textContent).toContain('Sign in to view this event')
  expect(prompt.textContent).not.toMatch(/payment|order|not found/i)
  expect(queries.order).not.toHaveBeenCalled()
  expect(queries.entry).not.toHaveBeenCalled()
})

function renderTournament() {
  const Page = Tournament.options.component!
  const container = document.createElement('div')
  container.innerHTML = renderToStaticMarkup(<Page />)
  return container
}

test.each([false, true])(
  'the signed-out private app link stays neutral and works without web sign-in, cancelled=%s',
  (cancelled) => {
    queries.viewer.mockReturnValue('signedOut')
    queries.search.mockReturnValue({ ...appReturn, cancelled })
    queries.event.mockReturnValueOnce(undefined)
    const loading = renderTournament()
    expect(loading.textContent).toContain('Loading the event')
    expect(loading.querySelector('a')).toBeNull()
    queries.event.mockReturnValueOnce(null)
    const prompt = renderTournament()
    expect(prompt.querySelector('section')?.dataset.subtitle).toBe('Event')
    expect(prompt.textContent).toContain('Sign in to view this event')
    expect(prompt.textContent).not.toMatch(/payment|order|not found/i)
    const link = prompt.querySelector('a')
    expect(link?.textContent).toBe('Return to the app')
    expect(link?.getAttribute('href')).toBe(
      `paperpairings://tournaments/ABC123/payment?attempt=${attempt}${cancelled ? '&cancelled=true' : ''}`,
    )
    expect(queries.redirect).not.toHaveBeenCalled()
    expect(queries.order).not.toHaveBeenCalled()
    expect(queries.entry).not.toHaveBeenCalled()
  },
)

test.each(['ready', 'signedOut', 'pending', 'unverified'])(
  'a public app return never queries a seat or an order in the browser (%s)',
  (viewer) => {
    queries.viewer.mockReturnValue(viewer)
    queries.search.mockReturnValue(appReturn)
    const card = renderTournament()
    expect(card.querySelector('a')?.textContent).toBe('Return to the app')
    expect(queries.viewer).not.toHaveBeenCalled()
    expect(queries.order).not.toHaveBeenCalled()
    expect(queries.entry).not.toHaveBeenCalled()
  },
)
