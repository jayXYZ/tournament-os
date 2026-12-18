import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { v, type Infer } from "convex/values";

import { internal } from "../_generated/api";
import { action, internalMutation, query } from "../_generated/server";
import {
  chargeFeesPage,
  feeContext,
  feeObservation,
  feeOrder,
  feeRow,
  feeTarget,
  recordChargeFee,
} from "../model/chargeFees";
import { orderTransferGroup } from "../model/payments";
import { enforceRateLimit } from "../rateLimits";
import { getStripeGateway } from "../stripe/client";
import { requireStripeSecretKey } from "../stripe/config";

export const listChargeFees = query({
  args: {
    organizationId: v.id("organizations"),
    paginationOpts: paginationOptsValidator,
  },
  returns: paginationResultValidator(feeRow),
  handler: chargeFeesPage,
});

export const beginChargeFeeCheck = internalMutation({
  args: feeOrder,
  returns: v.union(v.literal("invalid"), v.literal("recorded"), feeTarget),
  handler: async (ctx, args) => {
    await enforceRateLimit(ctx, "checkChargeFee");
    const current = await feeContext(ctx, args);
    if (!current) return "invalid" as const;
    return current.order.chargeFee ? ("recorded" as const) : current.target;
  },
});

const result = v.union(
  v.literal("invalid"),
  v.literal("recorded"),
  v.literal("pending"),
  v.literal("unavailable"),
  v.literal("mismatch"),
  v.literal("stale"),
);

export const finishChargeFeeCheck = internalMutation({
  args: { expected: feeTarget, observation: feeObservation },
  returns: result,
  handler: recordChargeFee,
});

export const checkChargeFee = action({
  args: feeOrder,
  returns: result,
  handler: async (ctx, args): Promise<Infer<typeof result>> => {
    const expected = await ctx.runMutation(
      internal.payments.fees.beginChargeFeeCheck,
      args,
    );
    if (typeof expected === "string") return expected;
    let observation: Infer<typeof feeObservation>;
    try {
      const { chargeId, paymentIntentId, totalCents, orderId } = expected;
      observation = await getStripeGateway(
        requireStripeSecretKey(),
      ).retrieveChargeFee({
        chargeId,
        paymentIntentId,
        totalCents,
        transferGroup: orderTransferGroup(orderId),
      });
    } catch {
      // Never forward SDK errors, provider responses or key configuration.
      observation = { result: "unavailable" };
    }
    return await ctx.runMutation(internal.payments.fees.finishChargeFeeCheck, {
      expected,
      observation,
    });
  },
});
