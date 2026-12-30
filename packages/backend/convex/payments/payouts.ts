import { v, type Infer } from "convex/values";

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
  hasOpenCardHold,
  orderTransferGroup,
  syncOrganizationPaymentHold,
} from "../model/payments";
import { requireEventPaymentsPermission } from "../model/stripeAccounts";
import { conventionHasPaidTicketType } from "../model/ticketTypes";
import { getStripeGateway } from "../stripe/client";
import { requireStripeSecretKey } from "../stripe/config";
import { errorMessageOf, isDefinitiveStripeFailure } from "../stripe/errors";
import { eventPayoutStatusValidator } from "../validators";

const payoutSummaryValidator = v.union(
  v.null(),
  v.object({
    status: eventPayoutStatusValidator,
    totalEntryCents: v.number(),
    absorbedFeeCents: v.number(),
    remainingDeductionCents: v.number(),
    netCents: v.number(),
    error: v.union(v.string(), v.null()),
    updatedAt: v.number(),
  }),
);

// The event payout sweep, scheduled when a paid tournament or convention
// completes: one transfer per paid order (source_transaction = the order's
// charge, amount = entry fee) minus a greedy deduction of the
// organizer-absorbed refund fees. Enumeration is a batched mutation
// continuation. Sending is a chain of bounded action batches, each
// re-checking the live transfers capability before moving money and each
// watched by a guard mutation, so a batch that dies is picked up rather
// than leaving the payout "sending" forever. The row id and persisted amount
// identify the idempotency key. A row whose request had an
// unknown outcome is replayed under that key only inside the window Stripe
// is sure to remember it, and after that only looked up, never re-created.

const ENUMERATION_BATCH = 64;
const CARD_HOLD_RECHECK_MS = 5 * 60_000;
// Rows one send action handles: one capability lookup plus at most this many
// Stripe calls, well inside an action's time limit.
const SEND_BATCH = 16;
const MAX_TRANSFER_ATTEMPTS = 5;
const RETRY_DELAY_MS = 60_000;
// Send batches interrupted in a row before the payout blocks for a manual retry.
const MAX_SEND_INTERRUPTIONS = 5;
// How long after a batch's scheduled time its guard first looks in on it,
// and how often it looks again while the batch is still queued or running:
// well past a healthy batch, so the guard almost always finds it finished.
const SEND_GUARD_DELAY_MS = 2 * 60_000;
// How long after a row's first request it may still be replayed under its
// idempotency key when an earlier request's outcome is unknown. Stripe
// keeps a key for at least 24 hours, so a replay inside the window can only
// return the transfer an earlier request created; past that a replay could
// be a fresh request and pay the order twice. Six hours, as for refunds
// (payments/refunds.ts REFUND_CREATE_WINDOW_MS), leaves the rest of the day
// for clock skew and in-flight runtime.
export const TRANSFER_REPLAY_WINDOW_MS = 6 * 60 * 60 * 1000;
const INTERRUPTED_SEND_ERROR =
  "Sending was interrupted before every transfer's outcome was recorded";
const UNRESOLVED_TRANSFER_ERROR =
  "A transfer's outcome could not be confirmed with Stripe. Contact the platform operator before retrying the payout.";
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
    const convention = await ctx.db.get("conventions", owner.conventionId);
    if (
      !convention ||
      convention.lifecycle !== "completed" ||
      !(await conventionHasPaidTicketType(ctx, convention._id))
    ) {
      return null;
    }
    return convention;
  }
  const tournament = await ctx.db.get("tournaments", owner.tournamentId);
  if (
    !tournament ||
    tournament.format === "registration only" ||
    tournament.lifecycle !== "completed" ||
    (tournament.entryFeeCents ?? 0) <= 0
  ) {
    return null;
  }
  return tournament;
}

