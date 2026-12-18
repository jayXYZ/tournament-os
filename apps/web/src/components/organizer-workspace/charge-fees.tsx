import { useState } from 'react'
import { useAction, usePaginatedQuery } from 'convex/react'
import { api } from '@paper-pairings/backend/convex/_generated/api'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import type { FunctionReturnType } from 'convex/server'
import { LoadMoreButton } from '@/components/shared/load-more-button'
import { Button } from '@/components/ui/button'
import { useBusyAction } from '@/hooks/use-busy-action'
import { formatCents } from '@/lib/money'

const fees = api.payments.fees
const messages = {
  pending:
    'Stripe hasn’t supplied the balance transaction yet. Check again later.',
  unavailable:
    'Fee unavailable. Try later or ask the platform operator to review the order.',
  mismatch:
    'Stripe records disagree. Ask the platform operator to investigate.',
  invalid: 'Unable to verify the order. Contact the platform operator.',
  stale: 'The order changed during the check. Review it and try again.',
  recorded: 'Fee recorded.',
} satisfies Record<FunctionReturnType<typeof fees.checkChargeFee>, string>

type Props = { organizationId: Id<'organizations'>; configured: boolean }

export function ChargeFees(props: Props) {
  const [open, setOpen] = useState(false)
  return (
    <section className="flex min-w-0 flex-col items-start gap-3 text-sm wrap-anywhere">
      <Button
        variant="outline"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {open ? 'Hide processing fees' : 'Review processing fees'}
      </Button>
      {open && <ChargeList {...props} />}
    </section>
  )
}

function ChargeList({ organizationId, configured }: Props) {
  const { results, status, loadMore } = usePaginatedQuery(
    fees.listChargeFees,
    { organizationId },
    { initialNumItems: 8 },
  )
  const check = useAction(fees.checkChargeFee)
  const { busy, run } = useBusyAction()
  const [notice, setNotice] = useState<{
    orderId: string
    result: keyof typeof messages
  } | null>(null)
  return (
    <>
      <p>
        Compare Stripe’s fee with the estimate on each original charge. The
        platform covers any difference. Checking a fee leaves refunds and
        payouts unchanged.
      </p>
      {!configured && <p>Stripe checks are unavailable on this deployment.</p>}
      {status === 'LoadingFirstPage' && <p>Loading charges…</p>}
      {!results.length && status === 'Exhausted' && (
        <p>No charges to review.</p>
      )}
      <ul className="w-full divide-y">
        {results.map(({ orderId, name, kind, estimatedCents, verified }) => (
          <li
            key={orderId}
            tabIndex={-1}
            className="flex flex-col items-start gap-1 py-3"
          >
            <p className="font-medium">
              {name} · {kind === 'tournament' ? 'Tournament entry' : 'Badge'}
            </p>
            <p className="text-xs text-muted-foreground">
              Order <code>{orderId}</code>
            </p>
            {estimatedCents === null ? (
              <p>{messages.invalid}</p>
            ) : (
              <p className="tabular-nums">
                Estimate {formatCents(estimatedCents)}
                {verified && (
                  <>
                    {' '}
                    · Actual {formatCents(verified.actualCents)} ·{' '}
                    {verified.varianceCents === 0
                      ? 'Matches estimate'
                      : formatCents(Math.abs(verified.varianceCents)) +
                        (verified.varianceCents > 0
                          ? ' above estimate'
                          : ' below estimate')}
                  </>
                )}
              </p>
            )}
            {verified ? (
              <p className="text-xs text-muted-foreground">
                Checked {new Date(verified.checkedAt).toLocaleString()}
              </p>
            ) : (
              configured &&
              estimatedCents !== null && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  aria-label={`Check fee for ${name}, order ${orderId}`}
                  onClick={(event) => {
                    // The button disappears once the fee is verified.
                    event.currentTarget
                      .closest('li')
                      ?.focus({ preventScroll: true })
                    void run(async () => {
                      setNotice(null)
                      const result = await check({ organizationId, orderId })
                      setNotice({ orderId, result })
                    }, 'Could not check this fee.')
                  }}
                >
                  Check fee
                </Button>
              )
            )}
            <p role="status" className="empty:sr-only">
              {notice?.orderId === orderId &&
                (notice.result === 'mismatch' ||
                  (estimatedCents !== null &&
                    (verified
                      ? notice.result === 'recorded'
                      : notice.result !== 'recorded'))) &&
                messages[notice.result]}
            </p>
          </li>
        ))}
      </ul>
      <LoadMoreButton
        status={status}
        onLoadMore={() => loadMore(8)}
        label="Load more charges"
      />
    </>
  )
}
