import { v } from "convex/values";

import { onDemandDay } from "@paper-pairings/shared/event-start";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import {
  internalAction,
  internalMutation,
  type MutationCtx,
} from "../_generated/server";
import { logEntryPaymentAudit, type AuditActorArgs } from "../model/auditLog";
import {
  paidEventForOrder,
  registrationForOrder,
  releaseLapsedSeat,
} from "../model/paidEvents";
import { ownerOrdersQuery } from "../model/paidEventOwner";
import { patchOrder } from "../model/payments";
import { getStripeGateway } from "../stripe/client";
import { requireStripeSecretKey } from "../stripe/config";
import { queueRefund } from "./refunds";

// Card holds for on-demand events. Nobody knows at signup whether the event
// will fill, so Checkout only authorizes the card: the order is "authorized"
// and its seat confirmed. The event starting captures the money; anything that
// ends the entry first cancels the PaymentIntent, which costs nobody a fee.
//
// order.hold tracks what Stripe holds, apart from what the order means here:
// "requested" from creation, "held" once the card is authorized, "settled"
// once Stripe reports it captured or gone. An order can therefore be
// "canceled" and still "held" while its release is on the way, and nothing
// that assumes settled money (a payout, archiving, deletion) runs until then.

const SWEEP_BATCH = 32;
const FIRST_RETRY_MS = 60_000;
const MAX_RETRY_MS = 6 * 60 * 60 * 1000;

// What should become of a held card now, or null while its event still waits.
// An authorized order whose event no longer waits is owed: the event started,
// even if the start was since undone.
async function holdGoal(ctx: MutationCtx, order: Doc<"paymentOrders">) {
  if (order.status !== "authorized") return "release" as const;
  const ref = await paidEventForOrder(ctx, order);
  if (!ref || ref.event.lifecycle === "cancelled") return "release" as const;
  return ref.kind === "tournament" && onDemandDay(ref.event)
    ? null
    : ("capture" as const);
}

export async function scheduleSettlement(
  ctx: MutationCtx,
  orderId: Id<"paymentOrders">,
) {
  await ctx.scheduler.runAfter(0, internal.payments.holds.settleHold, {
    orderId,
    attempt: 0,
  });
}

// Drives one hold to its goal. Each pass schedules the next before the Stripe
// call goes out, so a lost response or a crashed action is retried, and stops
// once the hold is settled. Repeating is safe: Stripe captures or cancels a
// PaymentIntent once and then reports the state it is in.
export const settleHold = internalMutation({
  args: { orderId: v.id("paymentOrders"), attempt: v.number() },
  returns: v.null(),
  handler: async (ctx, { orderId, attempt }) => {
    const order = await ctx.db.get(orderId);
    if (order?.hold !== "held" || !order.stripePaymentIntentId) return null;
    const goal = await holdGoal(ctx, order);
    if (!goal) return null;
    await ctx.scheduler.runAfter(0, internal.payments.holds.settleAtStripe, {
      orderId,
      paymentIntentId: order.stripePaymentIntentId,
      goal,
    });
    await ctx.scheduler.runAfter(
      Math.min(FIRST_RETRY_MS * 2 ** attempt, MAX_RETRY_MS),
      internal.payments.holds.settleHold,
      { orderId, attempt: attempt + 1 },
    );
    return null;
  },
});

export const settleAtStripe = internalAction({
  args: {
    orderId: v.id("paymentOrders"),
    paymentIntentId: v.string(),
    goal: v.union(v.literal("capture"), v.literal("release")),
  },
  returns: v.null(),
  handler: async (ctx, { orderId, paymentIntentId, goal }) => {
    const gateway = getStripeGateway(requireStripeSecretKey());
    const { state, chargeId } =
      goal === "capture"
        ? await gateway.captureHold({ paymentIntentId })
        : await gateway.releaseHold({ paymentIntentId });
    if (state !== "held")
      await ctx.runMutation(internal.payments.holds.recordOutcome, {
        orderId,
        outcome: state,
        stripeChargeId: chargeId ?? undefined,
      });
    return null;
  },
});

// Releases a card held through a session its order no longer owns. No row
// tracks it, and the bank drops an abandoned hold within days, so a few
// attempts are enough.
const STRAY_ATTEMPTS = 5;
export const releaseStray = internalAction({
  args: { paymentIntentId: v.string(), attempt: v.number() },
  returns: v.null(),
  handler: async (ctx, { paymentIntentId, attempt }) => {
    try {
      await getStripeGateway(requireStripeSecretKey()).releaseHold({
        paymentIntentId,
      });
    } catch (error) {
      if (attempt + 1 >= STRAY_ATTEMPTS) throw error;
      await ctx.scheduler.runAfter(
        FIRST_RETRY_MS * 2 ** attempt,
        internal.payments.holds.releaseStray,
        { paymentIntentId, attempt: attempt + 1 },
      );
    }
    return null;
  },
});

export const recordOutcome = internalMutation({
  args: {
    orderId: v.id("paymentOrders"),
    outcome: v.union(v.literal("captured"), v.literal("released")),
    stripeChargeId: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, { orderId, outcome, stripeChargeId }) => {
    const order = await ctx.db.get(orderId);
    if (order?.hold !== "held") return null;
    if (outcome === "captured") await recordCapture(ctx, order, stripeChargeId);
    else await recordRelease(ctx, order);
    return null;
  },
});

