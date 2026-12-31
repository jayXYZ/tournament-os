// @vitest-environment jsdom

import { act } from 'react'
import { htmlTreeAsString } from '@sentry/browser-utils'
import { createRoot } from 'react-dom/client'
import { getFunctionName } from 'convex/server'
import { expect, test, vi } from 'vitest'
import { stripeOnboardingWorkspace } from './workspace-storage'
import { StripeOnboardingNotice } from './paid-event/fee-preview'
import { StaffView } from './staff-view'
import { OrganizationProfileView } from './organization-profile-view'
import { OrganizationReviewNotice } from './organization-review-notice'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'

import type { FunctionReference } from 'convex/server'
import type { ReactNode } from 'react'
import type * as Router from '@tanstack/react-router'
import { Route as OrganizationRoute } from '@/routes/admin.organization'
import { Route as StripeRoute } from '@/routes/admin.stripe-return'

const workspace = vi.hoisted(() => ({
  organizationId: 'organization-a',
  role: 'owner',
  removed: false,
  search: '',
  select: vi.fn(),
  navigate: vi.fn(),
  mutate: vi.fn(),
  refresh: vi.fn(),
  read: vi.fn(),
  fees: [] as Array<unknown>,
  exceptions: new Map<string, Array<unknown>>(),
  more: vi.fn(),
  next: '',
  stripeConfigured: true,
  action: vi.fn(),
  blocker: null as 'convention' | 'tournament' | null,
  review: { reviewStatus: 'approved' },
}))

vi.mock('@tanstack/react-router', async () => {
  const { defaultParseSearch } = await vi.importActual<typeof Router>(
    '@tanstack/react-router',
  )
  return {
    createFileRoute:
      () =>
      (options: {
        validateSearch: (search: Record<string, unknown>) => unknown
      }) => ({
        options,
        useSearch: () =>
          options.validateSearch(defaultParseSearch(workspace.search)),
        useNavigate: () => workspace.navigate,
      }),
    Link: ({
      to,
      params,
      search,
      children,
    }: {
      to: string
      params: Record<string, string>
      search?: Record<string, string>
      children: ReactNode
    }) => (
      <a
        href={
          to.replace(/\$(\w+)/, (_, key: string) => params[key]) +
          (search ? '?' + new URLSearchParams(search).toString() : '')
        }
      >
        {children}
      </a>
    ),
  }
})

vi.mock('./organization-context', () => ({
  useOrganization: () => {
    const membership = { role: workspace.role }
    const selected = {
      organization: {
        _id: workspace.organizationId,
        name: workspace.organizationId,
        profileImageUrl: null,
        ...workspace.review,
      },
      membership,
    }
    return {
      selectedOrganizationId: workspace.organizationId,
      selectOrganization: workspace.select,
      organizations: workspace.removed
        ? []
        : [selected, { organization: { _id: 'organization-b' }, membership }],
      selectedOrganization: workspace.removed ? null : selected,
      clearSelectedOrganization: vi.fn(),
    }
  },
}))

vi.mock('convex/react', () => ({
  useAction: (query: FunctionReference<'action'>) => {
    const name = getFunctionName(query)
    return name === 'payments/fees:checkChargeFee' ||
      name === 'payments/refunds:checkRefundStatus' ||
      name === 'payments/payouts:retryPayout'
      ? (args: unknown) => workspace.action(name, args)
      : workspace.refresh
  },
  usePaginatedQuery: (
    query: FunctionReference<'query'>,
    args: { organizationId: string; section: string },
  ) => {
    if (getFunctionName(query) === 'payments/fees:listChargeFees') {
      workspace.read(getFunctionName(query), args)
      return {
        status: 'CanLoadMore',
        results: workspace.fees,
        loadMore: workspace.more,
      }
    }
    if (getFunctionName(query) === 'payments/queries:listPaymentExceptions') {
      workspace.read(getFunctionName(query), args)
      return {
        status: workspace.next === args.section ? 'CanLoadMore' : 'Exhausted',
        results:
          workspace.exceptions.get(args.organizationId + ':' + args.section) ??
          [],
        loadMore: workspace.more,
      }
    }
    workspace.read(getFunctionName(query))
    if (getFunctionName(query) === 'organizations:listMembers')
      return { status: 'Exhausted', results: [] }
    return {
      status: 'Exhausted',
      results: ['pending', 'accepted', 'revoked'].map((status) => ({
        _id: status,
        email: status + '@example.test',
        role: 'admin',
        delivery:
          workspace.organizationId === 'organization-a' ? 'queued' : 'disabled',
        canResend: workspace.organizationId === 'organization-a',
        status,
      })),
    }
  },
  useMutation: (mutation: FunctionReference<'mutation'>) => (args: unknown) =>
    workspace.mutate(getFunctionName(mutation), args),
  useQuery: (query: FunctionReference<'query'>, args: unknown) => {
    if (args === 'skip') return undefined
    const name = getFunctionName(query)
    if (name === 'organizations:listSuspended') return []
    workspace.read(name)
    if (name === 'organizations:getArchiveBlocker') {
      return (
        workspace.blocker && {
          kind: workspace.blocker,
          publicCode: '7K3M9Q',
          name: 'Winter Cup',
          message: 'Payments must settle.',
        }
      )
    }
    if (name === 'payments/connect:getOrganizationPaymentSettings') {
      return {
        canManage: true,
        stripeConfigured: workspace.stripeConfigured,
        connection: null,
      }
    }
    throw new Error(`Unexpected query ${name}`)
  },
}))

