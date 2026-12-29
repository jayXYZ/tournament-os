import { v } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import { internalMutation, type MutationCtx } from "../_generated/server";
import { logEntryPaymentAudit } from "../model/auditLog";
import {
  confirmPaidEntry,
  isEntrySeatable,
  paidEventForOrder,
  registrationForOrder,
  withdrawPendingEntry,
} from "../model/paidEvents";
import { isOpenOrderStatus, patchOrder } from "../model/payments";
import { excludeOrderFromPayout } from "./payouts";
import { queueRefund } from "./refunds";

// Stripe webhook fulfillment (invoked from http.ts). Each handler performs
// its entire state change in one internalMutation and never calls Stripe;
// the http action does the one Stripe read (resolving the PaymentIntent's
// charge) before invoking it. Every handler is idempotent two ways: the
// processed-event table makes redeliveries exact no-ops, and status guards
// make out-of-order or superseded events harmless.

// True (and records the event) when this event id has not been processed
// yet; false when a redelivery should no-op.
async function recordFirstDelivery(
  ctx: MutationCtx,
  stripeEventId: string,
  type: string,
) {
  const existing = await ctx.db
    .query("stripeWebhookEvents")
    .withIndex("by_stripeEventId", (q) => q.eq("stripeEventId", stripeEventId))
    .unique();
  if (existing) {
    return false;
  }
  await ctx.db.insert("stripeWebhookEvents", {
    stripeEventId,
    type,
    processedAt: Date.now(),
  });
  return true;
}

// Resolves the order a session event targets, or null when the event does
// not match: an unknown/foreign order id, or a session this order no longer
// owns. A retry detaches the current session before attempting to expire
// it. Only that session can still settle during the gap. An approval
// between attempts with neither ID cannot accept a stale success.
async function orderForSessionEvent(
  ctx: MutationCtx,
  rawOrderId: string,
  sessionId: string,
) {
  const orderId = ctx.db.normalizeId("paymentOrders", rawOrderId);
  if (!orderId) {
    return null;
  }
  const order = await ctx.db.get("paymentOrders", orderId);
  if (!order) {
    return null;
  }
  const owned = order.stripeCheckoutSessionId ?? order.supersededSessionId;
  return owned === sessionId ? order : null;
}

// The invariant-violation backstop: a successful charge on a session the
// order no longer recognizes. The player was never seated for it and the
// order's own payment (if any) rode a different charge, so the stray charge
// is refunded directly — queueRefund's chargeId override keeps the order's
// status out of it.
async function refundStrayCharge(
  ctx: MutationCtx,
  args: { orderId: string; sessionId: string; stripeChargeId: string | null },
) {
  if (!args.stripeChargeId) {
    return;
  }
  const orderId = ctx.db.normalizeId("paymentOrders", args.orderId);
  const order = orderId ? await ctx.db.get("paymentOrders", orderId) : null;
  if (!order || order.stripeCheckoutSessionId === args.sessionId) {
    return;
  }
  // Both completion events for one session (completed + async success), or a
  // replayed delivery under a new event id, must not refund twice.
  const existing = (
    await ctx.db
      .query("paymentRefunds")
      .withIndex("by_orderId", (q) => q.eq("orderId", order._id))
      .take(64)
  ).find((refund) => refund.stripeChargeId === args.stripeChargeId);
  if (existing) {
    return;
  }
  const entry = await registrationForOrder(ctx, order);
  if (!entry) {
    return;
  }
  await queueRefund(ctx, {
    order,
    registration: entry.registration,
    kind: "full",
    reason: "seat_unavailable",
    absorbedFeeCents: 0,
    // Every session for an order is minted from its frozen breakdown, so the
    // stray charge's amount is the order total.
    amountCentsOverride: order.amountBreakdown.totalCents,
    stripeChargeId: args.stripeChargeId,
  });
}