// The blocked-payout reason for unsettled refunds, or null when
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
  reason: string,
) {
  const payout = await ctx.db.get("eventPayouts", row.payoutId);
  if (!payout) {
    return;
  }
  const now = Date.now();
  // Reverse the contribution captured at enumeration, even if the
  // original order has disappeared. A missing charge counted for zero.
  const totals = {
    totalEntryCents: payout.totalEntryCents - row.entryFeeCents,
    absorbedFeeCents: payout.absorbedFeeCents,
    remainingDeductionCents:
      payout.remainingDeductionCents + (row.entryFeeCents - row.amountCents),
  };
  await ctx.db.patch("eventPayouts", payout._id, {
    totalEntryCents: totals.totalEntryCents,
    remainingDeductionCents: totals.remainingDeductionCents,
    netCents: payoutNetCents(totals),
    updatedAt: now,
  });
  await ctx.db.patch("payoutTransfers", row._id, {
    status: "excluded",
    amountCents: 0,
    lastError: reason,
    updatedAt: now,
  });
  // An exclusion can remove the last payable order before the send stage
  // completes. Recheck all obligations before releasing the hold.
  if (totals.totalEntryCents === 0) {
    await syncOrganizationPaymentHold(ctx, parseMoneyRowOwner(payout));
  }
}

// This sender claims one row at a time. Only that row can be in flight.
// Exclude other unpaid rows immediately so the next claim can absorb
// their fees. An unknown outcome always requires reconciliation.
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
    row.status === "sending" ||
    row.status === "excluded" ||
    row.outcomeUnknown
  ) {
    return;
  }
  const reason = transferIneligibility(order);
  if (!reason) {
    return;
  }
  await excludeTransferRow(ctx, row, reason);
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

    // Captures normally finish within seconds of the start. One that is still
    // being retried holds the payout, and resolves without the organizer.
    if (await hasOpenCardHold(ctx, owner)) {
      await ctx.scheduler.runAfter(
        CARD_HOLD_RECHECK_MS,
        internal.payments.payouts.startPayoutSweep,
        args,
      );
      return null;
    }

    // The payout must not race an in-flight refund's amount out from under
    // it; a blocked payout is retried once refunds settle. A refund whose
    // outcome is unknown (needs_attention) blocks too, but with a reason
    // naming it: its order is still "paid" and would be paid out while
    // Stripe may already have returned the player's money, so Stripe's
    // record (a manual checkRefundStatus, or the refund.updated webhook)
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
    const payout = await ctx.db.get("eventPayouts", args.payoutId);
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
    await ctx.db.patch("eventPayouts", payout._id, {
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
    const payout = await ctx.db.get("eventPayouts", args.payoutId);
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
          organizationId: payout.organizationId,
          payoutId: payout._id,
          ...moneyRowOwnerColumns(owner),
          orderId: order._id,
          stripeChargeId: "",
          entryFeeCents: 0,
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
        organizationId: payout.organizationId,
        payoutId: payout._id,
        ...moneyRowOwnerColumns(owner),
        orderId: order._id,
        stripeChargeId: order.stripeChargeId,
        entryFeeCents: entryCents,
        amountCents,
        status: amountCents > 0 ? "queued" : "skipped",
        attemptCount: 0,
        updatedAt: now,
      });
    }

    await ctx.db.patch("eventPayouts", payout._id, {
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
    if (isDone) {
      await scheduleSendBatch(ctx, payout, 0);
    } else {
      await ctx.scheduler.runAfter(
        0,
        internal.payments.payouts.enumeratePayoutBatch,
        { payoutId: payout._id },
      );
    }
    return null;
  },
});

// Schedules the payout's next send batch, and in the same transaction the
// guard that looks in on it (guardSendBatch) — the one way a batch is ever
// scheduled, so no batch runs unobserved. Each batch takes the next
// sendEpoch; a batch, guard or recording carrying an older one stands down,
// so exactly one send chain is live per payout however retries, guards and
// late results interleave.
async function scheduleSendBatch(
  ctx: MutationCtx,
  payout: Doc<"eventPayouts">,
  delayMs: number,
  patch: Partial<Pick<Doc<"eventPayouts">, "sendInterruptions">> = {},
) {
  const sendEpoch = (payout.sendEpoch ?? 0) + 1;
  await ctx.db.patch("eventPayouts", payout._id, {
    ...patch,
    sendEpoch,
    updatedAt: Date.now(),
  });
  const executionId = await ctx.scheduler.runAfter(
    delayMs,
    internal.payments.payouts.sendTransfers,
    { payoutId: payout._id, sendEpoch },
  );
  await ctx.scheduler.runAfter(
    delayMs + SEND_GUARD_DELAY_MS,
    internal.payments.payouts.guardSendBatch,
    { payoutId: payout._id, sendEpoch, executionId },
  );
}