test('switching organizations requires a fresh US acknowledgement', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  workspace.organizationId = 'organization-a'
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)

  function checkbox() {
    const element =
      container.querySelector<HTMLButtonElement>('[role="checkbox"]')
    if (!element) throw new Error('US acknowledgement checkbox not found')
    return element
  }

  function connectButton() {
    const element = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent === 'Connect Stripe',
    )
    if (!element) throw new Error('Connect Stripe button not found')
    return element
  }

  try {
    await act(() => root.render(<OrganizationProfileView />))
    expect(checkbox().getAttribute('aria-checked')).toBe('false')
    expect(connectButton().disabled).toBe(true)

    await act(() => checkbox().click())
    expect(connectButton().disabled).toBe(false)

    // A normal rerender in the same organization preserves the confirmation.
    await act(() => root.render(<OrganizationProfileView />))
    expect(checkbox().getAttribute('aria-checked')).toBe('true')
    expect(connectButton().disabled).toBe(false)

    workspace.organizationId = 'organization-b'
    await act(() => root.render(<OrganizationProfileView />))
    expect(checkbox().getAttribute('aria-checked')).toBe('false')
    expect(connectButton().disabled).toBe(true)

    await act(() => checkbox().click())
    expect(connectButton().disabled).toBe(false)

    workspace.organizationId = 'organization-a'
    await act(() => root.render(<OrganizationProfileView />))
    expect(checkbox().getAttribute('aria-checked')).toBe('false')
    expect(connectButton().disabled).toBe(true)
  } finally {
    await act(() => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
  }
})

test.each([
  [{ reviewStatus: 'approved' }, null],
  [
    { reviewStatus: 'unreviewed', reviewRequestedAt: 1 },
    'You can run private events now',
  ],
  [
    { reviewStatus: 'rejected', reviewNote: 'Taken by another store.' },
    'not approved: Taken by another store.',
  ],
  [
    { reviewStatus: 'rejected', reviewRequestedAt: 1 },
    'awaiting another review',
  ],
  [
    {
      reviewStatus: 'approved',
      reviewRequestedAt: 1,
      pendingName: 'Side Street',
    },
    'The new name “Side Street” is awaiting review',
  ],
  [
    { reviewStatus: 'approved', reviewNote: 'Too close to a brand.' },
    'The new name was not approved: Too close to a brand.',
  ],
])('the workspace explains review state %j', async (review, message) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  workspace.review = review
  const container = document.createElement('div')
  const root = createRoot(container)
  try {
    await act(() => root.render(<OrganizationReviewNotice />))
    if (message === null) expect(container.textContent).toBe('')
    else expect(container.textContent).toContain(message)
    // An event page shows its own organization's state, not the selected one's.
    for (const other of ['organization-b' as Id<'organizations'>, null]) {
      await act(() =>
        root.render(<OrganizationReviewNotice organizationId={other} />),
      )
      expect(container.textContent).toBe('')
    }
  } finally {
    workspace.review = { reviewStatus: 'approved' }
    await act(() => root.unmount())
    vi.unstubAllGlobals()
  }
})

