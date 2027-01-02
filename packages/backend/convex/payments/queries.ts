import { onDemandHours } from "@paper-pairings/shared/event-start";
import { currentEntry } from "../model/lineEntries";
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
import { badgeForUser, eventConventionDetails } from "../model/conventions";
import {
  exceptionSection,
  paymentException,
  paymentExceptionsPage,
} from "../model/paymentExceptions";
import type { AnyEntryRegistration, PaidEventRef } from "../model/payments";
import {
  cancellationOutcomes,
  hasPriorPlayerCancelFullRefund,
  playerEntryOrder,
  isOpenOrderStatus,
  paymentRetryBlock,
  retryBlock,
  paidEntryCancelOutcomes,
} from "../model/payments";
import {
  tournamentByPublicCode,
  tournamentViewAccess,
} from "../model/tournaments";
import { registrationForUser } from "../model/registrations";
import { feeConfigFromEnv } from "../stripe/config";
import { project } from "../model/views";
import {
  onDemandHoursValidator,
  orderAmountBreakdownValidator,
  paymentOrderPurposeValidator,
  paymentOrderStatusValidator,
  scheduleWarningValidator,
} from "../validators";
import { waitlistState } from "../model/waitlistState";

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
    offerRetired: v.optional(v.literal(true)),
    cancelOutcomes: v.union(cancellationOutcomes, v.null()),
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
// server-computed consequence of cancelling on each side of the refund cutoff
// (the same rules settleOrdersOnEntryExit applies — paidEntryCancelOutcome),
// so the cancel button's warning can never drift from what confirming it
// does. Shared by both entry kinds so tournament and badge behavior cannot
// diverge.
async function entryOrderView(
  ctx: QueryCtx,
  owner: PaidEventRef,
  registration: AnyEntryRegistration,
) {
  const order = await playerEntryOrder(ctx, registration);
  if (!order) {
    return null;
  }
  return {
    orderId: order._id,
    offerExpiresAt: order.offerExpiresAt,
    ...(owner.kind === "tournament" &&
    owner.event.automaticWaitlist &&
    isOpenOrderStatus(order.status) &&
    order.offerGeneration !==
      (await waitlistState(ctx, owner.event)).offerGeneration
      ? { offerRetired: true as const }
      : {}),
    status: order.status,
    purpose: order.purpose,
    amountBreakdown: project(priceBreakdown, order.amountBreakdown),
    // The latest checkout may belong to an earlier admission. Only the
    // current seat purchase can be part of a cancellation confirmation.
    cancelOutcomes:
      registration.seatOrderId === order._id
        ? await paidEntryCancelOutcomes(
            ctx,
            owner,
            order,
            registration.participantId,
          )
        : null,
  };
}

// The caller's latest entry order for a tournament — what the registration
// panel and the payment return page render. Reactive: the webhook's write
// flips this the moment fulfillment lands.
export const getMyEntryOrder = query({
  args: { tournamentId: v.id("tournaments") },
  returns: entryOrder,
  handler: async (ctx, args) => {
    const user = await currentUserOrNull(ctx);
    if (!user) {
      return null;
    }
    const tournament = await ctx.db.get("tournaments", args.tournamentId);
    if (!tournament) return null;
    const { event, entry } = await currentEntry(ctx, tournament, user._id);
    return (
      entry && (await entryOrderView(ctx, { kind: "tournament", event }, entry))
    );
  },
});

