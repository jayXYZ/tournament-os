import { v } from "convex/values";

import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import {
  action,
  internalAction,
  internalMutation,
  query,
  type MutationCtx,
} from "../_generated/server";
import { logEventPayoutAudit } from "../model/auditLog";
import { requireConventionOrganizerAccess } from "../model/conventions";
import { userError } from "../model/errors";
import type { MoneyRowOwner } from "../model/paidEventOwner";
import {
  moneyRowOwnerArgs,
  moneyRowOwnerColumns,
  ownerOrdersQuery,
  ownerPayoutsQuery,
  ownerRefundsQuery,
  parseMoneyRowOwner,
} from "../model/paidEventOwner";
import {
  firstUnsettledRefundStatus,
  orderTransferGroup,
} from "../model/payments";
import { requireOwnerPaymentsPermission } from "../model/stripeAccounts";
import { conventionHasPaidTicketType } from "../model/ticketTypes";
import { requireOrganizerAccess } from "../model/tournaments";
import { getStripeGateway } from "../stripe/client";
import { requireStripeSecretKey } from "../stripe/config";
import { errorMessageOf, isDefinitiveStripeFailure } from "../stripe/errors";

// The event payout sweep, scheduled when a paid tournament or convention
// completes: one transfer per paid order (source_transaction = the order's
// charge, amount = entry fee) minus a greedy deduction of the
// organizer-absorbed refund fees. Enumeration is a batched mutation
// continuation; the send action re-checks the live transfers capability
// before moving money and every transfer carries a per-row idempotency key,
// so retries never double-pay.
//
// Eligibility is decided twice. Enumeration writes rows only for orders that
// are "paid" at that moment; an order can still leave "paid" afterwards (a
// charge.dispute.created webhook), so each row is re-checked against its
// order once more in claimTransferForDispatch, the last transaction before
// the send action calls Stripe. A row whose order is no longer paid is
// "excluded" there, or earlier by the dispute webhook itself whenever no send
// can be dispatching it (excludeOrderFromPayout). Excluding a row takes its
// entry fee out of totalEntryCents and hands its share of the absorbed-fee
// deduction back to remainingDeductionCents, which later claims of
// unpaid rows draw from again. The boundary: once a row passes its
// claim, its transfer is in flight, and a dispute landing after that (or
// after the row is "sent") is a post-payout dispute; v1 records it on the
// order and leaves clawback (a transfer reversal) to support.

const ENUMERATION_BATCH = 64;
const SEND_BATCH = 16;
const MAX_TRANSFER_ATTEMPTS = 5;
const RETRY_DELAY_MS = 60_000;
// Page size for the batched absorbed-fee summation over succeeded refunds.
// Batched (not a single .take) because a convention admits up to 10,000
// badges and every one can leave an absorbed-fee refund row; a capped read
// would silently under-deduct and overpay the organizer.
const SUMMING_BATCH = 256;

// The completed paid event a payout belongs to, or null when the sweep has
// nothing to do (not completed, free, or gone). "Paid" is the tournament's
// entryFeeCents or, for conventions, any paid ticket type (ADR 0004).
async function payoutSourceEvent(
  ctx: MutationCtx,
  owner: MoneyRowOwner,
): Promise<Doc<"tournaments"> | Doc<"conventions"> | null> {
  if (owner.kind === "convention") {
    const convention = await ctx.db.get(owner.conventionId);
    if (
      !convention ||
      convention.lifecycle !== "completed" ||
      !(await conventionHasPaidTicketType(ctx, convention._id))
    ) {
      return null;
    }
    return convention;
  }
  const tournament = await ctx.db.get(owner.tournamentId);
  if (
    !tournament ||
    tournament.lifecycle !== "completed" ||
    (tournament.entryFeeCents ?? 0) <= 0
  ) {
    return null;
  }
  return tournament;
}