export const handleCheckoutCompleted = internalMutation({
  args: {
    stripeEventId: v.string(),
    orderId: v.string(),
    sessionId: v.string(),
    stripePaymentIntentId: v.union(v.string(), v.null()),
    stripeChargeId: v.union(v.string(), v.null()),
  },
  handler: async (ctx, args) => {
    if (
      !(await recordFirstDelivery(
        ctx,
        args.stripeEventId,
        "checkout.session.completed",
      ))
    ) {
      return null;
    }
    const order = await orderForSessionEvent(ctx, args.orderId, args.sessionId);
    if (!order) {
      // Checkout's supersede proof should make a paid mismatched session
      // impossible — but a successful charge is never silently discarded on
      // that argument. If the money is real, refund it (without touching the
      // order: its own payment lives on a different session).
      await refundStrayCharge(ctx, args);
      return null;
    }
    // A payment can land on an order we already closed (the player cancelled
    // or the session "expired" while the async payment was in flight): the
    // money is real either way, so it is recorded as paid and immediately
    // refunded rather than seated.
    const lateSuccess =
      order.status === "canceled" ||
      order.status === "expired" ||
      order.status === "failed";
    if (!isOpenOrderStatus(order.status) && !lateSuccess) {
      return null;
    }

    const now = Date.now();
    await patchOrder(ctx, order, {
      status: "paid",
      stripeCheckoutSessionId: args.sessionId,
      supersededSessionId: undefined,
      stripePaymentIntentId: args.stripePaymentIntentId ?? undefined,
      stripeChargeId: args.stripeChargeId ?? undefined,
      paidAt: now,
      updatedAt: now,
    });
    const paidOrder = (await ctx.db.get("paymentOrders", order._id))!;

    const entry = await registrationForOrder(ctx, order);
    const owner = await paidEventForOrder(ctx, order);
    if (!entry || !owner) {
      return null;
    }

    await logEntryPaymentAudit(ctx, {
      owner: order,
      registration: entry.registration,
      actorRole: "system",
      event: {
        type: "payment_completed",
        totalCents: order.amountBreakdown.totalCents,
      },
    });

    // The seat decision, made at payment time: the pre-checkout capacity
    // check is not a hold, so two payers can race past it and the loser is
    // made whole here instead of overfilling the field (a badge's ticket
    // type selling out counts the same as the whole convention).
    if (
      !lateSuccess &&
      (order.offerExpiresAt === undefined ||
        (order.offerExpiresAt > now &&
          owner.kind === "tournament" &&
          order.offerGeneration === (owner.event.offerGeneration ?? 0))) &&
      (await isEntrySeatable(ctx, owner, entry))
    ) {
      const payer = await ctx.db.get("users", order.userId);
      await confirmPaidEntry(ctx, {
        owner,
        entry,
        payer,
        now,
        orderId: order._id,
      });
      return null;
    }

    // Only a live attempt's refusal settles the entry. On a late success the
    // order was already closed and whatever closed it settled the entry then;
    // a row pending NOW belongs to a newer checkout (a cancel-and-retry, a
    // re-approval) that this stale payment must not withdraw.
    if (!lateSuccess) {
      await withdrawPendingEntry(ctx, entry, now);
    }
    await queueRefund(ctx, {
      order: paidOrder,
      registration: entry.registration,
      kind: "full",
      reason: "seat_unavailable",
      absorbedFeeCents: 0,
    });
    return null;
  },
});

