import { useEffect, useState } from 'react'
import { toast } from 'sonner'

import { mutationErrorMessage } from '@paper-pairings/core'
import { useAction, usePaginatedQuery, useQuery } from 'convex/react'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import type { UsePaginatedQueryReturnType } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import { LoadMoreButton } from '@/components/shared/load-more-button'
import { SectionHeader } from '@/components/shared/section-header'
import { formatCents } from '@/lib/money'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'

type PayoutSummary = FunctionReturnType<
  typeof api.payments.payouts.getTournamentPayout
>
// One of the card's two refund lists (unresolved, processing) as
// usePaginatedQuery hands it over: the rows loaded so far, the paging
// status, and loadMore.
export type RefundsNeedingAttention = UsePaginatedQueryReturnType<
  typeof api.payments.refunds.listRefundsNeedingAttention
>
type RefundNeedingAttention = RefundsNeedingAttention['results'][number]
type RefundStatusCheck = FunctionReturnType<
  typeof api.payments.refunds.checkRefundStatus
>

// How many refunds each list loads per page; the wrappers pass it as the
// initial page size and the card asks for the same again on each load.
// Under the backend's cap (REFUNDS_NEEDING_ATTENTION_PAGE): a card with
// more rows than this has a mass stall on its hands and pages through it.
export const REFUNDS_NEEDING_ATTENTION_PAGE_SIZE = 20

export type PaidEventPayoutCopy = {
  title: string
  description: string
  // Shown until the event completes and the sweep starts.
  pendingMessage: string
  // 'entry fees' | 'badge fees', for the absorbed-fee breakdown line.
  feesLabel: string
}

// What a status check established, in the organizer's terms. A check that
// found nothing leaves the refund (and the payout) exactly as it was; the
// reference is what the platform operator needs to take it further.
export function describeRefundCheck(
  check: RefundStatusCheck,
  refundId: RefundNeedingAttention['refundId'],
) {
  const contactOperator = `Contact the platform operator with reference ${refundId}.`
  switch (check.result) {
    case 'settled':
      return check.status === 'succeeded'
        ? {
            kind: 'success' as const,
            message: 'Stripe confirmed this refund went through.',
          }
        : {
            kind: 'info' as const,
            message:
              'Stripe reports this refund failed. No money was returned. Contact the platform operator about any outstanding balance.',
          }
    case 'processing':
      return {
        kind: 'info' as const,
        message: 'Stripe is still processing this refund. Check again later.',
      }
    case 'unresolved':
      return {
        kind: 'warning' as const,
        message: `No matching refund was found. This does not prove the refund failed. ${contactOperator}`,
      }
    case 'mismatch':
      return {
        kind: 'warning' as const,
        message: `Stripe holds a refund for this entry with a different amount (${formatCents(check.amountCents)}). ${contactOperator}`,
      }
    case 'conflict':
      return {
        kind: 'warning' as const,
        message: `Stripe holds a second refund for this entry besides the one on record. Nothing was changed. ${contactOperator}`,
      }
    case 'check_failed':
      return {
        kind: 'error' as const,
        message: `Could not check this refund with Stripe: ${check.message}`,
      }
  }
}

// Whether a list still has anything to show: rows loaded, or pages left to
// load. An empty list that can load more has had every loaded row settle
// (or move to the other list) out from under it — Convex shrinks a page as
// rows leave it rather than refilling it from later rows — and the refunds
// behind it still block the payout, so it must stay reachable.
function refundListIsLive(list: RefundsNeedingAttention) {
  return (
    list.results.length > 0 ||
    list.status === 'CanLoadMore' ||
    list.status === 'LoadingMore'
  )
}