test('the name field follows a review decision made while the page is open', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const container = document.createElement('div')
  const root = createRoot(container)
  const renaming = { reviewStatus: 'approved', pendingName: 'Side Street' }
  const name = () =>
    container.querySelector<HTMLInputElement>('#profile-organization-name')
      ?.value
  try {
    workspace.review = renaming
    await act(() => root.render(<OrganizationProfileView />))
    expect(name()).toBe('Side Street')
    workspace.review = { reviewStatus: 'approved' }
    await act(() => root.render(<OrganizationProfileView />))
    expect(name()).toBe(workspace.organizationId)
  } finally {
    workspace.review = { reviewStatus: 'approved' }
    await act(() => root.unmount())
    vi.unstubAllGlobals()
  }
})

test.each(['convention', 'tournament'] as const)(
  'archive links to the blocking %s by public code',
  async (kind) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    workspace.blocker = kind
    const container = document.createElement('div')
    const root = createRoot(container)
    try {
      await act(() => root.render(<OrganizationProfileView />))
      expect(container.textContent).toContain('Payments must settle.')
      const link = container.querySelector(
        `a[href="/admin/${kind}s/7K3M9Q/settings"]`,
      )
      expect(link?.textContent).toBe('Open Winter Cup settings')
      workspace.blocker = null
      await act(() => root.render(<OrganizationProfileView />))
      expect(container.textContent).not.toContain('Open Winter Cup settings')
    } finally {
      workspace.blocker = null
      await act(() => root.unmount())
      vi.unstubAllGlobals()
    }
  },
)

test('an Admin can save and revoke, losing access clears open forms and subscriptions', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  const render = () =>
    act(() =>
      root.render(
        <>
          <OrganizationProfileView />
          <StaffView />
        </>,
      ),
    )
  const button = (text: string) =>
    Array.from(container.querySelectorAll('button')).find(
      (item) => item.textContent === text,
    )
  try {
    workspace.role = 'admin'
    workspace.organizationId = 'organization-a'
    workspace.read.mockClear()
    await render()
    expect(workspace.read).not.toHaveBeenCalledWith(
      'organizations:getArchiveBlocker',
    )
    expect(button('Archive organization')).toBeUndefined()
    expect(button('Connect Stripe')).toBeDefined()
    expect(button('Save changes')?.disabled).toBe(false)
    await act(() => button('Save changes')!.click())
    expect(workspace.mutate).toHaveBeenCalledWith(
      'organizations:updateProfile',
      { organizationId: 'organization-a', name: 'organization-a' },
    )
    expect(button('Create invitation')?.disabled).toBe(false)
    expect(
      container.querySelectorAll('[aria-label^="Revoke invitation"]'),
    ).toHaveLength(1)
    expect(container.textContent).toContain('Email queued')
    for (const label of ['Resend', 'Revoke invitation']) {
      const action = button(label)!
      expect(htmlTreeAsString(action, { maxStringLength: 1000 })).not.toContain(
        '@',
      )
      expect(
        document.getElementById(action.getAttribute('aria-describedby')!)
          ?.textContent,
      ).toContain('pending@example.test')
    }
    await act(() => button('Resend')!.click())
    expect(workspace.mutate).toHaveBeenCalledWith(
      'organizations:resendInvitation',
      { invitationId: 'pending', role: 'admin' },
    )
    await act(() => button('Revoke invitation')!.click())
    expect(workspace.mutate).toHaveBeenCalledWith(
      'organizations:revokeInvitation',
      { invitationId: 'pending' },
    )
    const email = container.querySelector<HTMLInputElement>('#invite-email')!
    email.value = 'draft@example.test'
    workspace.organizationId = 'organization-b'
    await render()
    expect(button('Resend')).toBeUndefined()
    expect(button('Revoke invitation')).toBeDefined()
    expect(container.textContent).toContain('Email not enabled')
    expect(
      container.querySelector<HTMLInputElement>('#invite-email')?.value,
    ).toBe('')
    workspace.read.mockClear()
    workspace.role = 'staff'
    await render()
    expect(workspace.read).not.toHaveBeenCalled()
    expect(button('Save changes')?.disabled).toBe(true)
    expect(
      container.querySelector<HTMLInputElement>('#profile-image')?.disabled,
    ).toBe(true)
    for (const label of [
      'Archive organization',
      'Connect Stripe',
      'Create invitation',
      'Revoke invitation',
    ])
      expect(button(label)).toBeUndefined()
    await act(() =>
      root.render(
        <StripeOnboardingNotice
          organizationId={'organization-b' as Id<'organizations'>}
          canManage={false}
          hasConnection={false}
          chargingPhrase="an entry fee"
        />,
      ),
    )
    expect(container.textContent).toContain('Ask an owner or admin')
    expect(container.querySelector('a')).toBeNull()
    workspace.removed = true
    await render()
    expect(container.querySelector('form')).toBeNull()
    expect(container.textContent).toContain('Select an organization')
  } finally {
    workspace.role = 'owner'
    workspace.removed = false
    await act(() => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
  }
})

