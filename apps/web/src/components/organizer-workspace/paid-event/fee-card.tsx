import { useState } from 'react'
import { useQuery } from 'convex/react'
import { toast } from 'sonner'

import { api } from '@paper-pairings/backend/convex/_generated/api'
import {
  FeePreviewPanel,
  StripeOnboardingNotice,
  useFeePreview,
} from './fee-preview'
import { parseDollarsToCents, toDollarsValue } from './money'
import type { FormEvent } from 'react'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'
import { SectionHeader } from '@/components/shared/section-header'
import { venueInput, venueTimestamp } from '@/lib/venue-time'
import { toDatetimeLocalValue } from '@/components/tournaments'
import { Button } from '@/components/ui/button'
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import { useBusyAction } from '@/hooks/use-busy-action'

// The strings that differ between an entry fee and a badge fee.
export type PaidEventFeeCopy = {
  title: string
  lockedDescription: string
  description: string
  feeLabel: string
  feeEmptyHint: string
  refundDeadlineDescription: string
  // 'Players' | 'Attendees', for the fee preview.
  payersLabel: string
  // 'entry' | 'badge', for the preview's paid-out line.
  paidOutLabel: string
  // 'an entry fee' | 'a badge fee', for the Stripe onboarding warning.
  feePhrase: string
  invalidFeeMessage: string
  saveLabel: string
  savedMessage: string
  saveFailedMessage: string
}

// Fee + refund-deadline settings for either paid-event kind (tournament
// entry fee or convention badge fee). The rules are identical — presence of
// a fee makes the event paid, introducing a charge requires a payouts-ready
// organization, and the fee freezes once any order exists — so the wrappers
// only supply the mutation and the copy.
export function PaidEventFeeCard({
  paidEvent,
  locked,
  idPrefix,
  copy,
  noRefundDeadline,
  onSave,
}: {
  paidEvent: {
    entryFeeCents?: number
    refundDeadline?: number
    timeZone?: string
    organizationId: Id<'organizations'>
  }
  locked: boolean
  idPrefix: string
  copy: PaidEventFeeCopy
  // Why this event cannot set a refund deadline, shown in place of its help.
  noRefundDeadline?: string
  onSave: (args: {
    entryFeeCents: number
    refundDeadline: number | null
  }) => Promise<void>
}) {
  const paymentSettings = useQuery(
    api.payments.connect.getOrganizationPaymentSettings,
    { organizationId: paidEvent.organizationId },
  )

  const [fee, setFee] = useState(toDollarsValue(paidEvent.entryFeeCents))
  const savedDeadline =
    paidEvent.refundDeadline === undefined
      ? ''
      : paidEvent.timeZone
        ? venueInput(paidEvent.refundDeadline, paidEvent.timeZone)
        : toDatetimeLocalValue(paidEvent.refundDeadline)
  const [refundDeadline, setRefundDeadline] = useState(savedDeadline)
  const { busy, run } = useBusyAction()

  const payoutsReady = paymentSettings?.connection?.payoutsReady ?? false
  // A stored fee stays visible/clearable even if the connection later
  // regresses; only introducing a charge requires payouts-ready.
  const feeEditable =
    !locked && (payoutsReady || paidEvent.entryFeeCents !== undefined)
  const disabled = locked || busy

  const draftCents = parseDollarsToCents(fee)
  const preview = useFeePreview(draftCents)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    await run(async () => {
      if (Number.isNaN(draftCents)) {
        throw new Error(copy.invalidFeeMessage)
      }
      const deadline =
        refundDeadline === '' || draftCents === 0 || noRefundDeadline
          ? null
          : refundDeadline === savedDeadline &&
              paidEvent.refundDeadline !== undefined
            ? paidEvent.refundDeadline
            : paidEvent.timeZone
              ? venueTimestamp(refundDeadline, paidEvent.timeZone)
              : new Date(refundDeadline).getTime()
      if (deadline !== null && !Number.isFinite(deadline)) {
        throw new Error('Enter a valid refund deadline.')
      }
      await onSave({
        entryFeeCents: draftCents,
        refundDeadline: deadline,
      })
      toast.success(copy.savedMessage)
    }, copy.saveFailedMessage)
  }

  return (
    <section className="flex flex-col gap-4">
      <SectionHeader
        title={copy.title}
        description={locked ? copy.lockedDescription : copy.description}
      />
      <div>
        <form onSubmit={handleSubmit}>
          <FieldGroup>
            <div className="grid gap-4 md:grid-cols-2">
              <Field>
                <FieldLabel htmlFor={`${idPrefix}-fee`}>
                  {copy.feeLabel}
                </FieldLabel>
                <Input
                  id={`${idPrefix}-fee`}
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="0.01"
                  placeholder="0.00"
                  value={fee}
                  onChange={(event) => setFee(event.target.value)}
                  disabled={disabled || !feeEditable}
                />
                <FieldDescription>{copy.feeEmptyHint}</FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor={`${idPrefix}-refund-deadline`}>
                  Full-refund deadline
                  {paidEvent.timeZone && ` (${paidEvent.timeZone})`}
                </FieldLabel>
                <Input
                  id={`${idPrefix}-refund-deadline`}
                  type="datetime-local"
                  value={refundDeadline}
                  onChange={(event) => setRefundDeadline(event.target.value)}
                  disabled={
                    disabled ||
                    !feeEditable ||
                    draftCents === 0 ||
                    noRefundDeadline !== undefined
                  }
                />
                <FieldDescription>
                  {noRefundDeadline ?? copy.refundDeadlineDescription}
                </FieldDescription>
              </Field>
            </div>

            {paymentSettings !== undefined && !payoutsReady && !locked ? (
              <StripeOnboardingNotice
                organizationId={paidEvent.organizationId}
                canManage={paymentSettings.canManage}
                hasConnection={Boolean(paymentSettings.connection)}
                chargingPhrase={copy.feePhrase}
              />
            ) : null}

            <FeePreviewPanel
              preview={preview}
              payersLabel={copy.payersLabel}
              paidOutLabel={copy.paidOutLabel}
            />

            <div className="flex justify-end">
              <Button type="submit" disabled={disabled || !feeEditable}>
                {busy ? <Spinner data-icon="inline-start" /> : null}
                {copy.saveLabel}
              </Button>
            </div>
          </FieldGroup>
        </form>
      </div>
    </section>
  )
}
