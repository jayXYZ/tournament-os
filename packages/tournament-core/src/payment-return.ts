import type { Doc } from "@paper-pairings/backend/convex/_generated/dataModel";

// Only server facts enter this dispatch. Neither closing the browser nor
// reaching a success or cancel URL tells us what happened to the charge.
export function paymentReturnState(
  order: Pick<Doc<"paymentOrders">, "status"> | null | undefined,
  confirmed: boolean | undefined,
) {
  if (order === undefined || confirmed === undefined) return "loading";
  if (!order) return "missing";
  switch (order.status) {
    case "paid":
      return confirmed ? "confirmed" : "unconfirmed";
    // A held card always has its seat: whatever takes the seat away also
    // closes the order in the same write.
    case "authorized":
      return confirmed ? "held" : "loading";
    case "awaiting_payment":
      return "awaiting";
    case "requires_payment":
      return "required";
    case "canceled":
    case "expired":
      return "incomplete";
    // A confirmed entry reads the order that bought its seat, and a card that
    // can't be charged when an on-demand event starts keeps its seat
    // (backend payments/holds.ts).
    case "failed":
      return confirmed ? "unpaid" : "incomplete";
    case "refunded":
    case "partially_refunded":
    case "disputed":
      return order.status;
  }
}

// A failed seat assignment and a cancellation after the refund deadline
// can both read as paid without a confirmed seat.
export const unconfirmedEntryPayment =
  "Payment received, but you don’t have a confirmed seat. Check your registration or contact the organizer about this payment.";

export const unpaidEntry =
  "You’re registered, but this payment didn’t go through. Contact the organizer about paying your entry.";

export const paymentAttemptPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function paymentAppLink(
  code: string,
  attempt: string,
  cancelled: boolean,
) {
  if (
    !/^[0-9A-HJKMNP-TV-Z]{6}$/.test(code) ||
    !paymentAttemptPattern.test(attempt)
  )
    return null;
  return `paperpairings://tournaments/${code}/payment?attempt=${attempt}${cancelled ? "&cancelled=true" : ""}`;
}