test('Stripe return refreshes only the initiating workspace while the user can manage it', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const container = document.createElement('div')
  const root = createRoot(container)
  const ReturnPage = StripeRoute.options.component!
  const render = () => act(() => root.render(<ReturnPage />))
  try {
    workspace.refresh.mockResolvedValue({ payoutsReady: false })
    workspace.role = 'admin'
    workspace.organizationId = 'organization-b'
    const blocked = vi
      .spyOn(window, 'sessionStorage', 'get')
      .mockImplementation(() => {
        throw new Error('storage blocked')
      })
    try {
      stripeOnboardingWorkspace.write('organization-b' as Id<'organizations'>)
      await render()
      expect(container.textContent).toContain(
        'choose Refresh status under Payments',
      )
      workspace.search = '?refresh=1'
      await render()
      expect(container.textContent).toContain(
        'choose Continue onboarding under Payments',
      )
      expect(workspace.refresh).not.toHaveBeenCalled()
    } finally {
      workspace.search = ''
      blocked.mockRestore()
    }
    stripeOnboardingWorkspace.write('organization-a' as Id<'organizations'>)
    workspace.role = 'staff'
    await render()
    expect(workspace.refresh).not.toHaveBeenCalled()
    expect(container.textContent).toContain(
      'Select the organization where you started onboarding',
    )
    expect(container.textContent).not.toContain('Continue onboarding')
    workspace.organizationId = 'organization-a'
    workspace.role = 'admin'
    await render()
    expect(workspace.refresh).toHaveBeenCalledExactlyOnceWith({
      organizationId: 'organization-a',
    })
    expect(container.textContent).toContain('Continue onboarding')
    workspace.role = 'staff'
    await render()
    expect(container.textContent).not.toContain('Continue onboarding')
    expect(workspace.refresh).toHaveBeenCalledTimes(1)
  } finally {
    workspace.role = 'owner'
    stripeOnboardingWorkspace.write(null)
    await act(() => root.unmount())
    vi.unstubAllGlobals()
  }
})

test('a payment link opened in a fresh tab selects only the authorized event workspace', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const container = document.createElement('div')
  const root = createRoot(container)
  const Page = OrganizationRoute.options.component!
  const render = () => act(() => root.render(<Page />))
  try {
    workspace.organizationId = 'organization-a'
    await act(() =>
      root.render(
        <StripeOnboardingNotice
          organizationId={'organization-b' as Id<'organizations'>}
          canManage
          hasConnection={false}
          chargingPhrase="an entry fee"
        />,
      ),
    )
    const href = container.querySelector('a')!.href
    expect(href).toContain('/admin/organization?paymentsFor=organization-b')
    workspace.search = new URL(href).search
    workspace.role = 'staff'
    workspace.read.mockClear()
    await render()
    expect(container.textContent).toContain('unavailable')
    expect(new URL(container.querySelector('a')!.href).search).toBe('')
    expect(workspace.select).not.toHaveBeenCalled()
    workspace.role = 'admin'
    workspace.removed = true
    await render()
    expect(workspace.select).not.toHaveBeenCalled()
    workspace.removed = false
    await render()
    expect(workspace.select).toHaveBeenCalledExactlyOnceWith('organization-b')
    expect(workspace.navigate).not.toHaveBeenCalled()
    expect(workspace.read).not.toHaveBeenCalled()
    workspace.organizationId = 'organization-b'
    await render()
    expect(workspace.navigate).toHaveBeenCalledWith({
      search: {},
      replace: true,
    })
    workspace.search = ''
    await render()
    expect(container.textContent).toContain('Connect Stripe')
  } finally {
    workspace.search = ''
    workspace.removed = false
    workspace.role = 'owner'
    await act(() => root.unmount())
    vi.unstubAllGlobals()
  }
})