// One snapshot for the native return screen. Include the expected viewer in
// the subscription key so a cached result cannot cross account changes.
// The supplied subject never selects a user or grants access.
export const getMyEntryPayment = query({
  args: {
    publicCode: v.string(),
    expectedSubject: v.string(),
    // Force a fresh subscription after a reconnect or browser return.
    observation: v.optional(v.string()),
  },
  returns: v.union(
    v.null(),
    v.object({
      tournamentId: v.id("tournaments"),
      name: v.string(),
      confirmed: v.boolean(),
      // The session an on-demand event has since given the player a seat in.
      session: v.union(
        v.null(),
        v.object({ publicCode: v.string(), name: v.string() }),
      ),
      admissionRevision: v.optional(v.string()),
      retryBlocked: retryBlock,
      // An on-demand event takes payment only within these hours. The client
      // holds the clock.
      onDemandHours: v.optional(onDemandHoursValidator),
      // Paid to join an on-demand event, whether or not its line has closed.
      line: v.boolean(),
      scheduleWarning: scheduleWarningValidator,
      repeatDropFeesKept: v.optional(v.boolean()),
      order: v.union(
        v.null(),
        v.object({
          orderId: v.id("paymentOrders"),
          status: paymentOrderStatusValidator,
          totalCents: v.number(),
          offerExpiresAt: v.optional(v.number()),
        }),
      ),
    }),
  ),
  handler: async (ctx, { publicCode, expectedSubject }) => {
    if ((await ctx.auth.getUserIdentity())?.subject !== expectedSubject)
      return null;
    const tournament = await tournamentByPublicCode(ctx, publicCode);
    if (!tournament) return null;
    const access = await tournamentViewAccess(ctx, tournament, undefined);
    if (!access.allowed || tournament.format === "registration only")
      return null;
    const user = access.viewer ?? (await currentUserOrNull(ctx));
    const current = user && (await currentEntry(ctx, tournament, user._id));
    const registration = current?.entry ?? null;
    const session =
      current && current.event._id !== tournament._id ? current.event : null;
    const confirmed = registration?.entryStatus === "confirmed";
    const order = registration && (await playerEntryOrder(ctx, registration));
    const payable = order && isOpenOrderStatus(order.status);
    const details =
      payable && tournament.conventionId
        ? await eventConventionDetails(ctx, tournament, user, "viewer")
        : null;
    return {
      tournamentId: tournament._id,
      name: tournament.name,
      confirmed,
      session: session && {
        publicCode: session.publicCode,
        name: session.name,
      },
      retryBlocked:
        payable && registration
          ? await paymentRetryBlock(
              ctx,
              tournament,
              registration,
              order,
              details,
            )
          : undefined,
      onDemandHours: onDemandHours(tournament) ?? undefined,
      line: tournament.onDemand !== undefined,
      admissionRevision: registration?.admissionRevision,
      scheduleWarning: details?.convention?.scheduleWarning,
      // A card hold costs nothing to leave, however often.
      repeatDropFeesKept:
        payable && registration && !onDemandHours(tournament)
          ? await hasPriorPlayerCancelFullRefund(
              ctx,
              { kind: "tournament", event: tournament },
              registration.participantId,
            )
          : undefined,
      order: order
        ? {
            orderId: order._id,
            status: order.status,
            totalCents: order.amountBreakdown.totalCents,
            offerExpiresAt: order.offerExpiresAt,
          }
        : null,
    };
  },
});

// The badge twin of getMyEntryOrder: the caller's latest badge order for a
// convention — what the badge panel and the payment return page render.
export const getMyBadgeOrder = query({
  args: { conventionId: v.id("conventions") },
  returns: entryOrder,
  handler: async (ctx, args) => {
    const user = await currentUserOrNull(ctx);
    if (!user) {
      return null;
    }
    const badge = await badgeForUser(ctx, args.conventionId, user._id);
    const convention = badge
      ? await ctx.db.get("conventions", args.conventionId)
      : null;
    if (!badge || !convention) {
      return null;
    }
    return await entryOrderView(
      ctx,
      { kind: "convention", event: convention },
      badge,
    );
  },
});

// Warn before the player pays again. A full player cancellation refund
// counts even while unsettled, so this flag cannot confirm receipt.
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
      ? await ctx.db.get("tournaments", args.tournamentId)
      : null;
    // A card hold costs nothing to leave, however often.
    if (!registration || !tournament || onDemandHours(tournament)) {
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
    const convention = badge
      ? await ctx.db.get("conventions", args.conventionId)
      : null;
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