// The payout in its send stage at exactly this batch, or null when the
// batch has been superseded (a later batch, a retry) or the stage is over.
async function liveSendingPayout(
  ctx: MutationCtx,
  payoutId: Id<"eventPayouts">,
  sendEpoch: number,
) {
  const payout = await ctx.db.get("eventPayouts", payoutId);
  return payout?.status === "sending" && payout.sendEpoch === sendEpoch
    ? payout
    : null;
}

// A send batch that ended without finishing — it died mid-batch (the guard
// found its execution over) or could not confirm the account (the
// capability lookup threw). Every row it had claimed may or may not have
// reached Stripe, so each becomes a failed attempt whose outcome is
// unknown: retried later only under its own idempotency key, never a fresh
// one. The chain resumes after a delay, or after too many interruptions in
// a row the payout blocks for a manual retry with the last diagnostic.
async function interruptSendBatch(
  ctx: MutationCtx,
  payout: Doc<"eventPayouts">,
  error: string,
) {
  const now = Date.now();
  const claimed = await ctx.db
    .query("payoutTransfers")
    .withIndex("by_payoutId_and_status", (q) =>
      q.eq("payoutId", payout._id).eq("status", "sending"),
    )
    .take(SEND_BATCH);
  for (const row of claimed) {
    await ctx.db.patch("payoutTransfers", row._id, {
      status: "failed",
      attemptCount: row.attemptCount + 1,
      outcomeUnknown: true,
      lastError: error,
      updatedAt: now,
    });
  }
  const sendInterruptions = (payout.sendInterruptions ?? 0) + 1;
  if (sendInterruptions >= MAX_SEND_INTERRUPTIONS) {
    await ctx.db.patch("eventPayouts", payout._id, {
      status: "blocked",
      error,
      sendInterruptions,
      // Retires the batch's guard and any late recording's continuation.
      sendEpoch: (payout.sendEpoch ?? 0) + 1,
      updatedAt: now,
    });
    return;
  }
  await scheduleSendBatch(ctx, payout, RETRY_DELAY_MS, { sendInterruptions });
}

// Settles the send stage once no row is queued: failed rows with attempts
// left go round again after a delay; otherwise the payout completes, fails
// (a transfer exhausted its retries) or blocks (a transfer's outcome could
// not be confirmed, which only Stripe's record or a person can settle).
async function finishSendStage(ctx: MutationCtx, payout: Doc<"eventPayouts">) {
  // Lowest attempt counts first, so an exhausted page can never hide
  // eligible work. Requeued rows leave the range until their next failure.
  const failed = await ctx.db
    .query("payoutTransfers")
    .withIndex("by_payoutId_and_status_and_attemptCount", (q) =>
      q.eq("payoutId", payout._id).eq("status", "failed"),
    )
    .take(512);
  const retriable = failed.filter(
    (row) => row.attemptCount < MAX_TRANSFER_ATTEMPTS,
  );
  const now = Date.now();

  if (retriable.length > 0) {
    for (const row of retriable) {
      await ctx.db.patch("payoutTransfers", row._id, {
        status: "queued",
        updatedAt: now,
      });
    }
    await scheduleSendBatch(ctx, payout, RETRY_DELAY_MS);
    return;
  }

  const unresolved = await ctx.db
    .query("payoutTransfers")
    .withIndex("by_payoutId_and_status", (q) =>
      q.eq("payoutId", payout._id).eq("status", "needs_attention"),
    )
    .first();
  if (unresolved) {
    await ctx.db.patch("eventPayouts", payout._id, {
      status: "blocked",
      error: UNRESOLVED_TRANSFER_ERROR,
      updatedAt: now,
    });
    return;
  }

  if (failed.length > 0) {
    await ctx.db.patch("eventPayouts", payout._id, {
      status: "failed",
      error: failed[0]!.lastError ?? "Transfer failed",
      updatedAt: now,
    });
    await logEventPayoutAudit(ctx, {
      owner: payout,
      event: { type: "payout_failed" },
    });
    return;
  }

  await ctx.db.patch("eventPayouts", payout._id, {
    status: "completed",
    error: undefined,
    updatedAt: now,
  });
  await syncOrganizationPaymentHold(ctx, parseMoneyRowOwner(payout));
  if (payout.netCents > 0) {
    await logEventPayoutAudit(ctx, {
      owner: payout,
      event: { type: "payout_sent", netCents: payout.netCents },
    });
  }
}

