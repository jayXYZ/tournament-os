import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { v } from "convex/values";

import {
  computeOrderBreakdown,
  validateEntryFeeCents,
} from "@paper-pairings/shared/payment-fees";

import { query, type QueryCtx } from "../_generated/server";
import { currentUserOrNull } from "../model/access";
import { badgeForUser } from "../model/conventions";
import {
  exceptionSection,
  paymentException,
  paymentExceptionsPage,
} from "../model/paymentExceptions";
import type { AnyEntryRegistration, PaidEventRef } from "../model/payments";
import {
  cancellationOutcome,
  hasPriorPlayerCancelFullRefund,
  latestOrderForRegistration,
  seatOrder,
  paidEntryCancelOutcome,
} from "../model/payments";
import { registrationForUser } from "../model/registrations";
import { feeConfigFromEnv } from "../stripe/config";
import { project } from "../model/views";
import {
  orderAmountBreakdownValidator,
  paymentOrderPurposeValidator,
  paymentOrderStatusValidator,
} from "../validators";

const priceBreakdown = orderAmountBreakdownValidator.pick(
  "entryFeeCents",
  "platformFeeCents",
  "processingFeeCents",
  "totalCents",
  "currency",
);
const entryOrder = v.union(
  v.null(),
  v.object({
    status: paymentOrderStatusValidator,
    purpose: paymentOrderPurposeValidator,
    amountBreakdown: priceBreakdown,
    orderId: v.id("paymentOrders"),
    offerExpiresAt: v.optional(v.number()),
    cancelOutcome: v.union(cancellationOutcome, v.null()),
  }),
);
const refundFlag = v.object({ repeatDropFeesKept: v.boolean() });

// What a player would pay for a given entry fee, from the same shared math
// and env config the order writer uses, so no client ever re-implements the
// breakdown. Pure arithmetic over public fee policy — no auth required.
// Callers gate the subscription on validateEntryFeeCents themselves (see the
// web app's useFeePreview), so a rejected fee here is a contract breach, not
// a refusal to show: it stays a plain Error.
export const getFeePreview = query({
  args: { entryFeeCents: v.number() },
  returns: priceBreakdown,
  handler: async (_ctx, args) => {
    const message = validateEntryFeeCents(args.entryFeeCents);
    if (message) {
      throw new Error(message);
    }
    return computeOrderBreakdown(args.entryFeeCents, feeConfigFromEnv());
  },
});

// The seat purchase or latest checkout attempt for the payment panels, with the
// server-computed consequence of cancelling right now (the same rules
// settleOrdersOnEntryExit applies — paidEntryCancelOutcome), so the cancel
// button's warning can never drift from what confirming it does. Shared by
// both entry kinds so tournament and badge behavior cannot diverge. `now` is
// the client's clock (see the web app's useClientClock): the refund-window
// verdict must expire at the deadline, and a query is not rerun merely
// because time advances.
async function entryOrderView(
  ctx: QueryCtx,
  owner: PaidEventRef,
  registration: AnyEntryRegistration,
  now: number,
) {
  const order =
    registration.entryStatus === "confirmed"
      ? await seatOrder(ctx, registration)
      : await latestOrderForRegistration(ctx, registration._id);
  if (!order) {
    return null;
  }
  return {
    orderId: order._id,
    offerExpiresAt: order.offerExpiresAt,
    status: order.status,
    purpose: order.purpose,
    amountBreakdown: project(priceBreakdown, order.amountBreakdown),
    // The latest checkout may belong to an earlier admission. Only the
    // current seat purchase can be part of a cancellation confirmation.
    cancelOutcome:
      registration.seatOrderId === order._id
        ? await paidEntryCancelOutcome(
            ctx,
            owner,
            order,
            registration.participantId,
            now,
          )
        : null,
  };
}

// The caller's latest entry order for a tournament — what the registration
// panel and the payment return page render. Reactive: the webhook's write
// flips this the moment fulfillment lands.
export const getMyEntryOrder = query({
  args: { tournamentId: v.id("tournaments"), now: v.number() },
  returns: entryOrder,
  handler: async (ctx, args) => {
    const user = await currentUserOrNull(ctx);
    if (!user) {
      return null;
    }
    const registration = await registrationForUser(
      ctx,
      args.tournamentId,
      user._id,
    );
    const tournament = registration
      ? await ctx.db.get(args.tournamentId)
      : null;
    if (!registration || !tournament) {
      return null;
    }
    return await entryOrderView(
      ctx,
      { kind: "tournament", event: tournament },
      registration,
      args.now,
    );
  },
});

// The badge twin of getMyEntryOrder: the caller's latest badge order for a
// convention — what the badge panel and the payment return page render.
export const getMyBadgeOrder = query({
  args: { conventionId: v.id("conventions"), now: v.number() },
  returns: entryOrder,
  handler: async (ctx, args) => {
    const user = await currentUserOrNull(ctx);
    if (!user) {
      return null;
    }
    const badge = await badgeForUser(ctx, args.conventionId, user._id);
    const convention = badge ? await ctx.db.get(args.conventionId) : null;
    if (!badge || !convention) {
      return null;
    }
    return await entryOrderView(
      ctx,
      { kind: "convention", event: convention },
      badge,
      args.now,
    );
  },
});

// Whether the caller already took an automatic full refund for cancelling
// out of this tournament — the repeat-drop warning shown before they pay
// again ("drop again and only the entry cost is refunded").
export const getMyRefundFlag = query({
  args: { tournamentId: v.id("tournaments") },
  returns: refundFlag,
  handler: async (ctx, args) => {
    const user = await currentUserOrNull(ctx);
    if (!user) {
      return { repeatDropFeesKept: false };
    }
    const registration = await registrationForUser(
      ctx,
      args.tournamentId,
      user._id,
    );
    const tournament = registration
      ? await ctx.db.get(args.tournamentId)
      : null;
    if (!registration || !tournament) {
      return { repeatDropFeesKept: false };
    }
    return {
      repeatDropFeesKept: await hasPriorPlayerCancelFullRefund(
        ctx,
        { kind: "tournament", event: tournament },
        registration.participantId,
      ),
    };
  },
});

// The badge twin of getMyRefundFlag: the repeat-drop warning before a
// caller pays for a badge again.
export const getMyBadgeRefundFlag = query({
  args: { conventionId: v.id("conventions") },
  returns: refundFlag,
  handler: async (ctx, args) => {
    const user = await currentUserOrNull(ctx);
    if (!user) {
      return { repeatDropFeesKept: false };
    }
    const badge = await badgeForUser(ctx, args.conventionId, user._id);
    const convention = badge ? await ctx.db.get(args.conventionId) : null;
    if (!badge || !convention) {
      return { repeatDropFeesKept: false };
    }
    return {
      repeatDropFeesKept: await hasPriorPlayerCancelFullRefund(
        ctx,
        { kind: "convention", event: convention },
        badge.participantId,
      ),
    };
  },
});

export const listPaymentExceptions = query({
  args: {
    organizationId: v.id("organizations"),
    section: exceptionSection,
    paginationOpts: paginationOptsValidator,
  },
  returns: paginationResultValidator(paymentException),
  handler: paymentExceptionsPage,
});
