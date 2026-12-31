import type { PaginationOptions } from "convex/server";
import { v, type Infer } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import {
  payoutTransferStatusValidator,
  eventPayoutStatusValidator,
} from "../validators";
import { parseMoneyRowOwner } from "./paidEventOwner";
import { paidEventForOrder } from "./paidEvents";
import { firstUnsettledRefundStatus } from "./payments";
import { clampPageSize, requirePageSize } from "./pagination";
import { requirePaymentsPermission } from "./stripeAccounts";

// Each section has its own index range and reactive cursor. A backlog in one
// state must never hide the first actionable item in another.
export const exceptionSection = v.union(
  v.literal("disputed"),
  v.literal("blockedPayout"),
  v.literal("failedPayout"),
  v.literal("parkedTransfer"),
  v.literal("failedTransfer"),
  v.literal("queuedUnknown"),
  v.literal("sendingUnknown"),
  v.literal("parkedRefund"),
  v.literal("processingRefund"),
  v.literal("failedRefund"),
);
type Section = Infer<typeof exceptionSection>;

export const paymentException = v.object({
  event: v.union(
    v.object({ tournamentId: v.id("tournaments") }),
    v.object({ conventionId: v.id("conventions") }),
  ),
  name: v.string(),
  publicCode: v.string(),
  updatedAt: v.number(),
  details: v.union(
    v.object({
      kind: v.literal("payout"),
      payoutId: v.id("eventPayouts"),
      waitingForRefunds: v.boolean(),
    }),
    v.object({
      kind: v.literal("transfer"),
      transferId: v.id("payoutTransfers"),
      orderId: v.id("paymentOrders"),
      amountCents: v.number(),
      outcomeUnknown: v.boolean(),
      payoutStatus: eventPayoutStatusValidator,
    }),
    v.object({
      kind: v.literal("dispute"),
      orderId: v.id("paymentOrders"),
      amountCents: v.number(),
      transferStatus: v.union(payoutTransferStatusValidator, v.null()),
    }),
    v.object({
      kind: v.literal("refund"),
      refundId: v.id("paymentRefunds"),
      orderId: v.id("paymentOrders"),
      amountCents: v.number(),
      canCheck: v.boolean(),
    }),
  ),
});

function exceptionRows(
  ctx: QueryCtx,
  organizationId: Id<"organizations">,
  section: Section,
) {
  switch (section) {
    case "disputed":
      return ctx.db
        .query("paymentOrders")
        .withIndex("by_organizationId_and_status", (q) =>
          q.eq("organizationId", organizationId).eq("status", "disputed"),
        );
    case "blockedPayout":
    case "failedPayout":
      return ctx.db
        .query("eventPayouts")
        .withIndex("by_organizationId_and_status", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("status", section === "blockedPayout" ? "blocked" : "failed"),
        );
    case "parkedRefund":
    case "failedRefund":
    case "processingRefund":
      return ctx.db
        .query("paymentRefunds")
        .withIndex("by_organizationId_and_status_and_stripeRefundId", (q) => {
          const range = q.eq("organizationId", organizationId);
          // Pending without a Stripe ID still belongs to the executor and guard.
          return section === "processingRefund"
            ? range.eq("status", "pending").gt("stripeRefundId", undefined)
            : range.eq(
                "status",
                section === "parkedRefund" ? "needs_attention" : "failed",
              );
        });
    case "parkedTransfer":
    case "failedTransfer":
    case "queuedUnknown":
    case "sendingUnknown":
      return ctx.db
        .query("payoutTransfers")
        .withIndex("by_organizationId_and_status_and_outcomeUnknown", (q) => {
          const range = q.eq("organizationId", organizationId);
          // Preparation can move an uncertain row out of needs_attention
          // before a capability block. Sent rows can retain the flag too.
          return section === "queuedUnknown" || section === "sendingUnknown"
            ? range
                .eq(
                  "status",
                  section === "queuedUnknown" ? "queued" : "sending",
                )
                .eq("outcomeUnknown", true)
            : range.eq(
                "status",
                section === "parkedTransfer" ? "needs_attention" : "failed",
              );
        });
  }
}

