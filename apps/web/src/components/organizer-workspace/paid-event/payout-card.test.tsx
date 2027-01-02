// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { getFunctionName } from 'convex/server'
import { expect, test, vi } from 'vitest'
import {
  EventPayout,
  PaidEventPayoutCard,
  REFUNDS_NEEDING_ATTENTION_PAGE_SIZE,
} from './payout-card'
import type { FunctionReference } from 'convex/server'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { RefundsNeedingAttention } from './payout-card'

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  }),
}))

type Refund = RefundsNeedingAttention['results'][number]

function refund(index: number, status: Refund['status']): Refund {
  return {
    refundId: `refund-${status}-${index}` as Refund['refundId'],
    status,
    playerName: `Player ${index}`,
    amountCents: 2194,
    attemptCount: status === 'needs_attention' ? 5 : 1,
    lastError: status === 'needs_attention' ? 'socket hang up' : null,
    updatedAt: 0,
  }
}

function list(
  results: Array<Refund>,
  status: RefundsNeedingAttention['status'],
  loadMore = vi.fn(),
): RefundsNeedingAttention {
  return {
    results,
    status,
    isLoading: status === 'LoadingFirstPage' || status === 'LoadingMore',
    loadMore,
  } as RefundsNeedingAttention
}

const copy = {
  title: 'Entry fee payout',
  description: 'Entry fees transfer when the tournament completes.',
  pendingMessage:
    'The payout runs automatically once the tournament is completed.',
  feesLabel: 'entry fees',
}

function buttons(container: HTMLElement, label: string) {
  return Array.from(container.querySelectorAll('button')).filter(
    (button) => button.textContent === label,
  )
}

test('each refund list pages on its own, and a processing refund is checkable behind a page of parked ones', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  const loadMoreUnresolved = vi.fn()
  const loadMoreProcessing = vi.fn()
  const onCheckRefund = vi
    .fn()
    .mockResolvedValue({ result: 'settled', status: 'succeeded' })

  const parked = Array.from(
    { length: REFUNDS_NEEDING_ATTENTION_PAGE_SIZE },
    (_, index) => refund(index, 'needs_attention'),
  )
  const processing = [refund(99, 'pending')]

  try {
    // The tournament has not completed: the lists still show, with their
    // checks, since a parked refund needs the owner before the payout.
    await act(() =>
      root.render(
        <PaidEventPayoutCard
          completed={false}
          payout={undefined}
          unresolvedRefunds={list(parked, 'CanLoadMore', loadMoreUnresolved)}
          processingRefunds={list(processing, 'Exhausted', loadMoreProcessing)}
          onRetry={() => Promise.resolve()}
          onCheckRefund={onCheckRefund}
          copy={copy}
        />,
      ),
    )
    expect(buttons(container, 'Check refund status')).toHaveLength(
      REFUNDS_NEEDING_ATTENTION_PAGE_SIZE + 1,
    )
    expect(container.textContent).toContain('Stripe is still processing the')

    // Only the list with more pages offers to load them, and it asks for
    // one more page of its own.
    expect(buttons(container, 'Load more processing refunds')).toHaveLength(0)
    const [loadMore] = buttons(container, 'Load more unresolved refunds')
    expect(loadMore).toBeDefined()
    await act(() => loadMore.click())
    expect(loadMoreUnresolved).toHaveBeenCalledWith(
      REFUNDS_NEEDING_ATTENTION_PAGE_SIZE,
    )
    expect(loadMoreProcessing).not.toHaveBeenCalled()

    // The processing refund's check runs without any parked row settling.
    const checks = buttons(container, 'Check refund status')
    await act(() => checks[checks.length - 1].click())
    expect(onCheckRefund).toHaveBeenCalledTimes(1)
    expect(onCheckRefund).toHaveBeenCalledWith(processing[0].refundId)
  } finally {
    await act(() => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
  }
})

