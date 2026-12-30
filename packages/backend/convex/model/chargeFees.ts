import type { PaginationOptions } from "convex/server";
import { v, type Infer } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { paymentOrderStatusValidator } from "../validators";
import { paidEventForOrder } from "./paidEvents";
import { clampPageSize, requirePageSize } from "./pagination";
import { patchOrder } from "./payments";
import { requirePaymentsPermission } from "./stripeAccounts";

export const feeOrder = {
  organizationId: v.id("organizations"),
  orderId: v.id("paymentOrders"),
};

export const feeTarget = v.object({
  ...feeOrder,
  eventId: v.union(v.id("tournaments"), v.id("conventions")),
  status: paymentOrderStatusValidator,
  chargeId: v.string(),
  paymentIntentId: v.string(),
  totalCents: v.number(),
  estimatedCents: v.number(),
});
type Target = Infer<typeof feeTarget>;

export const feeObservation = v.union(
  v.object({
    result: v.union(
      v.literal("pending"),
      v.literal("unavailable"),
      v.literal("mismatch"),
    ),
  }),
  v.object({
    result: v.literal("verified"),
    balanceTransactionId: v.string(),
    actualCents: v.number(),
  }),
);

function matches(
  order: Doc<"paymentOrders">,
  fee: Pick<
    Target,
    "chargeId" | "paymentIntentId" | "totalCents" | "estimatedCents"
  >,
) {
  return (
    fee.chargeId === order.stripeChargeId &&
    fee.paymentIntentId === order.stripePaymentIntentId &&
    fee.totalCents === order.amountBreakdown.totalCents &&
    fee.estimatedCents === order.amountBreakdown.processingFeeCents
  );
}

async function targetFor(
  ctx: QueryCtx,
  order: Doc<"paymentOrders">,
  eventId: Target["eventId"],
): Promise<Target | null> {
  const { status, stripeChargeId, stripePaymentIntentId, amountBreakdown } =
    order;
  const {
    currency,
    totalCents,
    processingFeeCents,
    entryFeeCents,
    platformFeeCents,
  } = amountBreakdown;
  if (
    (status !== "paid" &&
      status !== "refunded" &&
      status !== "partially_refunded" &&
      status !== "disputed") ||
    order.paidAt === undefined ||
    !stripeChargeId ||
    !/^(ch|py)_[a-zA-Z0-9_]+$/.test(stripeChargeId) ||
    !stripePaymentIntentId ||
    !/^pi_[a-zA-Z0-9_]+$/.test(stripePaymentIntentId) ||
    currency !== "usd" ||
    ![entryFeeCents, platformFeeCents, processingFeeCents, totalCents].every(
      (n) => Number.isSafeInteger(n) && n >= 0,
    ) ||
    totalCents === 0 ||
    entryFeeCents + platformFeeCents + processingFeeCents !== totalCents ||
    (order.chargeFee && !matches(order, order.chargeFee))
  )
    return null;
  // Ambiguous charge ownership also invalidates the displayed observation.
  const orders = await ctx.db
    .query("paymentOrders")
    .withIndex("by_stripeChargeId", (q) =>
      q.eq("stripeChargeId", stripeChargeId),
    )
    .take(2);
  if (orders.length !== 1) return null;
  return {
    organizationId: order.organizationId,
    orderId: order._id,
    eventId,
    status,
    chargeId: stripeChargeId,
    paymentIntentId: stripePaymentIntentId,
    totalCents,
    estimatedCents: processingFeeCents,
  };
}

// Authorize the selected organization before looking up any order. Check the
// actual event as well, both before the read and in the recording transaction.
export async function feeContext(
  ctx: QueryCtx,
  args: Pick<Target, "organizationId" | "orderId">,
) {
  await requirePaymentsPermission(ctx, args.organizationId);
  const order = await ctx.db.get("paymentOrders", args.orderId);
  if (!order || order.organizationId !== args.organizationId) return null;
  const owner = await paidEventForOrder(ctx, order);
  if (owner?.event.organizationId !== args.organizationId) return null;
  const target = await targetFor(ctx, order, owner.event._id);
  return target ? { order, target } : null;
}