export const beginSendBatch = internalMutation({
  args: { payoutId: v.id("eventPayouts"), sendEpoch: v.number() },
  handler: async (ctx, args) => {
    const payout = await liveSendingPayout(ctx, args.payoutId, args.sendEpoch);
    return payout ? { stripeAccountId: payout.stripeAccountId } : null;
  },
});

// Claim one row immediately before its Stripe call. The remaining rows
// stay queued until their turn, so disputes and interruptions between
// calls cannot turn an untouched row into an uncertain payment.
export const claimTransferForDispatch = internalMutation({
  args: { payoutId: v.id("eventPayouts"), sendEpoch: v.number() },
  handler: async (ctx, args) => {
    const payout = await liveSendingPayout(ctx, args.payoutId, args.sendEpoch);
    if (!payout) {
      return null;
    }
    // The owner can retry a blocked payout after reinstatement.
    const organization = await ctx.db.get(
      "organizations",
      payout.organizationId,
    );
    if (organization?.suspensionReason !== undefined) {
      await ctx.db.patch("eventPayouts", payout._id, {
        status: "blocked",
        error: "The organization is suspended",
        sendEpoch: args.sendEpoch + 1,
        updatedAt: Date.now(),
      });
      return null;
    }
    const row = await ctx.db
      .query("payoutTransfers")
      .withIndex("by_payoutId_and_status", (q) =>
        q.eq("payoutId", args.payoutId).eq("status", "queued"),
      )
      .first();
    if (!row) {
      return null;
    }
    const order = await ctx.db.get("paymentOrders", row.orderId);
    const reason = transferIneligibility(order);
    if (reason && !row.outcomeUnknown) {
      await excludeTransferRow(ctx, row, reason);
      return { mode: "skip" as const };
    }

    const now = Date.now();
    // Only an unattempted or definitively refused row can take a returned
    // fee. Its persisted amount only decreases, so each new amount names
    // a fresh key. An uncertain transfer keeps its exact parameters.
    const deduction = row.outcomeUnknown
      ? 0
      : Math.min(payout.remainingDeductionCents, row.amountCents);
    const amountCents = row.amountCents - deduction;
    if (deduction > 0) {
      const remainingDeductionCents =
        payout.remainingDeductionCents - deduction;
      await ctx.db.patch("eventPayouts", payout._id, {
        remainingDeductionCents,
        netCents: payoutNetCents({ ...payout, remainingDeductionCents }),
        updatedAt: now,
      });
    }
    if (amountCents === 0) {
      await ctx.db.patch("payoutTransfers", row._id, {
        amountCents,
        status: "skipped",
        updatedAt: now,
      });
      return { mode: "skip" as const };
    }

    const windowClosed =
      row.firstRequestAt !== undefined &&
      now - row.firstRequestAt > TRANSFER_REPLAY_WINDOW_MS;
    // A replay could create a new transfer if the first call never arrived.
    // A disputed charge or a pending deduction requires a lookup even
    // inside the window, as the original amount may no longer be payable.
    const mode =
      row.outcomeUnknown &&
      (row.reconcileOnly ||
        reason ||
        windowClosed ||
        payout.remainingDeductionCents > 0)
        ? ("reconcile" as const)
        : ("send" as const);
    await ctx.db.patch("payoutTransfers", row._id, {
      status: "sending",
      amountCents,
      reconcileOnly: mode === "reconcile",
      firstRequestAt:
        mode === "send" &&
        (deduction > 0 || row.firstRequestAt === undefined || windowClosed)
          ? now
          : row.firstRequestAt,
      updatedAt: now,
    });
    return {
      transferRowId: row._id,
      orderId: row.orderId,
      stripeChargeId: row.stripeChargeId,
      amountCents,
      mode,
    };
  },
});