// The blocked-payout reason for the owner's unsettled refunds, or null when
// every refund has settled (the probe itself is model/payments.ts
// firstUnsettledRefundStatus, shared with the delete guard). The reason
// stays generic: the offending rows (player, amount, attempts, last error)
// are listed beside the payout by listRefundsNeedingAttention, which
// formats them for the organizer.
async function unsettledOwnerRefund(
  ctx: MutationCtx,
  owner: MoneyRowOwner,
): Promise<string | null> {
  const unsettled = await firstUnsettledRefundStatus(ctx, owner);
  if (unsettled === "needs_attention") {
    return "A refund's outcome could not be confirmed. Check its status below (or resolve it with the platform operator), then retry the payout.";
  }
  return unsettled === "pending" ? "Refunds are still settling" : null;
}

// Why the row's order can no longer be paid out, or null while it still can.
// Only a "paid" order is payable: a dispute (or any other exit from "paid")
// after enumeration makes its transfer row stale.
function transferIneligibility(order: Doc<"paymentOrders"> | null) {
  if (!order) {
    return "The order no longer exists";
  }
  if (order.status === "paid") {
    return null;
  }
  return order.status === "disputed"
    ? "The charge was disputed before its transfer was sent"
    : `The order is ${order.status}, no longer paid`;
}

// The payout's net, kept as an invariant: entry fees counted minus the part
// of the absorbed-fee deduction actually applied to rows.
function payoutNetCents(
  payout: Pick<
    Doc<"eventPayouts">,
    "totalEntryCents" | "absorbedFeeCents" | "remainingDeductionCents"
  >,
) {
  return (
    payout.totalEntryCents -
    (payout.absorbedFeeCents - payout.remainingDeductionCents)
  );
}

// Takes a row whose order stopped being payable out of its payout. Only a
// row no money has moved for, and that no send is dispatching, may be passed
// here: the callers guarantee the latter (see excludeOrderFromPayout and
// claimTransferForDispatch). The row's entry fee leaves the totals and the
// deduction it absorbed (entry fee minus amount) goes back to
// remainingDeductionCents for later claims to apply.
async function excludeTransferRow(
  ctx: MutationCtx,
  row: Doc<"payoutTransfers">,
  order: Doc<"paymentOrders"> | null,
  reason: string,
) {
  const payout = await ctx.db.get(row.payoutId);
  if (!payout) {
    return;
  }
  const now = Date.now();
  // A "skipped" row without a charge id never counted toward the totals; a
  // row whose order is gone has no entry fee left to take out of them.
  if (order && row.stripeChargeId !== "") {
    const entryCents = order.amountBreakdown.entryFeeCents;
    const totals = {
      totalEntryCents: payout.totalEntryCents - entryCents,
      absorbedFeeCents: payout.absorbedFeeCents,
      remainingDeductionCents:
        payout.remainingDeductionCents + (entryCents - row.amountCents),
    };
    await ctx.db.patch(payout._id, {
      totalEntryCents: totals.totalEntryCents,
      remainingDeductionCents: totals.remainingDeductionCents,
      netCents: payoutNetCents(totals),
      updatedAt: now,
    });
  }
  await ctx.db.patch(row._id, {
    status: "excluded",
    amountCents: 0,
    lastError: reason,
    updatedAt: now,
  });
}

// Called by the dispute webhook after it marks the order disputed. A "sent"
// row already moved the money (post-payout dispute, support workflow). A
// "skipped" row never dispatches, so it is excluded at once. A queued or
// failed row is excluded at once only while its payout is not "sending": a
// sending payout's action may have claimed this very row already, so the
// row is left to claimTransferForDispatch, which re-checks the order before
// the transfer is created. No row yet means enumeration has not reached the
// order, and it only enumerates paid orders.
export async function excludeOrderFromPayout(
  ctx: MutationCtx,
  order: Doc<"paymentOrders">,
) {
  const row = await ctx.db
    .query("payoutTransfers")
    .withIndex("by_orderId", (q) => q.eq("orderId", order._id))
    .unique();
  if (
    !row ||
    row.status === "sent" ||
    row.status === "excluded" ||
    row.outcomeUnknown
  ) {
    return;
  }
  const reason = transferIneligibility(order);
  if (!reason) {
    return;
  }
  if (row.status !== "skipped") {
    const payout = await ctx.db.get(row.payoutId);
    if (payout?.status === "sending") {
      return;
    }
  }
  await excludeTransferRow(ctx, row, order, reason);
}

