import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useAction, useMutation, usePaginatedQuery } from 'convex/react'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import { describeRefundCheck } from './paid-event/payout-card'
import type { FunctionArgs, FunctionReturnType } from 'convex/server'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import { LoadMoreButton } from '@/components/shared/load-more-button'
import { SectionHeader } from '@/components/shared/section-header'
import { Button } from '@/components/ui/button'
import { useBusyAction } from '@/hooks/use-busy-action'
import { formatCents } from '@/lib/money'

const list = api.payments.queries.listPaymentExceptions
type Section = FunctionArgs<typeof list>['section']
type Item = FunctionReturnType<typeof list>['page'][number]
const pageSize = 8
const labels = {
  disputed: 'Disputed charges',
  blockedPayout: 'Blocked payouts',
  failedPayout: 'Failed payouts',
  parkedTransfer: 'Transfers awaiting reconciliation',
  failedTransfer: 'Failed transfers',
  queuedUnknown: 'Uncertain requeued transfers',
  sendingUnknown: 'Uncertain transfers in progress',
  parkedRefund: 'Refunds awaiting confirmation',
  processingRefund: 'Processing refunds',
  failedRefund: 'Failed refunds still owed',
} satisfies Record<Section, string>

function useExceptionPage(
  organizationId: Id<'organizations'>,
  section: Section,
) {
  const result = usePaginatedQuery(
    list,
    { organizationId, section },
    { initialNumItems: pageSize },
  )
  return { section, ...result }
}

function guidance(
  details: Item['details'],
  section: Section,
  configured: boolean,
) {
  if (
    !configured &&
    details.kind !== 'dispute' &&
    !(details.kind === 'refund' && !details.canCheck)
  ) {
    return 'Stripe is unavailable here. Contact the platform operator with the reference before taking action. Do not send a replacement.'
  }
  switch (details.kind) {
    case 'payout':
      return details.waitingForRefunds
        ? 'Wait for refunds to settle before retrying this payout.'
        : 'Check Stripe account status and ask the platform operator to reconcile any uncertain transfers first. Retrying the entire payout may send eligible transfers.'
    case 'transfer': {
      const next =
        details.payoutStatus === 'blocked' || details.payoutStatus === 'failed'
          ? 'Use Retry payout for this event after review.'
          : 'Wait for the payout to finish before taking action.'
      return details.outcomeUnknown
        ? 'Stripe may have sent this transfer. Ask the platform operator to reconcile it against the order. Never send a replacement. ' +
            next
        : 'Review the failure in event settings. ' + next
    }
    case 'dispute':
      return (
        (details.transferStatus === 'sent'
          ? 'The transfer went through. Ask the platform operator to review recovery of the funds.'
          : 'Contact the platform operator to review the dispute and any transfer attempts.') +
        ' A refund or payout retry cannot close a dispute.'
      )
    case 'refund':
      if (section === 'processingRefund')
        return 'Wait for Stripe to report the outcome or check the existing refund. Contact the platform operator if it stays unresolved.'
      return details.canCheck
        ? 'Check the existing refund with Stripe. If the result is unclear, contact the platform operator with the reference. Do not issue a replacement.'
        : 'No money returned on this attempt. Ask the platform operator to verify the outstanding balance and any later refunds.'
  }
}

function reference(details: Item['details']) {
  switch (details.kind) {
    case 'payout':
      return details.payoutId
    case 'transfer':
      return details.transferId
    case 'dispute':
      return details.orderId
    case 'refund':
      return details.refundId
  }
}