// Stripe holds a transfer for the row: the row is sent, whatever any other
// path made of it meanwhile — a success is Stripe's record, and recording
// it is what keeps the row from ever being sent again. Only a row already
// settled (sent, skipped or excluded) is left alone.
export const recordTransferSent = internalMutation({
  args: {
    transferRowId: v.id("payoutTransfers"),
    stripeTransferId: v.string(),
  },
  handler: async (ctx, args) => {
    const row = await ctx.db.get("payoutTransfers", args.transferRowId);
    if (
      !row ||
      row.status === "sent" ||
      row.status === "skipped" ||
      row.status === "excluded"
    ) {
      return null;
    }
    await ctx.db.patch("payoutTransfers", row._id, {
      status: "sent",
      stripeTransferId: args.stripeTransferId,
      lastError: undefined,
      updatedAt: Date.now(),
    });
    return null;
  },
});

// A thrown create or lookup for a claimed row: one failed attempt. A
// definitive rejection (stripe/errors.ts) proves this request created
// nothing; anything else leaves the outcome unknown, and the row keeps
// that mark for good (a later rejection proves nothing about an earlier
// request).
export const recordTransferFailure = internalMutation({
  args: {
    transferRowId: v.id("payoutTransfers"),
    errorMessage: v.string(),
    definitive: v.boolean(),
  },
  handler: async (ctx, args) => {
    const row = await ctx.db.get("payoutTransfers", args.transferRowId);
    if (!row || row.status !== "sending") {
      return null;
    }
    // A dispute can commit after the claim but before Stripe refuses
    // the request. Return the fee in this transaction so the next claim
    // sees it. A refusal cannot settle an earlier unknown outcome.
    if (args.definitive && !row.outcomeUnknown) {
      const reason = transferIneligibility(
        await ctx.db.get("paymentOrders", row.orderId),
      );
      if (reason) {
        await excludeTransferRow(ctx, row, reason);
        return null;
      }
    }
    await ctx.db.patch("payoutTransfers", row._id, {
      status: "failed",
      attemptCount: row.attemptCount + 1,
      outcomeUnknown: row.outcomeUnknown === true || !args.definitive,
      lastError: args.errorMessage,
      updatedAt: Date.now(),
    });
    return null;
  },
});

// A reconciled row Stripe's record does not settle (no stamped transfer,
// or one that does not match the row): parked. Nothing automatic sends it
// again; a manual retry only looks it up again.
export const recordTransferUnresolved = internalMutation({
  args: { transferRowId: v.id("payoutTransfers"), diagnostic: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db.get("payoutTransfers", args.transferRowId);
    if (!row || row.status !== "sending") {
      return null;
    }
    await ctx.db.patch("payoutTransfers", row._id, {
      status: "needs_attention",
      lastError: args.diagnostic,
      updatedAt: Date.now(),
    });
    return null;
  },
});

// Called between batches, when no row is in flight. Retry preparation
// requeues uncertain transfers, but may leave only sent, skipped or
// excluded rows. An empty queue needs no account capability check.
async function advanceSendStage(ctx: MutationCtx, payout: Doc<"eventPayouts">) {
  const moreQueued = await ctx.db
    .query("payoutTransfers")
    .withIndex("by_payoutId_and_status", (q) =>
      q.eq("payoutId", payout._id).eq("status", "queued"),
    )
    .first();
  if (moreQueued) {
    await scheduleSendBatch(ctx, payout, 0);
  } else {
    await finishSendStage(ctx, payout);
  }
}

export const finishSendBatch = internalMutation({
  args: { payoutId: v.id("eventPayouts"), sendEpoch: v.number() },
  handler: async (ctx, args) => {
    const payout = await liveSendingPayout(ctx, args.payoutId, args.sendEpoch);
    if (!payout) {
      return null;
    }
    if (payout.sendInterruptions) {
      await ctx.db.patch("eventPayouts", payout._id, { sendInterruptions: 0 });
    }
    await advanceSendStage(ctx, payout);
    return null;
  },
});