export const startPayoutSweep = internalMutation({
  args: moneyRowOwnerArgs,
  handler: async (ctx, args) => {
    const owner = parseMoneyRowOwner(args);
    const event = await payoutSourceEvent(ctx, owner);
    if (!event) {
      return null;
    }
    const existing = await ownerPayoutsQuery(ctx, owner).unique();
    if (existing) {
      return null;
    }

    const account = await ctx.db
      .query("organizationStripeAccounts")
      .withIndex("by_organizationId", (q) =>
        q.eq("organizationId", event.organizationId),
      )
      .unique();
    const now = Date.now();
    if (!account) {
      await ctx.db.insert("eventPayouts", {
        ...moneyRowOwnerColumns(owner),
        organizationId: event.organizationId,
        stripeAccountId: "",
        status: "blocked",
        totalEntryCents: 0,
        absorbedFeeCents: 0,
        netCents: 0,
        remainingDeductionCents: 0,
        error: "The organization has no connected Stripe account",
        updatedAt: now,
      });
      return null;
    }

    // The payout must not race an in-flight refund's amount out from under
    // it; a blocked payout is retried once refunds settle. A refund whose
    // outcome is unknown (needs_attention) blocks too, but with a reason
    // naming it: its order is still "paid" and would be paid out while
    // Stripe may already have returned the player's money, so Stripe's
    // record (the owner's checkRefundStatus, or the refund.updated webhook)
    // has to settle it first. Only a definitively "failed" refund (money
    // never moved) lets the payout proceed with the order included.
    const unsettledRefund = await unsettledOwnerRefund(ctx, owner);
    if (unsettledRefund) {
      await ctx.db.insert("eventPayouts", {
        ...moneyRowOwnerColumns(owner),
        organizationId: event.organizationId,
        stripeAccountId: account.stripeAccountId,
        status: "blocked",
        totalEntryCents: 0,
        absorbedFeeCents: 0,
        netCents: 0,
        remainingDeductionCents: 0,
        error: unsettledRefund,
        updatedAt: now,
      });
      return null;
    }

    // The absorbed-fee deduction is summed in its own batched stage: the
    // refund count is bounded only by the badge/entry count, so a one-shot
    // capped read could truncate the sum and overpay the organizer.
    const payoutId = await ctx.db.insert("eventPayouts", {
      ...moneyRowOwnerColumns(owner),
      organizationId: event.organizationId,
      stripeAccountId: account.stripeAccountId,
      status: "summing",
      totalEntryCents: 0,
      absorbedFeeCents: 0,
      netCents: 0,
      remainingDeductionCents: 0,
      updatedAt: now,
    });
    await ctx.scheduler.runAfter(
      0,
      internal.payments.payouts.sumAbsorbedFeesBatch,
      { payoutId },
    );
    return null;
  },
});

// Accumulates the organizer-absorbed refund fees one page at a time onto
// the payout row (the enumeration cursor is reused between stages; it is
// cleared when summing hands off). No refund can change the sum underneath
// the pagination: the sweep starts only after the unsettled-refund guard
// passes, and a completed event mints no new refunds.
export const sumAbsorbedFeesBatch = internalMutation({
  args: { payoutId: v.id("eventPayouts") },
  handler: async (ctx, args) => {
    const payout = await ctx.db.get(args.payoutId);
    if (!payout || payout.status !== "summing") {
      return null;
    }
    const owner = parseMoneyRowOwner(payout);
    const pagination = {
      numItems: SUMMING_BATCH,
      cursor: payout.enumerationCursor ?? null,
    };
    const {
      page: refunds,
      isDone,
      continueCursor,
    } = await ownerRefundsQuery(ctx, owner, "succeeded").paginate(pagination);

    const absorbedFeeCents =
      payout.absorbedFeeCents +
      refunds.reduce((sum, refund) => sum + refund.absorbedFeeCents, 0);
    await ctx.db.patch(payout._id, {
      absorbedFeeCents,
      remainingDeductionCents: absorbedFeeCents,
      enumerationCursor: isDone ? undefined : continueCursor,
      status: isDone ? "enumerating" : "summing",
      updatedAt: Date.now(),
    });
    await ctx.scheduler.runAfter(
      0,
      isDone
        ? internal.payments.payouts.enumeratePayoutBatch
        : internal.payments.payouts.sumAbsorbedFeesBatch,
      { payoutId: payout._id },
    );
    return null;
  },
});