test('the payment queue keeps checks, whole-payout retries and operator cases separate across role and workspace changes', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const container = document.createElement('div')
  const root = createRoot(container)
  const render = () => act(() => root.render(<OrganizationProfileView />))
  const buttons = (label: string) =>
    Array.from(container.querySelectorAll('button')).filter(
      (button) => button.textContent === label,
    )
  const cup = {
    name: 'Spring Cup',
    publicCode: 'ABCDEF',
    event: { tournamentId: 'cup' },
    updatedAt: 42,
  }
  const con = {
    name: 'Expo',
    publicCode: '123456',
    event: { conventionId: 'expo' },
    updatedAt: 84,
  }
  const refund = {
    kind: 'refund',
    refundId: 'parked',
    orderId: 'entry',
    amountCents: 2000,
    canCheck: true,
  }
  const payout = {
    kind: 'payout',
    payoutId: 'blocked',
    waitingForRefunds: true,
  }
  workspace.organizationId = 'organization-a'
  workspace.role = 'admin'
  workspace.exceptions.set('organization-a:parkedRefund', [
    { ...cup, details: refund },
  ])
  workspace.exceptions.set('organization-a:failedRefund', [
    { ...con, details: { ...refund, refundId: 'debt', canCheck: false } },
  ])
  workspace.exceptions.set('organization-a:blockedPayout', [
    { ...cup, details: payout },
  ])
  workspace.exceptions.set('organization-a:failedPayout', [
    {
      ...con,
      details: { ...payout, payoutId: 'failed', waitingForRefunds: false },
    },
  ])
  workspace.exceptions.set('organization-a:disputed', [
    {
      ...con,
      details: {
        kind: 'dispute',
        orderId: 'badge',
        amountCents: 1000,
        transferStatus: 'sent',
      },
    },
  ])
  workspace.exceptions.set('organization-a:parkedTransfer', [
    {
      ...con,
      details: {
        kind: 'transfer',
        orderId: 'badge',
        transferId: 'unconfirmed',
        amountCents: 900,
        outcomeUnknown: true,
        payoutStatus: 'blocked',
      },
    },
  ])
  workspace.next = 'processingRefund'
  try {
    await render()
    expect(
      container.querySelector('a[href="/admin/tournaments/ABCDEF/settings"]')
        ?.textContent,
    ).toContain('Spring Cup')
    expect(
      container.querySelector('a[href="/admin/conventions/123456/settings"]')
        ?.textContent,
    ).toContain('Expo')
    expect(container.textContent).toContain('Never send a replacement')
    expect(container.textContent).toContain('The transfer went through')
    expect(container.textContent).toContain('No money returned')
    expect(container.textContent).toContain('Wait for refunds')
    expect(buttons('Check refund status')).toHaveLength(1)
    expect(buttons('Retry payout')).toHaveLength(1)
    expect(container.textContent).toContain('No open cases on this page')
    await act(() => buttons('Load more processing refunds')[0].click())
    expect(workspace.more).toHaveBeenCalledWith(8)
    let finish!: () => void
    workspace.action.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = () => resolve({ result: 'unresolved' })
      }),
    )
    await act(() => buttons('Check refund status')[0].click())
    expect(workspace.action).toHaveBeenCalledWith(
      'payments/refunds:checkRefundStatus',
      { refundId: 'parked' },
    )
    expect(buttons('Retry payout')[0].disabled).toBe(true)
    expect(buttons('Check refund status')[0].disabled).toBe(true)
    await act(() => finish())
    expect(container.querySelector('[role="status"]')?.textContent).toContain(
      'operator with reference parked',
    )
    await act(() => buttons('Retry payout')[0].click())
    expect(workspace.action).toHaveBeenCalledWith(
      'payments/payouts:retryPayout',
      { conventionId: 'expo' },
    )
    expect(workspace.action).toHaveBeenCalledTimes(2)
    workspace.action.mockResolvedValueOnce({
      result: 'settled',
      status: 'failed',
    })
    await act(() => buttons('Check refund status')[0].click())
    workspace.exceptions.delete('organization-a:parkedRefund')
    await render()
    expect(container.querySelector('[role="status"]')?.textContent).toContain(
      'operator with reference parked',
    )
    workspace.exceptions.set('organization-a:parkedRefund', [
      { ...cup, details: refund },
    ])
    workspace.stripeConfigured = false
    await render()
    expect(buttons('Check refund status')).toHaveLength(0)
    expect(buttons('Retry payout')).toHaveLength(0)
    expect(container.textContent).toContain('Stripe is unavailable here')
    expect(container.textContent).not.toContain('Check the existing refund')
    workspace.stripeConfigured = true
    workspace.next = ''
    workspace.organizationId = 'organization-b'
    await render()
    expect(container.textContent).toContain('No payment exceptions')
    expect(container.textContent).not.toContain(
      'operator with reference parked',
    )
    expect(container.textContent).not.toContain('Spring Cup')
    workspace.organizationId = 'organization-a'
    workspace.role = 'staff'
    workspace.read.mockClear()
    await render()
    expect(workspace.read).not.toHaveBeenCalled()
    expect(container.textContent).not.toContain('Payment exceptions')
  } finally {
    await act(() => root.unmount())
    workspace.role = 'owner'
    workspace.next = ''
    workspace.stripeConfigured = true
    workspace.exceptions.clear()
    vi.unstubAllGlobals()
  }
})