// The batch could not run (its capability lookup threw): an interruption,
// retried after a delay with nothing sent.
export const recordSendBatchInterrupted = internalMutation({
  args: {
    payoutId: v.id("eventPayouts"),
    sendEpoch: v.number(),
    error: v.string(),
  },
  handler: async (ctx, args) => {
    const payout = await liveSendingPayout(ctx, args.payoutId, args.sendEpoch);
    if (payout) {
      await interruptSendBatch(ctx, payout, args.error);
    }
    return null;
  },
});

export const markPayoutBlocked = internalMutation({
  args: {
    payoutId: v.id("eventPayouts"),
    sendEpoch: v.number(),
    error: v.string(),
  },
  handler: async (ctx, args) => {
    const payout = await liveSendingPayout(ctx, args.payoutId, args.sendEpoch);
    if (!payout) {
      return null;
    }
    await ctx.db.patch("eventPayouts", args.payoutId, {
      status: "blocked",
      error: args.error,
      sendEpoch: args.sendEpoch + 1,
      updatedAt: Date.now(),
    });
    return null;
  },
});

// The guard scheduled beside every send batch (scheduleSendBatch): closes
// the gap the batch's own recordings cannot — a batch that died (a crash,
// the action time limit) leaves the payout "sending" with nothing
// scheduled to move it. It stands down once the payout has moved past the
// batch (a later epoch, or the stage is over). While the batch is still
// queued or running it looks again later; once the scheduler shows it
// ended (or no longer holds its record), the batch counts as interrupted.
// The guard never sends a transfer itself.
export const guardSendBatch = internalMutation({
  args: {
    payoutId: v.id("eventPayouts"),
    sendEpoch: v.number(),
    executionId: v.id("_scheduled_functions"),
    preparingRetry: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const payout = await liveSendingPayout(ctx, args.payoutId, args.sendEpoch);
    if (!payout) {
      return null;
    }
    const execution = await ctx.db.system.get(
      "_scheduled_functions",
      args.executionId,
    );
    if (
      execution?.state.kind === "pending" ||
      execution?.state.kind === "inProgress"
    ) {
      await ctx.scheduler.runAfter(
        SEND_GUARD_DELAY_MS,
        internal.payments.payouts.guardSendBatch,
        args,
      );
      return null;
    }
    if (args.preparingRetry) {
      // A completed preparation page always advances the epoch. If it
      // died, require a fresh scan instead of dispatching a partial queue.
      await ctx.db.patch("eventPayouts", payout._id, {
        status: "blocked",
        error:
          "Payout preparation was interrupted. Retry to check all transfers before sending.",
        sendEpoch: args.sendEpoch + 1,
        updatedAt: Date.now(),
      });
      return null;
    }
    await interruptSendBatch(ctx, payout, INTERRUPTED_SEND_ERROR);
    return null;
  },
});