export const enumeratePayoutBatch = internalMutation({
  args: { payoutId: v.id("eventPayouts") },
  handler: async (ctx, args) => {
    const payout = await ctx.db.get(args.payoutId);
    if (!payout || payout.status !== "enumerating") {
      return null;
    }

    const owner = parseMoneyRowOwner(payout);
    const pagination = {
      numItems: ENUMERATION_BATCH,
      cursor: payout.enumerationCursor ?? null,
    };
    const {
      page: orders,
      isDone,
      continueCursor,
    } = await ownerOrdersQuery(ctx, owner, "paid").paginate(pagination);

    let { remainingDeductionCents, totalEntryCents } = payout;
    const now = Date.now();
    for (const order of orders) {
      // Retry-safe: an order that already has its transfer row was handled
      // by a previous pass over this page. .unique() makes a duplicate row —
      // a broken one-transfer-per-order invariant — fail loudly instead of
      // silently double-paying.
      const alreadyRowed = await ctx.db
        .query("payoutTransfers")
        .withIndex("by_orderId", (q) => q.eq("orderId", order._id))
        .unique();
      if (alreadyRowed) {
        continue;
      }
      if (!order.stripeChargeId) {
        // Unreachable for a paid order (the webhook records the charge), but
        // a row without one cannot transfer; skip it visibly.
        await ctx.db.insert("payoutTransfers", {
          payoutId: payout._id,
          ...moneyRowOwnerColumns(owner),
          orderId: order._id,
          stripeChargeId: "",
          amountCents: 0,
          status: "skipped",
          attemptCount: 0,
          lastError: "Order has no charge id",
          updatedAt: now,
        });
        continue;
      }
      const entryCents = order.amountBreakdown.entryFeeCents;
      const deduction = Math.min(remainingDeductionCents, entryCents);
      const amountCents = entryCents - deduction;
      remainingDeductionCents -= deduction;
      totalEntryCents += entryCents;
      await ctx.db.insert("payoutTransfers", {
        payoutId: payout._id,
        ...moneyRowOwnerColumns(owner),
        orderId: order._id,
        stripeChargeId: order.stripeChargeId,
        amountCents,
        status: amountCents > 0 ? "queued" : "skipped",
        attemptCount: 0,
        updatedAt: now,
      });
    }

    await ctx.db.patch(payout._id, {
      remainingDeductionCents,
      totalEntryCents,
      netCents: payoutNetCents({
        totalEntryCents,
        absorbedFeeCents: payout.absorbedFeeCents,
        remainingDeductionCents,
      }),
      enumerationCursor: continueCursor,
      status: isDone ? "sending" : "enumerating",
      updatedAt: now,
    });
    await ctx.scheduler.runAfter(
      0,
      isDone
        ? internal.payments.payouts.sendTransfers
        : internal.payments.payouts.enumeratePayoutBatch,
      { payoutId: payout._id },
    );
    return null;
  },
});

export const beginSendTransfers = internalMutation({
  args: { payoutId: v.id("eventPayouts") },
  handler: async (ctx, args) => {
    const payout = await ctx.db.get(args.payoutId);
    if (!payout || payout.status !== "sending") {
      return null;
    }
    return { stripeAccountId: payout.stripeAccountId };
  },
});

export const takeQueuedTransfers = internalMutation({
  args: { payoutId: v.id("eventPayouts") },
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("payoutTransfers")
      .withIndex("by_payoutId_and_status", (q) =>
        q.eq("payoutId", args.payoutId).eq("status", "queued"),
      )
      .take(SEND_BATCH);
    return rows.map((row) => ({
      transferRowId: row._id,
      orderId: row.orderId,
      stripeChargeId: row.stripeChargeId,
      amountCents: row.amountCents,
    }));
  },
});