test('a list whose loaded refunds all settled stays up and loads its next page itself', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  const loadMoreUnresolved = vi.fn()
  const loadMoreProcessing = vi.fn()
  const onCheckRefund = vi.fn()

  function render(
    unresolvedRefunds: RefundsNeedingAttention,
    processingRefunds: RefundsNeedingAttention,
  ) {
    return act(() =>
      root.render(
        <PaidEventPayoutCard
          completed={false}
          payout={undefined}
          unresolvedRefunds={unresolvedRefunds}
          processingRefunds={processingRefunds}
          onRetry={() => Promise.resolve()}
          onCheckRefund={onCheckRefund}
          copy={copy}
        />,
      ),
    )
  }

  try {
    // Every loaded parked refund settled, but Stripe still holds more
    // behind them: the list keeps its load-more button and asks for the
    // next page on its own, so the rest are reachable without a remount.
    await render(
      list([], 'CanLoadMore', loadMoreUnresolved),
      list([], 'Exhausted', loadMoreProcessing),
    )
    expect(buttons(container, 'Check refund status')).toHaveLength(0)
    expect(buttons(container, 'Load more unresolved refunds')).toHaveLength(1)
    expect(loadMoreUnresolved).toHaveBeenCalledTimes(1)
    expect(loadMoreUnresolved).toHaveBeenCalledWith(
      REFUNDS_NEEDING_ATTENTION_PAGE_SIZE,
    )
    expect(loadMoreProcessing).not.toHaveBeenCalled()

    // While that page loads the button shows it, disabled, and the list
    // does not ask again.
    await render(
      list([], 'LoadingMore', loadMoreUnresolved),
      list([], 'Exhausted', loadMoreProcessing),
    )
    const [loading] = buttons(container, 'Loading more unresolved refunds…')
    expect(loading).toBeDefined()
    expect(loading.disabled).toBe(true)
    expect(loadMoreUnresolved).toHaveBeenCalledTimes(1)

    // The page arrives: its rows show, and the list is exhausted.
    await render(
      list([refund(21, 'needs_attention')], 'Exhausted', loadMoreUnresolved),
      list([], 'Exhausted', loadMoreProcessing),
    )
    expect(buttons(container, 'Check refund status')).toHaveLength(1)
    expect(buttons(container, 'Load more unresolved refunds')).toHaveLength(0)
    expect(loadMoreUnresolved).toHaveBeenCalledTimes(1)

    // Nothing stalled and nothing left to load: no refund section at all.
    await render(
      list([], 'Exhausted', loadMoreUnresolved),
      list([], 'Exhausted', loadMoreProcessing),
    )
    expect(buttons(container, 'Check refund status')).toHaveLength(0)
    expect(container.querySelectorAll('ul')).toHaveLength(0)
    expect(container.textContent).not.toContain('Load more')
  } finally {
    await act(() => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
  }
})

const payments = vi.hoisted(() => ({
  canManage: true,
  read: vi.fn(),
  action: vi.fn(),
  mutate: vi.fn(),
  page: vi.fn(),
}))
vi.mock('convex/react', () => ({
  useQuery: (query: FunctionReference<'query'>, args: unknown) => {
    if (args === 'skip') return undefined
    const name = getFunctionName(query)
    payments.read(name, args)
    if (name === 'payments/connect:getOrganizationPaymentSettings')
      return { canManage: payments.canManage }
    return {
      status: 'blocked',
      absorbedFeeCents: 0,
      remainingDeductionCents: 0,
    }
  },
  useAction: () => payments.action,
  useMutation: () => payments.mutate,
  usePaginatedQuery: payments.page,
}))

test.each(['tournament', 'convention'])(
  'a direct %s link uses the event organization for recovery and stops reading after demotion',
  async (kind) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    const container = document.createElement('div')
    const root = createRoot(container)
    const organizationId = 'organization-b' as Id<'organizations'>
    const event =
      kind === 'tournament'
        ? { tournamentId: 'cup' as Id<'tournaments'> }
        : { conventionId: 'fest' as Id<'conventions'> }
    const render = () =>
      act(() =>
        root.render(
          <EventPayout
            event={event}
            organizationId={organizationId}
            isPaid
            completed
            copy={copy}
          />,
        ),
      )
    try {
      payments.canManage = true
      payments.page.mockReturnValue(list([refund(1, 'pending')], 'Exhausted'))
      await render()
      expect(payments.read).toHaveBeenCalledWith(
        'payments/connect:getOrganizationPaymentSettings',
        { organizationId },
      )
      await act(() => buttons(container, 'Retry payout')[0].click())
      expect(payments.mutate).toHaveBeenCalledWith(event)
      payments.canManage = false
      payments.page.mockClear()
      payments.read.mockClear()
      await render()
      expect(payments.page).not.toHaveBeenCalled()
      expect(payments.read).toHaveBeenCalledTimes(1)
      expect(container.textContent).toBe('')
    } finally {
      await act(() => root.unmount())
      vi.unstubAllGlobals()
    }
  },
)