// One bounded send batch: re-checks the live capability, claims up to
// SEND_BATCH rows, and makes one Stripe call per row — a create under the
// row's idempotency key, or (after a dispute or the replay window)
// a lookup of the transfer stamped with it. Each row's result is
// recorded on its own; finishSendBatch then hands off to the next batch.
// A batch that dies anywhere in between is picked up by its guard.
export const sendTransfers = internalAction({
  args: { payoutId: v.id("eventPayouts"), sendEpoch: v.number() },
  handler: async (ctx, args) => {
    const begin: { stripeAccountId: string } | null = await ctx.runMutation(
      internal.payments.payouts.beginSendBatch,
      args,
    );
    if (!begin) {
      return null;
    }

    const gateway = getStripeGateway(requireStripeSecretKey());
    // Money movement never trusts the snapshot: the live capability decides.
    let capability: string;
    try {
      capability = await gateway.retrieveTransfersCapabilityStatus({
        stripeAccountId: begin.stripeAccountId,
      });
    } catch (error) {
      await (ctx.runMutation(
        internal.payments.payouts.recordSendBatchInterrupted,
        {
          ...args,
          error: `Could not confirm the organization's Stripe account can receive payouts: ${errorMessageOf(error)}`,
        },
      ) satisfies Promise<null>);
      return null;
    }
    if (capability !== "active") {
      await (ctx.runMutation(internal.payments.payouts.markPayoutBlocked, {
        ...args,
        error:
          "The organization's Stripe account is not ready to receive payouts",
      }) satisfies Promise<null>);
      return null;
    }

    for (let index = 0; index < SEND_BATCH; index++) {
      const row:
        | {
            transferRowId: Id<"payoutTransfers">;
            orderId: Id<"paymentOrders">;
            stripeChargeId: string;
            amountCents: number;
            mode: "send" | "reconcile";
          }
        | { mode: "skip" }
        | null = await ctx.runMutation(
        internal.payments.payouts.claimTransferForDispatch,
        args,
      );
      if (!row) {
        break;
      }
      if (row.mode === "skip") {
        continue;
      }
      const transferGroup = orderTransferGroup(row.orderId);
      let stripeTransferId: string;
      try {
        if (row.mode === "reconcile") {
          const found = await gateway.findTransferForRow({
            transferGroup,
            transferRowId: row.transferRowId,
          });
          if (
            !found ||
            found.amountCents !== row.amountCents ||
            found.destinationAccountId !== begin.stripeAccountId
          ) {
            await (ctx.runMutation(
              internal.payments.payouts.recordTransferUnresolved,
              {
                transferRowId: row.transferRowId,
                diagnostic: found
                  ? "Stripe holds a transfer stamped with this row that does not match it"
                  : "An earlier request's outcome is unknown and Stripe holds no transfer stamped with this row",
              },
            ) satisfies Promise<null>);
            continue;
          }
          stripeTransferId = found.stripeTransferId;
        } else {
          ({ stripeTransferId } = await gateway.createTransfer({
            destinationAccountId: begin.stripeAccountId,
            amountCents: row.amountCents,
            sourceChargeId: row.stripeChargeId,
            transferGroup,
            transferRowId: row.transferRowId,
            idempotencyKey: `transfer:${row.transferRowId}:${row.amountCents}`,
          }));
        }
      } catch (error) {
        await (ctx.runMutation(
          internal.payments.payouts.recordTransferFailure,
          {
            transferRowId: row.transferRowId,
            errorMessage: errorMessageOf(error),
            definitive: isDefinitiveStripeFailure(error),
          },
        ) satisfies Promise<null>);
        continue;
      }
      // Outside the try: a recording that fails here must not read as a
      // failed transfer. The batch dies instead, and its guard treats the
      // row's outcome as unknown — a replay under the same key returns this
      // very transfer.
      await (ctx.runMutation(internal.payments.payouts.recordTransferSent, {
        transferRowId: row.transferRowId,
        stripeTransferId,
      }) satisfies Promise<null>);
    }

    await (ctx.runMutation(
      internal.payments.payouts.finishSendBatch,
      args,
    ) satisfies Promise<null>);
    return null;
  },
});

// Shapes a payout row into the organizer-facing summary.
function payoutSummary(
  payout: Doc<"eventPayouts">,
): NonNullable<Infer<typeof payoutSummaryValidator>> {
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
  returns: payoutSummaryValidator,
  handler: async (ctx, args) => {
    await requireEventPaymentsPermission(ctx, { kind: "tournament", ...args });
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
  returns: payoutSummaryValidator,
  handler: async (ctx, args) => {
    await requireEventPaymentsPermission(ctx, { kind: "convention", ...args });
    const payout = await ctx.db
      .query("eventPayouts")
      .withIndex("by_conventionId", (q) =>
        q.eq("conventionId", args.conventionId),
      )
      .unique();
    return payout ? payoutSummary(payout) : null;
  },
});