// The last transaction before a queued row's transfer is created, and so
// the eligibility gate: the batch read in takeQueuedTransfers can be a whole
// batch of Stripe calls stale by the time a row's turn comes. Returns the
// amount to send, "skip" when the row is no longer queued or was excluded or
// zeroed here, and "stop" when the payout left "sending" underneath the
// action.
//
// A definitive refusal lets a row absorb a returned fee. The persisted
// amount only decreases and identifies the new request alongside the row id.
// An ambiguous result keeps the old amount and key until reconciled.
export const claimTransferForDispatch = internalMutation({
  args: { transferRowId: v.id("payoutTransfers") },
  handler: async (
    ctx,
    args,
  ): Promise<
    | { kind: "dispatch"; amountCents: number }
    | { kind: "skip" }
    | { kind: "stop" }
  > => {
    const row = await ctx.db.get(args.transferRowId);
    if (!row || row.status !== "queued") {
      return { kind: "skip" };
    }
    const payout = await ctx.db.get(row.payoutId);
    if (!payout || payout.status !== "sending") {
      return { kind: "stop" };
    }
    const order = await ctx.db.get(row.orderId);
    const reason = transferIneligibility(order);
    if (row.outcomeUnknown && (reason || payout.remainingDeductionCents > 0)) {
      // Excluding this row could erase a real transfer. Replaying its key
      // could create one for a disputed order or an outdated amount.
      await ctx.db.patch(payout._id, {
        status: "blocked",
        error:
          "An earlier transfer must be reconciled with Stripe before retrying this payout.",
        updatedAt: Date.now(),
      });
      return { kind: "stop" };
    }
    if (reason) {
      await excludeTransferRow(ctx, row, order, reason);
      return { kind: "skip" };
    }
    const deduction = Math.min(payout.remainingDeductionCents, row.amountCents);
    if (deduction === 0) {
      return { kind: "dispatch", amountCents: row.amountCents };
    }
    const now = Date.now();
    const amountCents = row.amountCents - deduction;
    const totals = {
      totalEntryCents: payout.totalEntryCents,
      absorbedFeeCents: payout.absorbedFeeCents,
      remainingDeductionCents: payout.remainingDeductionCents - deduction,
    };
    await ctx.db.patch(payout._id, {
      remainingDeductionCents: totals.remainingDeductionCents,
      netCents: payoutNetCents(totals),
      updatedAt: now,
    });
    await ctx.db.patch(row._id, {
      amountCents,
      status: amountCents > 0 ? "queued" : "skipped",
      updatedAt: now,
    });
    return amountCents > 0
      ? { kind: "dispatch", amountCents }
      : { kind: "skip" };
  },
});

export const markTransferResult = internalMutation({
  args: {
    transferRowId: v.id("payoutTransfers"),
    outcome: v.union(v.literal("sent"), v.literal("failed")),
    stripeTransferId: v.optional(v.string()),
    errorMessage: v.optional(v.string()),
    definitive: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.transferRowId);
    if (!row || row.status !== "queued") {
      return null;
    }
    await ctx.db.patch(row._id, {
      status: args.outcome,
      outcomeUnknown:
        args.outcome === "failed" &&
        (row.outcomeUnknown === true || !args.definitive),
      stripeTransferId: args.stripeTransferId,
      attemptCount: row.attemptCount + (args.outcome === "failed" ? 1 : 0),
      lastError: args.errorMessage,
      updatedAt: Date.now(),
    });
    return null;
  },
});

