// @vitest-environment jsdom

import { getFunctionName } from 'convex/server'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { ConventionPublicPage } from './convention-public-page'
import type { FunctionReference } from 'convex/server'
import type { ViewerAuthGate } from '@paper-pairings/core'
import type { ReactNode } from 'react'
import { Route } from '@/routes/conventions.$conventionId.index'

const queries = vi.hoisted(() => ({
  convention: vi.fn(),
  badge: vi.fn(),
  order: vi.fn(),
  flag: vi.fn(),
  tickets: vi.fn(),
  children: vi.fn(),
  write: vi.fn(),
  signIn: vi.fn(),
}))
const auth = vi.hoisted((): { viewer: ViewerAuthGate } => ({ viewer: 'ready' }))

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: ReactNode }) => children,
  createFileRoute: () => (options: object) => ({
    ...options,
    useParams: () => ({ conventionId: 'CONV01' }),
    useSearch: () => ({ invite: 'ABCDEFGHJK' }),
  }),
}))
vi.mock('@/components/shared/site-shell', () => ({
  SiteShell: ({ children }: { children: ReactNode }) => children,
  SiteShellBackLink: () => null,
}))
vi.mock('@/components/tournaments', () => ({
  TournamentLifecycleBadge: () => null,
  TournamentTable: () => null,
}))
vi.mock('@/lib/use-app-auth', () => ({
  useAppAuth: () => ({ refreshAuth: queries.signIn }),
}))
vi.mock('@/hooks/use-my-order', () => ({ useMyBadgeOrder: queries.order }))
vi.mock(import('@paper-pairings/core'), async (original) => ({
  ...(await original()),
  useViewerAuthGate: () => auth.viewer,
  useMyBadge: queries.badge,
  useRestartConvexAuth: () => vi.fn(),
  useMyBadgeRefundFlag: queries.flag,
  useStableQuery: queries.tickets,
}))
// Each write reports the function it called and the arguments it was given.
function write(ref: FunctionReference<'mutation' | 'action'>) {
  const name = getFunctionName(ref)
  return (args: unknown) => queries.write(name, args)
}
vi.mock('convex/react', () => ({
  useAction: write,
  useMutation: write,
  usePaginatedQuery: (_: unknown, args: unknown) => {
    queries.children(args)
    return { results: [], status: 'Exhausted' }
  },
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

// The invite link (CONTEXT.md "Invite Link"): the page hands the URL's code to
// every read and write, and only the server judges it.
const route = Route as unknown as {
  component: () => ReactNode
  validateSearch: (search: Record<string, unknown>) => { invite?: string }
}
let container: HTMLDivElement
let root: ReturnType<typeof createRoot>

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.clearAllMocks()
  container = document.createElement('div')
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  auth.viewer = 'ready'
  vi.unstubAllGlobals()
})

function openPrivate({
  viewer = 'ready',
  found = true,
  invited = true,
  badge = null,
  priceCents = 0,
}: {
  viewer?: ViewerAuthGate
  found?: boolean
  invited?: boolean
  badge?: { entryStatus: string } | null
  priceCents?: number
} = {}) {
  render('refunded', false, { priceCents })
  const page = queries.convention.getMockImplementation()!()
  auth.viewer = viewer
  queries.badge.mockReturnValue(badge)
  queries.convention.mockClear().mockReturnValue(
    found
      ? {
          ...page,
          invited,
          convention: { ...page.convention, visibility: 'private' },
        }
      : null,
  )
  act(() => root.render(<route.component />))
}

async function click(label: string) {
  const button = [...container.querySelectorAll('button')].find(
    (candidate) => candidate.textContent === label,
  )
  expect(button).toBeDefined()
  await act(() => Promise.resolve(button!.click()))
}

test.each([
  [
    'Register',
    0,
    'conventions/registrations:registerSelfForConvention',
    undefined,
  ],
  [
    'Get this badge',
    2000,
    'payments/checkout:createBadgeCheckout',
    'Could not start checkout.',
  ],
] as const)(
  'the invite code reaches every read and the %s write',
  async (label, priceCents, write_, failure) => {
    // Refuse the checkout so the test never leaves the page.
    if (failure) queries.write.mockRejectedValue(new Error(failure))
    openPrivate({ priceCents })
    const invite = expect.objectContaining({ inviteCode: 'ABCDEFGHJK' })
    expect(queries.convention).toHaveBeenLastCalledWith(
      expect.anything(),
      invite,
    )
    expect(queries.children).toHaveBeenLastCalledWith(invite)
    expect(queries.tickets).toHaveBeenLastCalledWith(expect.anything(), invite)
    await click(label)
    expect(queries.write).toHaveBeenCalledExactlyOnceWith(write_, {
      conventionId: 'convention',
      ticketTypeId: 'weekend',
      inviteCode: 'ABCDEFGHJK',
    })
  },
)

test('the route keeps a string invite and drops anything else', () => {
  expect(route.validateSearch({ invite: 'ABCDEFGHJK' }).invite).toBe(
    'ABCDEFGHJK',
  )
  expect(route.validateSearch({ invite: 1 }).invite).toBeUndefined()
  expect(route.validateSearch({}).invite).toBeUndefined()
})

test('a signed-out visitor sees the invited convention and is sent to sign in', async () => {
  openPrivate({ viewer: 'signedOut' })
  expect(container.textContent).toContain('Summer Con')
  await click('Sign in to register')
  expect(queries.signIn).toHaveBeenCalledWith({ ensureSignedIn: true })
})

test.each([
  ['pending', 'Loading convention'],
  ['signedOut', 'Sign in to view this event'],
  ['unverified', 'We couldn'],
  ['ready', 'Convention not found'],
] as const)(
  'a revoked link reads as its viewer deserves (%s)',
  (viewer, text) => {
    openPrivate({ viewer, found: false })
    expect(container.textContent).toContain(text)
    expect(container.textContent).not.toContain('Summer Con')
  },
)

test.each([
  ['staff without a live invite', false, null, false],
  ['an invited visitor', true, null, true],
  ['a returning badge holder', false, { entryStatus: 'cancelled' }, true],
])('a first badge takes the invite link: %s', (_, invited, badge, offered) => {
  openPrivate({ invited, badge })
  expect(container.textContent.includes('Weekend')).toBe(offered)
  expect(container.textContent.includes('invite link to register')).toBe(
    !offered,
  )
})