export function PaymentExceptions({
  organizationId,
  configured,
}: {
  organizationId: Id<'organizations'>
  configured: boolean
}) {
  const pages = [
    useExceptionPage(organizationId, 'disputed'),
    useExceptionPage(organizationId, 'parkedTransfer'),
    useExceptionPage(organizationId, 'failedTransfer'),
    useExceptionPage(organizationId, 'queuedUnknown'),
    useExceptionPage(organizationId, 'sendingUnknown'),
    useExceptionPage(organizationId, 'parkedRefund'),
    useExceptionPage(organizationId, 'processingRefund'),
    useExceptionPage(organizationId, 'failedRefund'),
    useExceptionPage(organizationId, 'blockedPayout'),
    useExceptionPage(organizationId, 'failedPayout'),
  ]
  const check = useAction(api.payments.refunds.checkRefundStatus)
  const retry = useMutation(api.payments.payouts.retryPayout)
  const { busy, run } = useBusyAction()
  const [notice, setNotice] = useState('')
  const loading = pages.some((page) => page.status === 'LoadingFirstPage')
  const visible = pages.filter(
    (page) =>
      page.results.length ||
      page.status === 'CanLoadMore' ||
      page.status === 'LoadingMore',
  )

  function recovery({ event, details, name }: Item) {
    if (!configured) return null
    if (details.kind === 'refund' && details.canCheck) {
      const { refundId } = details
      return (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              setNotice('')
              const result = await check({ refundId })
              setNotice(
                name + ' · ' + describeRefundCheck(result, refundId).message,
              )
            }, 'Could not check the refund status.')
          }
        >
          Check refund status
        </Button>
      )
    }
    if (details.kind === 'payout' && !details.waitingForRefunds) {
      return (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              setNotice('')
              await retry(event)
              setNotice(name + ' · Payout retry started.')
            }, 'Could not retry the payout.')
          }
        >
          Retry payout
        </Button>
      )
    }
    return null
  }

  return (
    <section className="flex min-w-0 flex-col gap-4 text-sm wrap-anywhere">
      <SectionHeader
        title="Payment exceptions"
        description="Review unresolved payments across tournaments and conventions. Give the references below to the platform operator when requesting help."
      />
      {notice && (
        <div className="sticky top-2 z-10 flex items-start justify-between gap-2 rounded-md border bg-background p-3 shadow-sm">
          <p role="status">{notice}</p>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setNotice('')}
          >
            Dismiss
          </Button>
        </div>
      )}
      {loading ? (
        <p>Loading payment exceptions…</p>
      ) : (
        visible.length === 0 && <p>No payment exceptions.</p>
      )}
      {visible.map(({ section, results, status, loadMore }) => (
        <div key={section} className="flex flex-col gap-2">
          <h3 className="border-b pb-2 font-medium">{labels[section]}</h3>
          {results.length === 0 && (
            <p className="text-muted-foreground">
              No open cases on this page. Load more to check the remaining
              records.
            </p>
          )}
          <ul className="divide-y">
            {results.map((item) => {
              const { details, event, name, publicCode, updatedAt } = item
              return (
                <li
                  key={reference(details)}
                  className="flex flex-col items-start gap-2 py-2"
                >
                  <div className="flex w-full flex-wrap justify-between gap-1 font-medium">
                    {'tournamentId' in event ? (
                      <Link
                        className="underline"
                        to="/admin/tournaments/$tournamentId/settings"
                        params={{ tournamentId: publicCode }}
                      >
                        {name} · Tournament
                      </Link>
                    ) : (
                      <Link
                        className="underline"
                        to="/admin/conventions/$conventionId/settings"
                        params={{ conventionId: publicCode }}
                      >
                        {name} · Convention
                      </Link>
                    )}
                    {'amountCents' in details && (
                      <span>
                        {details.kind === 'dispute' && 'Order total '}
                        {formatCents(details.amountCents)}
                      </span>
                    )}
                  </div>
                  <p>{guidance(details, section, configured)}</p>
                  <div className="text-xs/relaxed text-muted-foreground">
                    <p>Updated {new Date(updatedAt).toLocaleString()}</p>
                    <p>
                      Reference <code>{reference(details)}</code>
                    </p>
                    {(details.kind === 'transfer' ||
                      details.kind === 'refund') && (
                      <p>
                        Order <code>{details.orderId}</code>
                      </p>
                    )}
                  </div>
                  {recovery(item)}
                </li>
              )
            })}
          </ul>
          <LoadMoreButton
            status={status}
            className="[&>button]:h-auto [&>button]:max-w-full [&>button]:py-1 [&>button]:whitespace-normal"
            onLoadMore={() => loadMore(pageSize)}
            label={'Load more ' + labels[section].toLowerCase()}
          />
        </div>
      ))}
    </section>
  )
}