export const finalizePayout = internalMutation({
  args: { payoutId: v.id("eventPayouts") },
  handler: async (ctx, args) => {
    const payout = await ctx.db.get(args.payoutId);
    if (!payout || payout.status !== "sending") {
      return null;
    }

    const failed = await ctx.db
      .query("payoutTransfers")
      .withIndex("by_payoutId_and_status", (q) =>
        q.eq("payoutId", args.payoutId).eq("status", "failed"),
      )
      .take(512);
    const retriable = failed.filter(
      (row) => row.attemptCount < MAX_TRANSFER_ATTEMPTS,
    );
    const now = Date.now();

    if (retriable.length > 0) {
      for (const row of retriable) {
        await ctx.db.patch(row._id, { status: "queued", updatedAt: now });
      }
      await ctx.scheduler.runAfter(
        RETRY_DELAY_MS,
        internal.payments.payouts.sendTransfers,
        { payoutId: args.payoutId },
      );
      return null;
    }

    if (failed.length > 0) {
      await ctx.db.patch(args.payoutId, {
        status: "failed",
        error: failed[0]!.lastError ?? "Transfer failed",
        updatedAt: now,
      });
      await logEventPayoutAudit(ctx, {
        owner: payout,
        event: { type: "payout_failed" },
      });
      return null;
    }

    await ctx.db.patch(args.payoutId, {
      status: "completed",
      error: undefined,
      updatedAt: now,
    });
    if (payout.netCents > 0) {
      await logEventPayoutAudit(ctx, {
        owner: payout,
        event: { type: "payout_sent", netCents: payout.netCents },
      });
    }
    return null;
  },
});

export const markPayoutBlocked = internalMutation({
  args: { payoutId: v.id("eventPayouts"), error: v.string() },
  handler: async (ctx, args) => {
    const payout = await ctx.db.get(args.payoutId);
    if (!payout || payout.status !== "sending") {
      return null;
    }
    await ctx.db.patch(args.payoutId, {
      status: "blocked",
      error: args.error,
      updatedAt: Date.now(),
    });
    return null;
  },
});

export const sendTransfers = internalAction({
  args: { payoutId: v.id("eventPayouts") },
  handler: async (ctx, args) => {
    const begin: { stripeAccountId: string } | null = await ctx.runMutation(
      internal.payments.payouts.beginSendTransfers,
      { payoutId: args.payoutId },
    );
    if (!begin) {
      return null;
    }

    const gateway = getStripeGateway(requireStripeSecretKey());
    // Money movement never trusts the snapshot: the live capability decides.
    const capability = await gateway.retrieveTransfersCapabilityStatus({
      stripeAccountId: begin.stripeAccountId,
    });
    if (capability !== "active") {
      await (ctx.runMutation(internal.payments.payouts.markPayoutBlocked, {
        payoutId: args.payoutId,
        error:
          "The organization's Stripe account is not ready to receive payouts",
      }) satisfies Promise<null>);
      return null;
    }

    sending: for (;;) {
      const batch: Array<{
        transferRowId: Id<"payoutTransfers">;
        orderId: Id<"paymentOrders">;
        stripeChargeId: string;
        amountCents: number;
      }> = await ctx.runMutation(
        internal.payments.payouts.takeQueuedTransfers,
        { payoutId: args.payoutId },
      );
      if (batch.length === 0) {
        break;
      }
      for (const row of batch) {
        const claim:
          | { kind: "dispatch"; amountCents: number }
          | { kind: "skip" }
          | { kind: "stop" } = await ctx.runMutation(
          internal.payments.payouts.claimTransferForDispatch,
          { transferRowId: row.transferRowId },
        );
        if (claim.kind === "stop") {
          break sending;
        }
        if (claim.kind === "skip") {
          continue;
        }
        try {
          const { stripeTransferId } = await gateway.createTransfer({
            destinationAccountId: begin.stripeAccountId,
            amountCents: claim.amountCents,
            sourceChargeId: row.stripeChargeId,
            transferGroup: orderTransferGroup(row.orderId),
            idempotencyKey: `transfer:${row.transferRowId}:${claim.amountCents}`,
          });
          await (ctx.runMutation(internal.payments.payouts.markTransferResult, {
            transferRowId: row.transferRowId,
            outcome: "sent",
            stripeTransferId,
          }) satisfies Promise<null>);
        } catch (error) {
          await (ctx.runMutation(internal.payments.payouts.markTransferResult, {
            transferRowId: row.transferRowId,
            outcome: "failed",
            definitive: isDefinitiveStripeFailure(error),
            errorMessage: errorMessageOf(error),
          }) satisfies Promise<null>);
        }
      }
    }

    await (ctx.runMutation(internal.payments.payouts.finalizePayout, {
      payoutId: args.payoutId,
    }) satisfies Promise<null>);
    return null;
  },
});