test('processing fees load on request, identify the order, and stay within the selected organization', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  workspace.organizationId = 'organization-a'
  workspace.role = 'admin'
  workspace.read.mockClear()
  workspace.action.mockClear()
  const entry = {
    orderId: 'entry',
    name: 'Cup',
    kind: 'tournament',
    estimatedCents: 85,
    verified: null,
  }
  workspace.fees = [
    entry,
    {
      orderId: 'pass',
      name: 'Expo',
      kind: 'convention',
      estimatedCents: 95,
      verified: { actualCents: 90, varianceCents: -5, checkedAt: 42 },
    },
  ]
  const container = document.createElement('div')
  const root = createRoot(container)
  const render = () => act(() => root.render(<OrganizationProfileView />))
  const button = (text: string) =>
    Array.from(container.querySelectorAll('button')).find(
      (el) => el.textContent === text,
    )
  try {
    await render()
    expect(workspace.read).not.toHaveBeenCalledWith(
      'payments/fees:listChargeFees',
      expect.anything(),
    )
    await act(() => button('Review processing fees')!.click())
    expect(workspace.read).toHaveBeenCalledWith(
      'payments/fees:listChargeFees',
      { organizationId: 'organization-a' },
    )
    expect(container.textContent).toContain('Expo · Badge')
    expect(container.textContent).toContain(
      'Actual $0.90 · $0.05 below estimate',
    )
    expect(button('Check fee')?.getAttribute('aria-label')).toBe(
      'Check fee for Cup, order entry',
    )
    workspace.action.mockResolvedValueOnce('pending')
    await act(() => button('Check fee')!.click())
    expect(workspace.action).toHaveBeenCalledWith(
      'payments/fees:checkChargeFee',
      { organizationId: 'organization-a', orderId: 'entry' },
    )
    expect(container.textContent).toContain('Check again later')
    await act(() => button('Load more charges')!.click())
    expect(workspace.more).toHaveBeenCalledWith(8)
    workspace.action.mockResolvedValueOnce('recorded')
    await act(() => button('Check fee')!.click())
    const recorded = {
      ...entry,
      verified: { actualCents: 97, varianceCents: 12, checkedAt: 42 },
    }
    workspace.fees = [recorded]
    await render()
    expect(button('Check fee')).toBeUndefined()
    expect(container.textContent).toContain('$0.12 above estimate')
    expect(container.textContent).toContain('Fee recorded')
    workspace.fees = [{ ...entry, estimatedCents: null }]
    await render()
    expect(container.textContent).toContain('Unable to verify the order')
    expect(container.textContent).not.toContain('Fee recorded')
    workspace.fees = [entry]
    await render()
    workspace.action.mockResolvedValueOnce('mismatch')
    await act(() => button('Check fee')!.click())
    workspace.fees = [recorded]
    await render()
    expect(container.textContent).toContain('Stripe records disagree')
    workspace.organizationId = 'organization-b'
    await render()
    expect(container.textContent).not.toContain('above estimate')
    expect(container.textContent).not.toContain('Stripe records disagree')
    expect(container.textContent).not.toContain('Fee recorded')
    workspace.role = 'staff'
    await render()
    expect(button('Review processing fees')).toBeUndefined()
  } finally {
    await act(() => root.unmount())
    workspace.role = 'owner'
    workspace.fees = []
    workspace.organizationId = 'organization-a'
    vi.unstubAllGlobals()
  }
})