export async function recordChargeFee(
  ctx: MutationCtx,
  args: {
    expected: Target;
    observation: Infer<typeof feeObservation>;
  },
) {
  const { expected, observation } = args;
  const current = await feeContext(ctx, expected);
  if (
    !current ||
    !matches(current.order, expected) ||
    current.target.eventId !== expected.eventId ||
    current.target.status !== expected.status
  )
    return "stale" as const;

  // First verified observation wins. Neither a late failure nor a conflicting
  // second answer may rewrite it, even if two checks began together.
  const { order } = current;
  if (order.chargeFee) {
    if (
      observation.result === "mismatch" ||
      (observation.result === "verified" &&
        (observation.balanceTransactionId !==
          order.chargeFee.balanceTransactionId ||
          observation.actualCents !== order.chargeFee.actualCents))
    ) {
      console.warn("Conflicting charge fee observation");
      return "mismatch" as const;
    }
    return "recorded" as const;
  }
  if (observation.result !== "verified") return observation.result;
  const { balanceTransactionId, actualCents } = observation;
  const claimed = await ctx.db
    .query("paymentOrders")
    .withIndex("by_chargeFee_balanceTransactionId", (q) =>
      q.eq("chargeFee.balanceTransactionId", balanceTransactionId),
    )
    .first();
  if (claimed) return "mismatch" as const;
  const { chargeId, paymentIntentId, totalCents, estimatedCents } = expected;
  // Keep the shared registration mirror invariant without changing order status.
  await patchOrder(ctx, order, {
    chargeFee: {
      chargeId,
      paymentIntentId,
      totalCents,
      estimatedCents,
      balanceTransactionId,
      actualCents,
      checkedAt: Date.now(),
    },
  });
  return "recorded" as const;
}

export const feeRow = v.object({
  orderId: v.id("paymentOrders"),
  name: v.string(),
  kind: v.union(v.literal("tournament"), v.literal("convention")),
  estimatedCents: v.union(v.number(), v.null()),
  verified: v.union(
    v.null(),
    v.object({
      actualCents: v.number(),
      varianceCents: v.number(),
      checkedAt: v.number(),
    }),
  ),
});

export async function chargeFeesPage(
  ctx: QueryCtx,
  args: {
    organizationId: Id<"organizations">;
    paginationOpts: PaginationOptions;
  },
) {
  const { organizationId, paginationOpts } = args;
  await requirePaymentsPermission(ctx, organizationId);
  requirePageSize(paginationOpts.numItems, 32);
  // An end cursor can widen the page. Bound event and charge lookups too.
  const { page: orders, ...cursors } = await ctx.db
    .query("paymentOrders")
    .withIndex("by_organizationId_and_paidAt", (q) =>
      q.eq("organizationId", organizationId).gt("paidAt", undefined),
    )
    .order("desc")
    .paginate({
      ...paginationOpts,
      maximumRowsRead: clampPageSize(paginationOpts.maximumRowsRead ?? 64, 64),
    });
  const page: Infer<typeof feeRow>[] = [];
  for (const order of orders) {
    const owner = await paidEventForOrder(ctx, order);
    if (owner?.event.organizationId !== organizationId) continue;
    const target = await targetFor(ctx, order, owner.event._id);
    const fee = order.chargeFee;
    page.push({
      orderId: order._id,
      name: owner.event.name,
      kind: owner.kind,
      estimatedCents: target?.estimatedCents ?? null,
      verified:
        target && fee
          ? {
              actualCents: fee.actualCents,
              varianceCents: fee.actualCents - target.estimatedCents,
              checkedAt: fee.checkedAt,
            }
          : null,
    });
  }
  return { ...cursors, page };
}