// Shapes a payout row into the organizer-facing summary.
function payoutSummary(payout: Doc<"eventPayouts">) {
  return {
    status: payout.status,
    totalEntryCents: payout.totalEntryCents,
    absorbedFeeCents: payout.absorbedFeeCents,
    remainingDeductionCents: payout.remainingDeductionCents,
    netCents: payout.netCents,
    error: payout.error ?? null,
    updatedAt: payout.updatedAt,
  };
}

// The organizer-facing payout summary for a completed paid tournament.
export const getTournamentPayout = query({
  args: { tournamentId: v.id("tournaments") },
  handler: async (ctx, args) => {
    await requireOrganizerAccess(ctx, args.tournamentId);
    const payout = await ctx.db
      .query("eventPayouts")
      .withIndex("by_tournamentId", (q) =>
        q.eq("tournamentId", args.tournamentId),
      )
      .unique();
    return payout ? payoutSummary(payout) : null;
  },
});

// The convention twin: the badge-fee payout summary.
export const getConventionPayout = query({
  args: { conventionId: v.id("conventions") },
  handler: async (ctx, args) => {
    await requireConventionOrganizerAccess(ctx, args.conventionId);
    const payout = await ctx.db
      .query("eventPayouts")
      .withIndex("by_conventionId", (q) =>
        q.eq("conventionId", args.conventionId),
      )
      .unique();
    return payout ? payoutSummary(payout) : null;
  },
});

// Owner-triggered retry for a blocked or failed payout: an early block
// (no transfer rows yet) restarts the sweep from scratch, a send-stage
// block/failure re-queues the failed rows and resumes sending. Takes
// exactly one of the owner pair.
export const retryPayout = action({
  args: moneyRowOwnerArgs,
  handler: async (ctx, args): Promise<null> => {
    await (ctx.runMutation(internal.payments.payouts.beginPayoutRetry, {
      tournamentId: args.tournamentId,
      conventionId: args.conventionId,
    }) satisfies Promise<null>);
    return null;
  },
});

export const beginPayoutRetry = internalMutation({
  args: moneyRowOwnerArgs,
  handler: async (ctx, args) => {
    const owner = parseMoneyRowOwner(args);
    await requireOwnerPaymentsPermission(ctx, owner);

    const payout = await ownerPayoutsQuery(ctx, owner).unique();
    if (
      !payout ||
      (payout.status !== "blocked" && payout.status !== "failed")
    ) {
      throw userError("This payout is not awaiting a retry");
    }

    const anyRow = await ctx.db
      .query("payoutTransfers")
      .withIndex("by_payoutId_and_status", (q) => q.eq("payoutId", payout._id))
      .first();
    const now = Date.now();
    if (!anyRow) {
      // Blocked before enumeration (missing account, refunds settling or
      // needing attention): restart the sweep with fresh preconditions.
      await ctx.db.delete(payout._id);
      await ctx.scheduler.runAfter(
        0,
        internal.payments.payouts.startPayoutSweep,
        moneyRowOwnerColumns(owner),
      );
      return null;
    }

    const failed = await ctx.db
      .query("payoutTransfers")
      .withIndex("by_payoutId_and_status", (q) =>
        q.eq("payoutId", payout._id).eq("status", "failed"),
      )
      .take(512);
    for (const row of failed) {
      await ctx.db.patch(row._id, {
        status: "queued",
        attemptCount: 0,
        updatedAt: now,
      });
    }
    await ctx.db.patch(payout._id, {
      status: "sending",
      error: undefined,
      updatedAt: now,
    });
    await ctx.scheduler.runAfter(0, internal.payments.payouts.sendTransfers, {
      payoutId: payout._id,
    });
    return null;
  },
});