// One of the card's refund lists: the rows loaded so far, each with its
// check, and the button that loads the next page. Renders nothing once the
// list is empty with no pages left, so a card with nothing stalled shows
// no refund rows at all. An empty list with pages left loads the next one
// itself, so settling the last loaded refund brings the rest into view
// without a click; the button stays up meanwhile.
function RefundList({
  list,
  loadMoreLabel,
  loadingLabel,
  checkingRefund,
  onCheck,
}: {
  list: RefundsNeedingAttention
  loadMoreLabel: string
  loadingLabel: string
  checkingRefund: RefundNeedingAttention['refundId'] | null
  onCheck: (refundId: RefundNeedingAttention['refundId']) => void
}) {
  const drained = list.results.length === 0 && list.status === 'CanLoadMore'
  const { loadMore } = list
  useEffect(() => {
    if (drained) {
      loadMore(REFUNDS_NEEDING_ATTENTION_PAGE_SIZE)
    }
  }, [drained, loadMore])

  if (!refundListIsLive(list)) {
    return null
  }
  return (
    <div className="flex flex-col gap-2">
      {list.results.length > 0 ? (
        <ul className="flex flex-col gap-2">
          {list.results.map((refund) => (
            <li
              key={refund.refundId}
              className={cn(
                'flex flex-wrap items-center justify-between gap-2 rounded-md border p-3',
                refund.status === 'needs_attention' && 'border-destructive/40',
              )}
            >
              <div className="flex flex-col gap-1 text-sm">
                {refund.status === 'needs_attention' ? (
                  <>
                    <span>
                      We couldn't confirm the outcome of the{' '}
                      {formatCents(refund.amountCents)} refund to{' '}
                      {refund.playerName ?? 'a player'}. The payout remains
                      paused.
                    </span>
                    {refund.lastError ? (
                      <span className="text-muted-foreground">
                        {refund.lastError}
                      </span>
                    ) : null}
                    <span className="text-muted-foreground">
                      Check its status, or contact the platform operator with
                      reference {refund.refundId} ({refund.attemptCount}{' '}
                      recorded{' '}
                      {refund.attemptCount === 1 ? 'attempt' : 'attempts'}).
                    </span>
                  </>
                ) : (
                  <>
                    <span>
                      Stripe is still processing the{' '}
                      {formatCents(refund.amountCents)} refund to{' '}
                      {refund.playerName ?? 'a player'}. The payout stays paused
                      until it settles.
                    </span>
                    <span className="text-muted-foreground">
                      It settles on its own once Stripe reports it; check its
                      status to confirm sooner (reference {refund.refundId}).
                    </span>
                  </>
                )}
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={checkingRefund !== null}
                onClick={() => onCheck(refund.refundId)}
              >
                {checkingRefund === refund.refundId ? (
                  <Spinner data-icon="inline-start" />
                ) : null}
                Check refund status
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      <LoadMoreButton
        status={list.status}
        onLoadMore={() => loadMore(REFUNDS_NEEDING_ATTENTION_PAGE_SIZE)}
        label={loadMoreLabel}
        loadingLabel={loadingLabel}
      />
    </div>
  )
}

// Direct event links can belong to a different organization from the
// sidebar selection. Subscribe to recovery data only for that event's managers.
type PaymentEvent =
  | { tournamentId: Id<'tournaments'> }
  | { conventionId: Id<'conventions'> }

export function EventPayout({
  organizationId,
  event,
  isPaid,
  completed,
  copy,
}: {
  organizationId: Id<'organizations'>
  event: PaymentEvent
  isPaid: boolean
  completed: boolean
  copy: PaidEventPayoutCopy
}) {
  const settings = useQuery(
    api.payments.connect.getOrganizationPaymentSettings,
    isPaid ? { organizationId } : 'skip',
  )
  if (!settings?.canManage) return null
  return <PaymentRecovery event={event} completed={completed} copy={copy} />
}

function PaymentRecovery({
  event,
  completed,
  copy,
}: {
  event: PaymentEvent
  completed: boolean
  copy: PaidEventPayoutCopy
}) {
  const tournamentPayout = useQuery(
    api.payments.payouts.getTournamentPayout,
    completed && 'tournamentId' in event ? event : 'skip',
  )
  const conventionPayout = useQuery(
    api.payments.payouts.getConventionPayout,
    completed && 'conventionId' in event ? event : 'skip',
  )
  const unresolvedRefunds = usePaginatedQuery(
    api.payments.refunds.listRefundsNeedingAttention,
    { ...event, status: 'needs_attention' },
    { initialNumItems: REFUNDS_NEEDING_ATTENTION_PAGE_SIZE },
  )
  const processingRefunds = usePaginatedQuery(
    api.payments.refunds.listRefundsNeedingAttention,
    { ...event, status: 'pending' },
    { initialNumItems: REFUNDS_NEEDING_ATTENTION_PAGE_SIZE },
  )
  const retryPayout = useAction(api.payments.payouts.retryPayout)
  const checkRefundStatus = useAction(api.payments.refunds.checkRefundStatus)
  return (
    <PaidEventPayoutCard
      completed={completed}
      payout={'tournamentId' in event ? tournamentPayout : conventionPayout}
      unresolvedRefunds={unresolvedRefunds}
      processingRefunds={processingRefunds}
      onRetry={() => retryPayout(event)}
      onCheckRefund={(refundId) => checkRefundStatus({ refundId })}
      copy={copy}
    />
  )
}

// Payout status for either paid-event kind: fees transfer to the
// organization's Stripe account when the event completes
// (payments/payouts.ts); blocked or failed payouts retry from here. Refunds
// whose outcome could not be confirmed, and refunds Stripe is still
// processing, block the payout and are listed above it — two lists, each
// paged on its own and kept up while it has pages left, so every such
// refund is reachable without settling the ones before it — each with a
// status check against Stripe's record. The
// check settles what Stripe knows about and never issues a refund itself.
// The wrappers supply the query results and the two verbs.
export function PaidEventPayoutCard({
  completed,
  payout,
  unresolvedRefunds,
  processingRefunds,
  onRetry,
  onCheckRefund,
  copy,
}: {
  completed: boolean
  // undefined while loading (or while the query is skipped pre-completion).
  payout: PayoutSummary | undefined
  // The parked refunds (outcome unknown) and the ones Stripe is still
  // processing, each paged on its own.
  unresolvedRefunds: RefundsNeedingAttention
  processingRefunds: RefundsNeedingAttention
  onRetry: () => Promise<unknown>
  onCheckRefund: (
    refundId: RefundNeedingAttention['refundId'],
  ) => Promise<RefundStatusCheck>
  copy: PaidEventPayoutCopy
}) {
  const [retrying, setRetrying] = useState(false)
  const [checkingRefund, setCheckingRefund] = useState<
    RefundNeedingAttention['refundId'] | null
  >(null)

  async function handleRetry() {
    setRetrying(true)
    try {
      await onRetry()
      toast.success('Payout retry started.')
    } catch (error) {
      toast.error(mutationErrorMessage(error, 'Could not retry the payout.'))
    } finally {
      setRetrying(false)
    }
  }

  async function handleCheckRefund(
    refundId: RefundNeedingAttention['refundId'],
  ) {
    setCheckingRefund(refundId)
    try {
      const outcome = describeRefundCheck(
        await onCheckRefund(refundId),
        refundId,
      )
      toast[outcome.kind](outcome.message)
    } catch (error) {
      toast.error(
        mutationErrorMessage(error, 'Could not check the refund status.'),
      )
    } finally {
      setCheckingRefund(null)
    }
  }

  // Pages still to load count: a list whose loaded rows all settled would
  // otherwise vanish with its load-more button and strand the rest.
  const hasRefunds =
    refundListIsLive(unresolvedRefunds) || refundListIsLive(processingRefunds)

  return (
    <section className="flex flex-col gap-4">
      <SectionHeader title={copy.title} description={copy.description} />
      {hasRefunds ? (
        <div className="flex flex-col gap-3">
          <RefundList
            list={unresolvedRefunds}
            loadMoreLabel="Load more unresolved refunds"
            loadingLabel="Loading more unresolved refunds…"
            checkingRefund={checkingRefund}
            onCheck={(refundId) => void handleCheckRefund(refundId)}
          />
          <RefundList
            list={processingRefunds}
            loadMoreLabel="Load more processing refunds"
            loadingLabel="Loading more processing refunds…"
            checkingRefund={checkingRefund}
            onCheck={(refundId) => void handleCheckRefund(refundId)}
          />
        </div>
      ) : null}
      <div className="flex flex-col gap-3">
        {!completed ? (
          <p className="text-sm text-muted-foreground">{copy.pendingMessage}</p>
        ) : payout === undefined ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Spinner data-icon="inline-start" />
            Loading payout status
          </p>
        ) : payout === null ? (
          <p className="text-sm text-muted-foreground">
            The payout has not started yet.
          </p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <Badge
                variant={
                  payout.status === 'completed'
                    ? 'default'
                    : payout.status === 'failed' || payout.status === 'blocked'
                      ? 'destructive'
                      : 'secondary'
                }
              >
                {payout.status === 'completed'
                  ? 'Paid out'
                  : payout.status === 'failed'
                    ? 'Failed'
                    : payout.status === 'blocked'
                      ? 'Blocked'
                      : 'In progress'}
              </Badge>
              {payout.status === 'completed' ? (
                <span className="text-sm font-medium">
                  {formatCents(payout.netCents)}
                </span>
              ) : null}
            </div>
            {payout.absorbedFeeCents > 0 ? (
              <p className="text-sm text-muted-foreground">
                {formatCents(payout.totalEntryCents)} in {copy.feesLabel} −{' '}
                {formatCents(
                  payout.absorbedFeeCents - payout.remainingDeductionCents,
                )}{' '}
                in applied refund fees = {formatCents(payout.netCents)}
              </p>
            ) : null}
            {payout.remainingDeductionCents > 0 ? (
              <p className="text-sm text-muted-foreground">
                {formatCents(payout.remainingDeductionCents)} in refund fees
                remain unapplied.
              </p>
            ) : null}
            {payout.error ? (
              <p className="text-sm text-destructive">{payout.error}</p>
            ) : null}
            {(payout.status === 'blocked' || payout.status === 'failed') && (
              <div>
                <Button
                  type="button"
                  variant="outline"
                  disabled={retrying}
                  onClick={() => void handleRetry()}
                >
                  {retrying ? <Spinner data-icon="inline-start" /> : null}
                  Retry payout
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  )
}
