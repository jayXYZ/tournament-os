import type Stripe from "stripe";

export type ChargeFeeRequest = {
  chargeId: string;
  paymentIntentId: string;
  transferGroup: string;
  totalCents: number;
};

export type ChargeFeeResult =
  | { result: "pending" | "mismatch" | "unavailable" }
  | { result: "verified"; balanceTransactionId: string; actualCents: number };

// Only accept the original, fully captured platform charge. A refund or
// dispute has its own balance activity and doesn't reduce the original fee.
export function readChargeFee(
  charge: Stripe.Charge,
  expected: ChargeFeeRequest,
  live: boolean,
): ChargeFeeResult {
  const intent = charge.payment_intent;
  if (
    charge.object !== "charge" ||
    charge.id !== expected.chargeId ||
    (typeof intent === "string"
      ? intent
      : intent?.object === "payment_intent"
        ? intent.id
        : null) !== expected.paymentIntentId ||
    charge.transfer_group !== expected.transferGroup ||
    charge.livemode !== live ||
    charge.application !== null ||
    charge.on_behalf_of !== null ||
    charge.transfer_data !== null ||
    charge.transfer != null ||
    charge.source_transfer !== null ||
    charge.application_fee !== null ||
    charge.application_fee_amount !== null ||
    charge.status !== "succeeded" ||
    charge.paid !== true ||
    charge.captured !== true ||
    charge.currency !== "usd" ||
    charge.amount !== expected.totalCents ||
    charge.amount_captured !== expected.totalCents
  )
    return { result: "mismatch" };

  const tx = charge.balance_transaction;
  // automatic_async can finish capture before Stripe creates this record.
  if (tx === null || typeof tx === "string") return { result: "pending" };
  const source = tx.source;
  if (
    tx.object !== "balance_transaction" ||
    typeof tx.id !== "string" ||
    !/^txn_[a-zA-Z0-9_]+$/.test(tx.id) ||
    (tx.type !== "charge" && tx.type !== "payment") ||
    (typeof source === "string"
      ? source
      : source?.object === "charge"
        ? source.id
        : null) !== charge.id ||
    tx.currency !== "usd" ||
    tx.exchange_rate !== null ||
    tx.amount !== expected.totalCents ||
    !Number.isSafeInteger(tx.fee) ||
    tx.fee < 0 ||
    tx.net !== tx.amount - tx.fee
  )
    return { result: "mismatch" };

  // The aggregate fee can include tax, pass-through or application fees.
  // Never call an unexplained zero (e.g. unreported pricing) a free charge.
  if (!Array.isArray(tx.fee_details) || !tx.fee_details.length) {
    return { result: "unavailable" };
  }
  let sum = 0;
  for (const detail of tx.fee_details) {
    if (detail.type !== "stripe_fee") return { result: "unavailable" };
    if (
      detail.application !== null ||
      detail.currency !== "usd" ||
      !Number.isSafeInteger(detail.amount) ||
      detail.amount < 0
    ) {
      return { result: "mismatch" };
    }
    sum += detail.amount;
  }
  if (sum !== tx.fee) return { result: "mismatch" };
  return {
    result: "verified",
    balanceTransactionId: tx.id,
    actualCents: tx.fee,
  };
}