async function recordCapture(
  ctx: MutationCtx,
  order: Doc<"paymentOrders">,
  stripeChargeId: string | undefined,
) {
  const now = Date.now();
  await patchOrder(ctx, order, {
    status: "paid",
    hold: "settled",
    stripeChargeId,
    paidAt: now,
    updatedAt: now,
  });
  const entry = await registrationForOrder(ctx, order);
  const ref = await paidEventForOrder(ctx, order);
  if (!entry || !ref) return;
  await logEntryPaymentAudit(ctx, {
    owner: order,
    registration: entry.registration,
    actorRole: "system",
    event: {
      type: "payment_completed",
      totalCents: order.amountBreakdown.totalCents,
    },
  });
  // A release lost to a capture already on its way: the money is real, so it
  // goes back as an ordinary refund.
  const cancelled = ref.event.lifecycle === "cancelled";
  const seated =
    entry.registration.entryStatus === "confirmed" &&
    entry.registration.seatOrderId === order._id;
  if (seated && !cancelled) return;
  await queueRefund(ctx, {
    order: (await ctx.db.get(order._id))!,
    registration: entry.registration,
    kind: "full",
    reason: cancelled ? "tournament_cancelled" : "seat_unavailable",
    absorbedFeeCents: 0,
  });
}

// Stripe no longer holds the card. That is expected for an order this app
// released. An authorized one lapsed or was cancelled in Stripe: before play
// the player loses the seat it paid for, and once play has begun they keep it
// and the order reads failed for the organizer to follow up.
async function recordRelease(ctx: MutationCtx, order: Doc<"paymentOrders">) {
  const now = Date.now();
  if (order.status !== "authorized") {
    await patchOrder(ctx, order, { hold: "settled", updatedAt: now });
    return;
  }
  const entry = await registrationForOrder(ctx, order);
  const ref = await paidEventForOrder(ctx, order);
  const lifecycle = ref?.event.lifecycle;
  const open = lifecycle === "registration";
  const cancelled = lifecycle === "cancelled";
  await patchOrder(ctx, order, {
    status: open ? "expired" : cancelled ? "canceled" : "failed",
    hold: "settled",
    updatedAt: now,
  });
  if (!entry || !ref) return;
  await logEntryPaymentAudit(ctx, {
    owner: order,
    registration: entry.registration,
    actorRole: "system",
    event:
      open || cancelled
        ? { type: "hold_released" }
        : { type: "payment_failed" },
  });
  if (open && ref.kind === "tournament" && entry.kind === "tournament")
    await releaseLapsedSeat(ctx, ref.event, entry.registration, order._id);
}

// Records a hold Stripe reports gone, if an order still counts on it.
export async function lapseHold(ctx: MutationCtx, paymentIntentId: string) {
  const order = await ctx.db
    .query("paymentOrders")
    .withIndex("by_stripePaymentIntentId", (q) =>
      q.eq("stripePaymentIntentId", paymentIntentId),
    )
    .unique();
  if (order?.hold === "held") await recordRelease(ctx, order);
}

export const recordLapse = internalMutation({
  args: { paymentIntentId: v.string() },
  returns: v.null(),
  handler: async (ctx, { paymentIntentId }) => {
    await lapseHold(ctx, paymentIntentId);
    return null;
  },
});

// Lets go of an authorized order's card because its entry is over.
export async function releaseHold(
  ctx: MutationCtx,
  order: Doc<"paymentOrders">,
  registration: Parameters<typeof logEntryPaymentAudit>[1]["registration"],
  by: AuditActorArgs = { actorRole: "system" },
) {
  await patchOrder(ctx, order, { status: "canceled", updatedAt: Date.now() });
  await logEntryPaymentAudit(ctx, {
    owner: order,
    registration,
    ...by,
    event: { type: "hold_released" },
  });
  await scheduleSettlement(ctx, order._id);
}

// Charges every card an event holds, once it starts.
export const captureSweep = internalMutation({
  args: {
    tournamentId: v.id("tournaments"),
    cursor: v.optional(v.union(v.string(), v.null())),
  },
  returns: v.null(),
  handler: async (ctx, { tournamentId, cursor }) => {
    const { page, isDone, continueCursor } = await ownerOrdersQuery(
      ctx,
      { kind: "tournament", tournamentId },
      "authorized",
    ).paginate({ numItems: SWEEP_BATCH, cursor: cursor ?? null });
    for (const order of page) await scheduleSettlement(ctx, order._id);
    if (!isDone)
      await ctx.scheduler.runAfter(0, internal.payments.holds.captureSweep, {
        tournamentId,
        cursor: continueCursor,
      });
    return null;
  },
});

// Releases every card a cancelled event still holds. Released orders leave
// the queried status, so each pass starts over.
export const releaseSweep = internalMutation({
  args: { tournamentId: v.id("tournaments") },
  returns: v.null(),
  handler: async (ctx, { tournamentId }) => {
    const orders = await ownerOrdersQuery(
      ctx,
      { kind: "tournament", tournamentId },
      "authorized",
    ).take(SWEEP_BATCH);
    for (const order of orders) {
      const entry = await registrationForOrder(ctx, order);
      if (entry) await releaseHold(ctx, order, entry.registration);
      else {
        await patchOrder(ctx, order, {
          status: "canceled",
          updatedAt: Date.now(),
        });
        await scheduleSettlement(ctx, order._id);
      }
    }
    if (orders.length === SWEEP_BATCH)
      await ctx.scheduler.runAfter(0, internal.payments.holds.releaseSweep, {
        tournamentId,
      });
    return null;
  },
});