type MoneyRow = Doc<
  "paymentOrders" | "eventPayouts" | "paymentRefunds" | "payoutTransfers"
>;
function sameEvent(a: MoneyRow, b: MoneyRow) {
  const left = parseMoneyRowOwner(a);
  const right = parseMoneyRowOwner(b);
  return (
    a.organizationId === b.organizationId &&
    (left.kind === "convention"
      ? right.kind === "convention" && left.conventionId === right.conventionId
      : right.kind === "tournament" && left.tournamentId === right.tournamentId)
  );
}

async function exceptionDetails(
  ctx: QueryCtx,
  row: MoneyRow,
  cancelled: boolean,
): Promise<Infer<typeof paymentException>["details"] | null> {
  if ("netCents" in row) {
    return {
      kind: "payout",
      payoutId: row._id,
      waitingForRefunds:
        (await firstUnsettledRefundStatus(ctx, parseMoneyRowOwner(row))) !==
        null,
    };
  }
  if ("amountBreakdown" in row) {
    const transfer = await ctx.db
      .query("payoutTransfers")
      .withIndex("by_orderId", (q) => q.eq("orderId", row._id))
      .unique();
    return {
      kind: "dispute",
      orderId: row._id,
      amountCents: row.amountBreakdown.totalCents,
      transferStatus:
        transfer && sameEvent(row, transfer) ? transfer.status : null,
    };
  }
  const order = await ctx.db.get("paymentOrders", row.orderId);
  if (!order || !sameEvent(row, order)) return null;
  if ("payoutId" in row) {
    const payout = await ctx.db.get("eventPayouts", row.payoutId);
    if (!payout || !sameEvent(row, payout)) return null;
    return {
      kind: "transfer",
      transferId: row._id,
      orderId: row.orderId,
      amountCents: row.amountCents,
      outcomeUnknown: row.outcomeUnknown === true,
      payoutStatus: payout.status,
    };
  }
  // A refusal is terminal. Only keep it when a debt survives: an unseated
  // charge (including a stray), or an unpaid balance after cancellation.
  const cancellationBalance =
    cancelled &&
    row.stripeChargeId === undefined &&
    (order.status === "paid" || order.status === "partially_refunded");
  if (
    row.status === "failed" &&
    !row.outstandingSeatRefundFor &&
    !cancellationBalance
  ) {
    return null;
  }
  return {
    kind: "refund",
    refundId: row._id,
    orderId: row.orderId,
    amountCents: row.amountCents,
    canCheck: row.status !== "failed",
  };
}

export async function paymentExceptionsPage(
  ctx: QueryCtx,
  args: {
    organizationId: Id<"organizations">;
    section: Section;
    paginationOpts: PaginationOptions;
  },
) {
  const { organizationId, section, paginationOpts } = args;
  await requirePaymentsPermission(ctx, organizationId);
  requirePageSize(paginationOpts.numItems, 32);
  // An endCursor can override numItems. Bound enrichment even on split pages.
  const { page: rows, ...cursors } = await exceptionRows(
    ctx,
    organizationId,
    section,
  ).paginate({
    ...paginationOpts,
    maximumRowsRead: clampPageSize(paginationOpts.maximumRowsRead ?? 64, 64),
  });
  const page: Infer<typeof paymentException>[] = [];
  for (const row of rows) {
    const ref = await paidEventForOrder(ctx, row);
    if (!ref || ref.event.organizationId !== organizationId) continue;
    const details = await exceptionDetails(
      ctx,
      row,
      ref.event.lifecycle === "cancelled",
    );
    if (!details) continue;
    page.push({
      event:
        ref.kind === "convention"
          ? { conventionId: ref.event._id }
          : { tournamentId: ref.event._id },
      name: ref.event.name,
      publicCode: ref.event.publicCode,
      updatedAt: row.updatedAt,
      details,
    });
  }
  return { ...cursors, page };
}