// Owner or Admin retry for a blocked or failed payout: an early block
// (no transfer rows yet) restarts the sweep from scratch, a send-stage
// block/failure re-queues the failed and unresolved rows with a fresh
// attempt budget and resumes sending. A re-queued row whose earlier
// outcome is unknown is still only replayed under its own key inside the
// replay window, and only looked up after it (claimTransferForDispatch). Takes
// exactly one of the owner pair.
export const retryPayout = action({
  args: moneyRowOwnerArgs,
  returns: v.null(),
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
    await requireEventPaymentsPermission(ctx, owner);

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
      await ctx.db.delete("eventPayouts", payout._id);
      await ctx.scheduler.runAfter(
        0,
        internal.payments.payouts.startPayoutSweep,
        moneyRowOwnerColumns(owner),
      );
      return null;
    }

    // Retire the previous sender and its guard before preparing any rows.
    const sendEpoch = (payout.sendEpoch ?? 0) + 1;
    await ctx.db.patch("eventPayouts", payout._id, {
      status: "sending",
      error: undefined,
      sendEpoch,
      sendInterruptions: 0,
      updatedAt: now,
    });
    await prepareRetryBatch(ctx, {
      payoutId: payout._id,
      sendEpoch,
      cursor: null,
    });
    return null;
  },
});

// A capability block can leave previously parked rows queued. An operator
// can then confirm that a disputed transfer never happened. Requeue first,
// then check the entire queue so even the earliest row can absorb its fee.
const RETRY_PREPARATION_BATCH = 64;

async function scheduleRetryPage(
  ctx: MutationCtx,
  payoutId: Id<"eventPayouts">,
  sendEpoch: number,
  cursor: string | null,
) {
  await ctx.db.patch("eventPayouts", payoutId, {
    sendEpoch,
    updatedAt: Date.now(),
  });
  const executionId = await ctx.scheduler.runAfter(
    0,
    internal.payments.payouts.continuePayoutRetry,
    { payoutId, sendEpoch, cursor },
  );
  await ctx.scheduler.runAfter(
    SEND_GUARD_DELAY_MS,
    internal.payments.payouts.guardSendBatch,
    {
      payoutId,
      sendEpoch,
      executionId,
      preparingRetry: true,
    },
  );
}

async function prepareRetryBatch(
  ctx: MutationCtx,
  args: {
    payoutId: Id<"eventPayouts">;
    sendEpoch: number;
    cursor: string | null;
  },
): Promise<null> {
  const payout = await liveSendingPayout(ctx, args.payoutId, args.sendEpoch);
  if (!payout) {
    return null;
  }
  if (args.cursor === null) {
    // These rows leave their old index range as they move to queued.
    // No sender can add new failures until preparation is complete.
    for (const status of ["failed", "needs_attention"] as const) {
      const rows = await ctx.db
        .query("payoutTransfers")
        .withIndex("by_payoutId_and_status", (q) =>
          q.eq("payoutId", payout._id).eq("status", status),
        )
        .take(RETRY_PREPARATION_BATCH);
      for (const row of rows) {
        await ctx.db.patch("payoutTransfers", row._id, {
          status: "queued",
          attemptCount: 0,
          updatedAt: Date.now(),
        });
      }
      if (rows.length === RETRY_PREPARATION_BATCH) {
        await scheduleRetryPage(ctx, payout._id, args.sendEpoch + 1, null);
        return null;
      }
    }
  }

  // Eligible rows stay queued, so advance with a cursor. Preserve all
  // uncertain outcomes for the sender's replay or lookup decision.
  const { page, isDone, continueCursor } = await ctx.db
    .query("payoutTransfers")
    .withIndex("by_payoutId_and_status", (q) =>
      q.eq("payoutId", payout._id).eq("status", "queued"),
    )
    .paginate({ numItems: RETRY_PREPARATION_BATCH, cursor: args.cursor });
  for (const row of page) {
    if (row.outcomeUnknown) continue;
    const reason = transferIneligibility(
      await ctx.db.get("paymentOrders", row.orderId),
    );
    if (reason) await excludeTransferRow(ctx, row, reason);
  }
  if (isDone) {
    // Exclusions on this page may have changed the final audit amount.
    await advanceSendStage(
      ctx,
      (await ctx.db.get("eventPayouts", payout._id))!,
    );
  } else {
    await scheduleRetryPage(
      ctx,
      payout._id,
      args.sendEpoch + 1,
      continueCursor,
    );
  }
  return null;
}

export const continuePayoutRetry = internalMutation({
  args: {
    payoutId: v.id("eventPayouts"),
    sendEpoch: v.number(),
    cursor: v.union(v.string(), v.null()),
  },
  handler: prepareRetryBatch,
});