// Shared shape of the two "the session closed unpaid" events. A direct
// registration closes with its session; a post-approval order stays payable
// (the approval stands), dropping back to requires_payment with no session.
async function closeUnpaidSession(
  ctx: MutationCtx,
  args: {
    stripeEventId: string;
    eventType: string;
    orderId: string;
    sessionId: string;
    closedStatus: Extract<Doc<"paymentOrders">["status"], "expired" | "failed">;
    auditType: "payment_expired" | "payment_failed";
  },
) {
  if (!(await recordFirstDelivery(ctx, args.stripeEventId, args.eventType))) {
    return;
  }
  const order = await orderForSessionEvent(ctx, args.orderId, args.sessionId);
  if (!order) return;
  // Expiry of a detached session is expected during replacement. Only a
  // matching async failure settles a completed session parked by a retry.
  const attached =
    order.status === "awaiting_payment" &&
    order.stripeCheckoutSessionId === args.sessionId;
  const detachedFailure =
    args.closedStatus === "failed" &&
    order.status === "requires_payment" &&
    order.stripeCheckoutSessionId === undefined &&
    order.supersededSessionId === args.sessionId;
  if (!attached && !detachedFailure) return;

  const now = Date.now();
  const entry = await registrationForOrder(ctx, order);
  if (order.purpose === "post_approval" && !order.offerExpiresAt) {
    await patchOrder(ctx, order, {
      status: "requires_payment",
      stripeCheckoutSessionId: undefined,
      supersededSessionId: undefined,
      updatedAt: now,
    });
  } else {
    await patchOrder(ctx, order, {
      status: args.closedStatus,
      // Keep the failed session on the closed order for late-success refunds.
      stripeCheckoutSessionId: args.sessionId,
      supersededSessionId: undefined,
      updatedAt: now,
    });
    if (entry) {
      await withdrawPendingEntry(ctx, entry, now);
    }
  }

  if (entry) {
    await logEntryPaymentAudit(ctx, {
      owner: order,
      registration: entry.registration,
      actorRole: "system",
      event: { type: args.auditType },
    });
  }
}

// v1 dispute policy: record-and-exclude. The order leaves "paid" so the
// payout enumeration never transfers a disputed charge, and a transfer row
// the payout already wrote for it is excluded before it can be sent
// (excludeOrderFromPayout here, or the send action's per-row claim when a
// send may be dispatching it). The sender rechecks the order if an
// in-flight request is refused. Uncertain outcomes require reconciliation.
// Support handles evidence and reversal of confirmed transfers.
export const handleDisputeCreated = internalMutation({
  args: {
    stripeEventId: v.string(),
    stripeChargeId: v.string(),
  },
  handler: async (ctx, args) => {
    if (
      !(await recordFirstDelivery(
        ctx,
        args.stripeEventId,
        "charge.dispute.created",
      ))
    ) {
      return null;
    }
    const order = await ctx.db
      .query("paymentOrders")
      .withIndex("by_stripeChargeId", (q) =>
        q.eq("stripeChargeId", args.stripeChargeId),
      )
      .unique();
    if (!order || order.status === "disputed") {
      return null;
    }
    await patchOrder(ctx, order, {
      status: "disputed",
      updatedAt: Date.now(),
    });
    await excludeOrderFromPayout(
      ctx,
      (await ctx.db.get("paymentOrders", order._id))!,
    );
    const entry = await registrationForOrder(ctx, order);
    if (entry) {
      await logEntryPaymentAudit(ctx, {
        owner: order,
        registration: entry.registration,
        actorRole: "system",
        event: { type: "order_disputed" },
      });
    }
    return null;
  },
});

export const handleCheckoutExpired = internalMutation({
  args: {
    stripeEventId: v.string(),
    orderId: v.string(),
    sessionId: v.string(),
  },
  handler: async (ctx, args) => {
    await closeUnpaidSession(ctx, {
      stripeEventId: args.stripeEventId,
      eventType: "checkout.session.expired",
      orderId: args.orderId,
      sessionId: args.sessionId,
      closedStatus: "expired",
      auditType: "payment_expired",
    });
    return null;
  },
});

export const handleAsyncPaymentFailed = internalMutation({
  args: {
    stripeEventId: v.string(),
    orderId: v.string(),
    sessionId: v.string(),
  },
  handler: async (ctx, args) => {
    await closeUnpaidSession(ctx, {
      stripeEventId: args.stripeEventId,
      eventType: "checkout.session.async_payment_failed",
      orderId: args.orderId,
      sessionId: args.sessionId,
      closedStatus: "failed",
      auditType: "payment_failed",
    });
    return null;
  },
});
