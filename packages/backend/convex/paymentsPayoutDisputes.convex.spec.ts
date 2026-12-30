/// <reference types="vite/client" />
import Stripe from "stripe";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  cancelRegistrationAsPlayer,
  organizerIdentity,
  playerIdentity,
  seedOrganizer,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";
import type { TestConvex } from "convex-test";
import type schema from "./schema";

// Disputes against a payout that has already enumerated its transfer rows:
// a charge disputed after its row was written must not be transferred,
// whether the dispute lands while the payout is blocked, between the send
// action's batch read and the row's dispatch, or on a deduction-carrying
// row. The whole scheduled chain runs under convex-test's scheduler with the
// gateway mocked.

const gatewayState = vi.hoisted(() => ({
  transfers: [] as Array<{
    destinationAccountId: string;
    amountCents: number;
    sourceChargeId: string;
    idempotencyKey: string;
  }>,
  refunds: [] as Array<{ chargeId: string; amountCents: number }>,
  nextSessionNumber: 1,
  capabilityStatus: "active" as string,
  failTransfers: false,
  beforeRefusal: null as (() => Promise<void>) | null,
  refusedKeys: new Set<string>(),
  // Runs after each successful mock transfer: lets a test land a webhook
  // while the send action is mid-batch.
  afterTransfer: null as (() => Promise<void>) | null,
}));

vi.mock("./stripe/config", async (importOriginal) => {
  const original = await importOriginal<typeof import("./stripe/config")>();
  return {
    ...original,
    requireStripeSecretKey: () => "rk_test_fake",
    requireWebAppOrigin: () => "https://app.test",
    isStripeConfigured: () => true,
  };
});

vi.mock("./stripe/client", () => ({
  getStripeGateway: () => ({
    createCheckoutSession: async () => {
      const sessionId = `cs_test_${gatewayState.nextSessionNumber++}`;
      return { sessionId, url: `https://checkout.stripe.test/${sessionId}` };
    },
    expireCheckoutSession: async () => {},
    retrieveCheckoutSessionStatus: async () => "expired" as const,
    createRefund: async (args: { chargeId: string; amountCents: number }) => {
      gatewayState.refunds.push(args);
      return {
        stripeRefundId: `re_test_${gatewayState.refunds.length}`,
        status: "succeeded" as const,
      };
    },
    findTransferForRow: async () => null,
    findRefundForRow: async () => null,
    retrieveTransfersCapabilityStatus: async () =>
      gatewayState.capabilityStatus,
    createTransfer: async (args: {
      destinationAccountId: string;
      amountCents: number;
      sourceChargeId: string;
      idempotencyKey: string;
    }) => {
      if (gatewayState.failTransfers) {
        gatewayState.refusedKeys.add(args.idempotencyKey);
        const beforeRefusal = gatewayState.beforeRefusal;
        gatewayState.beforeRefusal = null;
        await beforeRefusal?.();
        throw new Stripe.errors.StripeInvalidRequestError({
          type: "invalid_request_error",
          message: "Transfer refused",
        });
      }
      gatewayState.transfers.push(args);
      const hook = gatewayState.afterTransfer;
      gatewayState.afterTransfer = null;
      await hook?.();
      return { stripeTransferId: `tr_test_${gatewayState.transfers.length}` };
    },
  }),
}));

beforeEach(() => {
  gatewayState.transfers = [];
  gatewayState.refunds = [];
  gatewayState.nextSessionNumber = 1;
  gatewayState.capabilityStatus = "active";
  gatewayState.refusedKeys.clear();
  gatewayState.beforeRefusal = null;
  gatewayState.failTransfers = false;
  gatewayState.afterTransfer = null;
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

const START_DATE = Date.UTC(2027, 5, 12, 17, 0, 0);
const BLOCKED_ERROR =
  "The organization's Stripe account is not ready to receive payouts";

async function insertStripeAccount(
  t: TestConvex<typeof schema>,
  organizationId: Id<"organizations">,
) {
  await t.run(async (ctx) => {
    const membership = await ctx.db
      .query("organizationMemberships")
      .withIndex("by_organizationId", (q) =>
        q.eq("organizationId", organizationId),
      )
      .first();
    const now = Date.now();
    await ctx.db.insert("organizationStripeAccounts", {
      organizationId,
      stripeAccountId: "acct_test_ready",
      country: "us",
      transfersCapabilityStatus: "active",
      payoutsReady: true,
      lastSyncedAt: now,
      createdBy: membership!.userId,
      updatedAt: now,
    });
  });
}

async function seedPaidTournament(
  t: TestConvex<typeof schema>,
  organizationId: Id<"organizations">,
  playerCapacity = 16,
) {
  const asOwner = t.withIdentity(organizerIdentity);
  await insertStripeAccount(t, organizationId);
  const tournamentId = await asOwner.mutation(
    api.tournaments.lifecycle.createTournamentWithPhases,
    {
      organizationId,
      name: "Dispute Cup",
      startDate: START_DATE,
      playerCapacity,
      format: "modern",
      isTestEvent: false,
      phases: [{ phaseOrder: 1, phaseRoundMode: "dynamic" }],
    },
  );
  await asOwner.mutation(api.tournaments.lifecycle.updateTournamentSetup, {
    tournamentId,
    entryFeeCents: 2000,
  });
  await asOwner.mutation(api.tournaments.lifecycle.publishTournament, {
    tournamentId,
  });
  return tournamentId;
}

async function insertPlayerUser(t: TestConvex<typeof schema>, n: number) {
  await t.run(async (ctx) => {
    await ctx.db.insert("users", {
      tokenIdentifier: playerIdentity(n).tokenIdentifier,
      publicCode: 100 + n,
      email: playerIdentity(n).email,
      name: playerIdentity(n).name,
      updatedAt: Date.now(),
    });
  });
}

async function payAsPlayer(
  t: TestConvex<typeof schema>,
  tournamentId: Id<"tournaments">,
  n: number,
) {
  await insertPlayerUser(t, n);
  await t
    .withIdentity(playerIdentity(n))
    .action(api.payments.checkout.createEntryCheckout, { tournamentId });
  const order = await t.run(async (ctx) => {
    const orders = await ctx.db
      .query("paymentOrders")
      .withIndex("by_tournamentId_and_status_and_offerGeneration", (q) =>
        q.eq("tournamentId", tournamentId).eq("status", "awaiting_payment"),
      )
      .take(16);
    orders.sort((a, b) => b._creationTime - a._creationTime);
    return orders[0]!;
  });
  await t.mutation(internal.payments.webhooks.handleCheckoutCompleted, {
    stripeEventId: `evt_p${n}`,
    orderId: order._id,
    sessionId: order.stripeCheckoutSessionId!,
    stripePaymentIntentId: `pi_p${n}`,
    stripeChargeId: `ch_p${n}`,
  });
  return order._id;
}

async function markCompleted(
  t: TestConvex<typeof schema>,
  tournamentId: Id<"tournaments">,
) {
  await t.run(async (ctx) => {
    await ctx.db.patch("tournaments", tournamentId, {
      lifecycle: "completed",
      updatedAt: Date.now(),
    });
  });
}

async function payoutDoc(
  t: TestConvex<typeof schema>,
  tournamentId: Id<"tournaments">,
): Promise<Doc<"eventPayouts">> {
  return await t.run(
    async (ctx) =>
      (await ctx.db
        .query("eventPayouts")
        .withIndex("by_tournamentId", (q) => q.eq("tournamentId", tournamentId))
        .unique())!,
  );
}

async function transferRow(
  t: TestConvex<typeof schema>,
  orderId: Id<"paymentOrders">,
): Promise<Doc<"payoutTransfers">> {
  return await t.run(
    async (ctx) =>
      (await ctx.db
        .query("payoutTransfers")
        .withIndex("by_orderId", (q) => q.eq("orderId", orderId))
        .unique())!,
  );
}

async function dispute(
  t: TestConvex<typeof schema>,
  stripeChargeId: string,
  stripeEventId = `evt_dispute_${stripeChargeId}`,
) {
  await t.mutation(internal.payments.webhooks.handleDisputeCreated, {
    stripeEventId,
    stripeChargeId,
  });
}

async function drainScheduler(t: TestConvex<typeof schema>) {
  await t.finishAllScheduledFunctions(vi.runAllTimers);
}

// Runs the sweep to a send-stage block: rows enumerated and queued, no money
// moved.
async function blockAtSendStage(
  t: TestConvex<typeof schema>,
  tournamentId: Id<"tournaments">,
) {
  await markCompleted(t, tournamentId);
  gatewayState.capabilityStatus = "restricted";
  await t.mutation(internal.payments.payouts.startPayoutSweep, {
    tournamentId,
  });
  await drainScheduler(t);
  expect(await payoutDoc(t, tournamentId)).toMatchObject({
    status: "blocked",
    error: BLOCKED_ERROR,
  });
  expect(gatewayState.transfers).toHaveLength(0);
}

async function retryAsOwner(
  t: TestConvex<typeof schema>,
  tournamentId: Id<"tournaments">,
) {
  gatewayState.capabilityStatus = "active";
  await t
    .withIdentity(organizerIdentity)
    .action(api.payments.payouts.retryPayout, { tournamentId });
  await drainScheduler(t);
}

test("a charge disputed while its payout is blocked at the send stage is never transferred on retry", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  const orderId = await payAsPlayer(t, tournamentId, 1);

  await blockAtSendStage(t, tournamentId);
  expect(await transferRow(t, orderId)).toMatchObject({
    status: "queued",
    amountCents: 2000,
  });

  await dispute(t, "ch_p1");
  await retryAsOwner(t, tournamentId);

  expect(gatewayState.transfers).toEqual([]);
  expect(await transferRow(t, orderId)).toMatchObject({
    status: "excluded",
    amountCents: 0,
  });
  // A stale result must not change a terminal row while its entry
  // remains excluded from the payout totals.
  const excluded = await transferRow(t, orderId);
  await t.mutation(internal.payments.payouts.recordTransferSent, {
    transferRowId: excluded._id,
    stripeTransferId: "tr_stale",
  });
  expect(await transferRow(t, orderId)).toEqual(excluded);
  expect(await payoutDoc(t, tournamentId)).toMatchObject({
    status: "completed",
    totalEntryCents: 0,
    absorbedFeeCents: 0,
    remainingDeductionCents: 0,
    netCents: 0,
  });
});

test("a missing order cannot leave a phantom payment in the payout totals", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  const orderId = await payAsPlayer(t, tournamentId, 1);
  await blockAtSendStage(t, tournamentId);
  // Simulate a dangling reference on the transfer without deleting an
  // order or breaking its registration's payment status mirror.
  const other = createConvexTest();
  const owner = await seedOrganizer(other);
  const event = await seedPaidTournament(other, owner.organizationId);
  await payAsPlayer(other, event, 1);
  const missingId = await payAsPlayer(other, event, 2);
  const row = await transferRow(t, orderId);
  await t.run(async (ctx) => {
    expect(await ctx.db.get("paymentOrders", missingId)).toBeNull();
    await ctx.db.patch("payoutTransfers", row._id, { orderId: missingId });
  });
  await retryAsOwner(t, tournamentId);
  expect(gatewayState.transfers).toEqual([]);
  expect(await transferRow(t, missingId)).toMatchObject({
    status: "excluded",
    amountCents: 0,
  });
  expect(await payoutDoc(t, tournamentId)).toMatchObject({
    status: "completed",
    totalEntryCents: 0,
    netCents: 0,
  });
});

test("a mid-batch dispute immediately excludes a row still waiting for dispatch", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  await payAsPlayer(t, tournamentId, 1);
  const disputedOrderId = await payAsPlayer(t, tournamentId, 2);
  await markCompleted(t, tournamentId);

  // Both rows are in the action's batch; the dispute for the second charge
  // arrives while the first transfer is being created. Only the first
  // row has been claimed, so the webhook can exclude the second now.
  gatewayState.afterTransfer = async () => {
    await dispute(t, "ch_p2");
    expect((await transferRow(t, disputedOrderId)).status).toBe("excluded");
  };
  await t.mutation(internal.payments.payouts.startPayoutSweep, {
    tournamentId,
  });
  await drainScheduler(t);

  expect(gatewayState.transfers.map((row) => row.sourceChargeId)).toEqual([
    "ch_p1",
  ]);
  expect(await transferRow(t, disputedOrderId)).toMatchObject({
    status: "excluded",
    amountCents: 0,
    lastError: "The charge was disputed before its transfer was sent",
  });
  expect(await payoutDoc(t, tournamentId)).toMatchObject({
    status: "completed",
    totalEntryCents: 2000,
    netCents: 2000,
  });
});

test("an excluded row hands its absorbed-fee deduction to the rows still queued, and duplicate dispute events change nothing", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);

  // Player 1 pays then cancels: the organizer absorbs a 94c refund fee,
  // which enumeration deducts greedily from player 2's row.
  await payAsPlayer(t, tournamentId, 1);
  await cancelRegistrationAsPlayer(
    t.withIdentity(playerIdentity(1)),
    tournamentId,
  );
  const disputedOrderId = await payAsPlayer(t, tournamentId, 2);
  const keptOrderId = await payAsPlayer(t, tournamentId, 3);
  await drainScheduler(t);

  await blockAtSendStage(t, tournamentId);
  expect((await transferRow(t, disputedOrderId)).amountCents).toBe(1906);
  expect((await transferRow(t, keptOrderId)).amountCents).toBe(2000);

  // The entry leaves the totals and its 94c deduction goes back to pending;
  // the net shows only what is applied so far until a claim re-applies it.
  await dispute(t, "ch_p2", "evt_dispute_a");
  const afterExclusion = {
    totalEntryCents: 2000,
    absorbedFeeCents: 94,
    remainingDeductionCents: 94,
    netCents: 2000,
  };
  expect(await payoutDoc(t, tournamentId)).toMatchObject(afterExclusion);

  // A redelivery of the same event, and a second event for the same charge,
  // must not take the entry out of the totals twice.
  await dispute(t, "ch_p2", "evt_dispute_a");
  await dispute(t, "ch_p2", "evt_dispute_b");
  expect(await payoutDoc(t, tournamentId)).toMatchObject(afterExclusion);

  await retryAsOwner(t, tournamentId);

  expect(
    gatewayState.transfers.map((row) => [row.sourceChargeId, row.amountCents]),
  ).toEqual([["ch_p3", 1906]]);
  expect(await transferRow(t, keptOrderId)).toMatchObject({
    status: "sent",
    amountCents: 1906,
  });
  expect(await payoutDoc(t, tournamentId)).toMatchObject({
    status: "completed",
    totalEntryCents: 2000,
    absorbedFeeCents: 94,
    remainingDeductionCents: 0,
    netCents: 1906,
  });
});

test.each(["during", "after"] as const)(
  "a dispute %s a definitive refusal returns the fee before the next eligible transfer",
  async (timing) => {
    const t = createConvexTest();
    const { organizationId } = await seedOrganizer(t);
    const tournamentId = await seedPaidTournament(t, organizationId);
    await payAsPlayer(t, tournamentId, 1);
    await cancelRegistrationAsPlayer(
      t.withIdentity(playerIdentity(1)),
      tournamentId,
    );
    const refusedOrder = await payAsPlayer(t, tournamentId, 2);
    await payAsPlayer(t, tournamentId, 3);
    await payAsPlayer(t, tournamentId, 4);
    await drainScheduler(t);
    await markCompleted(t, tournamentId);

    // The first transfer carries the entire 94-cent fee. Dispute it just
    // before Stripe refuses it, or while the next transfer is in flight.
    gatewayState.failTransfers = true;
    gatewayState.beforeRefusal = async () => {
      gatewayState.failTransfers = false;
      if (timing === "during") {
        await dispute(t, "ch_p2");
      }
    };
    if (timing === "after") {
      gatewayState.afterTransfer = () => dispute(t, "ch_p2");
    }
    await t.mutation(internal.payments.payouts.startPayoutSweep, {
      tournamentId,
    });
    await drainScheduler(t);
    expect(
      gatewayState.transfers.map((row) => [
        row.sourceChargeId,
        row.amountCents,
      ]),
    ).toEqual([
      ["ch_p3", timing === "during" ? 1906 : 2000],
      ["ch_p4", timing === "during" ? 2000 : 1906],
    ]);
    expect((await transferRow(t, refusedOrder)).status).toBe("excluded");
    expect(await payoutDoc(t, tournamentId)).toMatchObject({
      status: "completed",
      totalEntryCents: 4000,
      absorbedFeeCents: 94,
      remainingDeductionCents: 0,
      netCents: 3906,
    });
  },
);

test("a definitively refused transfer can absorb a returned fee on retry with a fresh key", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  await payAsPlayer(t, tournamentId, 1);
  await cancelRegistrationAsPlayer(
    t.withIdentity(playerIdentity(1)),
    tournamentId,
  );
  await payAsPlayer(t, tournamentId, 2);
  await payAsPlayer(t, tournamentId, 3);
  await drainScheduler(t);
  await markCompleted(t, tournamentId);
  gatewayState.failTransfers = true;
  await t.mutation(internal.payments.payouts.startPayoutSweep, {
    tournamentId,
  });
  await drainScheduler(t);
  expect((await payoutDoc(t, tournamentId)).status).toBe("failed");
  expect(gatewayState.refusedKeys.size).toBe(2);
  await dispute(t, "ch_p2");
  gatewayState.failTransfers = false;
  await retryAsOwner(t, tournamentId);
  expect(gatewayState.transfers).toHaveLength(1);
  const [sent] = gatewayState.transfers;
  expect(sent).toMatchObject({ sourceChargeId: "ch_p3", amountCents: 1906 });
  expect(gatewayState.refusedKeys.has(sent.idempotencyKey)).toBe(false);
  expect(await payoutDoc(t, tournamentId)).toMatchObject({
    status: "completed",
    totalEntryCents: 2000,
    absorbedFeeCents: 94,
    remainingDeductionCents: 0,
    netCents: 1906,
  });
});

test.each(["direct", "capability blocked"] as const)(
  "owner recovery releases a cleared disputed row's fee before earlier rows send (%s)",
  async (path) => {
    const t = createConvexTest();
    const { organizationId } = await seedOrganizer(t);
    const tournamentId = await seedPaidTournament(t, organizationId);
    await payAsPlayer(t, tournamentId, 1);
    await cancelRegistrationAsPlayer(
      t.withIdentity(playerIdentity(1)),
      tournamentId,
    );
    await payAsPlayer(t, tournamentId, 2);
    const payable = await payAsPlayer(t, tournamentId, 3);
    const uncertain = await payAsPlayer(t, tournamentId, 4);
    await drainScheduler(t);
    await markCompleted(t, tournamentId);

    // The first refusal returns its fee during the second call. The third
    // row absorbs it, but is disputed during a request with a lost response.
    gatewayState.failTransfers = true;
    gatewayState.beforeRefusal = async () => {
      gatewayState.beforeRefusal = async () => {
        await dispute(t, "ch_p2");
        gatewayState.beforeRefusal = async () => {
          await dispute(t, "ch_p4");
          throw new Error("connection lost before transfer creation");
        };
      };
    };
    await t.mutation(internal.payments.payouts.startPayoutSweep, {
      tournamentId,
    });
    await drainScheduler(t);
    expect(await transferRow(t, payable)).toMatchObject({
      status: "failed",
      attemptCount: 5,
      amountCents: 2000,
    });
    const parked = await transferRow(t, uncertain);
    expect(parked).toMatchObject({
      status: "needs_attention",
      outcomeUnknown: true,
      amountCents: 1906,
    });
    expect((await payoutDoc(t, tournamentId)).status).toBe("blocked");
    expect(gatewayState.transfers).toEqual([]);

    if (path === "capability blocked") {
      // A retry before operator clearance moves both rows back to the
      // queue, then the live capability check blocks before the first claim.
      gatewayState.capabilityStatus = "restricted";
      await t
        .withIdentity(organizerIdentity)
        .action(api.payments.payouts.retryPayout, { tournamentId });
      await drainScheduler(t);
      expect(await payoutDoc(t, tournamentId)).toMatchObject({
        status: "blocked",
        error: BLOCKED_ERROR,
      });
      expect((await transferRow(t, payable)).status).toBe("queued");
      expect(await transferRow(t, uncertain)).toMatchObject({
        status: "queued",
        outcomeUnknown: true,
        amountCents: 1906,
      });
      expect(gatewayState.transfers).toEqual([]);
    }

    // The operator confirmed absence in Stripe and cleared the uncertainty.
    // The earlier row must see the returned deduction before it dispatches.
    await t.run(async (ctx) => {
      await ctx.db.patch("payoutTransfers", parked._id, {
        outcomeUnknown: false,
      });
    });
    gatewayState.failTransfers = false;
    await retryAsOwner(t, tournamentId);
    expect(
      gatewayState.transfers.map((row) => [
        row.sourceChargeId,
        row.amountCents,
      ]),
    ).toEqual([["ch_p3", 1906]]);
    expect((await transferRow(t, uncertain)).status).toBe("excluded");
    expect(await payoutDoc(t, tournamentId)).toMatchObject({
      status: "completed",
      totalEntryCents: 2000,
      remainingDeductionCents: 0,
      netCents: 1906,
    });
  },
);

test.each(["failed", "queued"] as const)(
  "a full page of %s rows waits for a later cleared deduction before sending",
  async (status) => {
    const t = createConvexTest();
    const { organizationId } = await seedOrganizer(t);
    const tournamentId = await seedPaidTournament(t, organizationId, 128);
    await payAsPlayer(t, tournamentId, 1);
    await cancelRegistrationAsPlayer(
      t.withIdentity(playerIdentity(1)),
      tournamentId,
    );
    for (let n = 2; n < 66; n++) await payAsPlayer(t, tournamentId, n);
    const last = await payAsPlayer(t, tournamentId, 66);
    await drainScheduler(t);
    await blockAtSendStage(t, tournamentId);
    const payout = await payoutDoc(t, tournamentId);
    const parked = await transferRow(t, last);
    // Simulate a fee reassigned to the last transfer, beyond the first
    // page of eligible rows. Move the deduction without changing the net.
    await t.run(async (ctx) => {
      const rows = await ctx.db
        .query("payoutTransfers")
        .withIndex("by_payoutId_and_status", (q) =>
          q.eq("payoutId", payout._id).eq("status", "queued"),
        )
        .take(65);
      expect(rows).toHaveLength(65);
      for (const row of rows) {
        await ctx.db.patch(
          "payoutTransfers",
          row._id,
          row._id === parked._id
            ? {
                status: status === "queued" ? "queued" : "needs_attention",
                amountCents: 1906,
                outcomeUnknown: true,
                reconcileOnly: true,
              }
            : {
                status,
                amountCents: 2000,
                attemptCount: status === "failed" ? 5 : 0,
                outcomeUnknown: false,
              },
        );
      }
    });
    await dispute(t, "ch_p66");
    await t.run(async (ctx) => {
      await ctx.db.patch("payoutTransfers", parked._id, {
        outcomeUnknown: false,
      });
    });
    await retryAsOwner(t, tournamentId);
    expect(gatewayState.transfers).toHaveLength(64);
    expect(gatewayState.transfers[0]).toMatchObject({
      sourceChargeId: "ch_p2",
      amountCents: 1906,
    });
    expect(await payoutDoc(t, tournamentId)).toMatchObject({
      status: "completed",
      remainingDeductionCents: 0,
      netCents: 64 * 2000 - 94,
    });
  },
);

test("an interrupted retry scan blocks without sending and the next retry starts over", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId, 128);
  for (let n = 1; n <= 65; n++) await payAsPlayer(t, tournamentId, n);
  await blockAtSendStage(t, tournamentId);
  gatewayState.capabilityStatus = "active";
  await t
    .withIdentity(organizerIdentity)
    .mutation(internal.payments.payouts.beginPayoutRetry, { tournamentId });
  await t.run(async (ctx) => {
    const scheduled = await ctx.db.system
      .query("_scheduled_functions")
      .collect();
    const page = scheduled.find(
      (row) =>
        row.name.endsWith("continuePayoutRetry") &&
        row.state.kind === "pending",
    );
    if (!page) throw new Error("Expected a queued retry preparation page");
    await ctx.scheduler.cancel(page._id);
  });
  await drainScheduler(t);
  expect(gatewayState.transfers).toHaveLength(0);
  expect(await payoutDoc(t, tournamentId)).toMatchObject({
    status: "blocked",
    error: expect.stringContaining("preparation was interrupted"),
  });
  await retryAsOwner(t, tournamentId);
  expect(gatewayState.transfers).toHaveLength(65);
  expect((await payoutDoc(t, tournamentId)).status).toBe("completed");
});

test("an uncertain amount stays lookup-only even after another row absorbs the returned fee", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  await payAsPlayer(t, tournamentId, 1);
  await cancelRegistrationAsPlayer(
    t.withIdentity(playerIdentity(1)),
    tournamentId,
  );
  await payAsPlayer(t, tournamentId, 2);
  const uncertainOrder = await payAsPlayer(t, tournamentId, 3);
  await payAsPlayer(t, tournamentId, 4);
  await drainScheduler(t);
  await blockAtSendStage(t, tournamentId);

  // An earlier request for player 3 may already have moved the full $20.
  const uncertain = await transferRow(t, uncertainOrder);
  await t.run(async (ctx) => {
    await ctx.db.patch("payoutTransfers", uncertain._id, {
      status: "failed",
      firstRequestAt: Date.now(),
      outcomeUnknown: true,
    });
  });
  await dispute(t, "ch_p2");
  await retryAsOwner(t, tournamentId);
  expect(await transferRow(t, uncertainOrder)).toMatchObject({
    status: "needs_attention",
    amountCents: 2000,
    reconcileOnly: true,
  });
  expect(await payoutDoc(t, tournamentId)).toMatchObject({
    status: "blocked",
    remainingDeductionCents: 0,
    netCents: 3906,
  });
  await retryAsOwner(t, tournamentId);
  expect((await transferRow(t, uncertainOrder)).status).toBe("needs_attention");
  expect(
    gatewayState.transfers.map((row) => [row.sourceChargeId, row.amountCents]),
  ).toEqual([["ch_p4", 1906]]);
});

test("a dispute while a successful transfer loses its response cannot erase the payment", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  const orderId = await payAsPlayer(t, tournamentId, 1);
  await markCompleted(t, tournamentId);
  gatewayState.afterTransfer = async () => {
    await dispute(t, "ch_p1");
    throw new Error("lost response");
  };
  await t.mutation(internal.payments.payouts.startPayoutSweep, {
    tournamentId,
  });
  await drainScheduler(t);
  expect(gatewayState.transfers).toHaveLength(1);
  expect(await payoutDoc(t, tournamentId)).toMatchObject({
    status: "blocked",
    netCents: 2000,
    totalEntryCents: 2000,
  });
  expect(await transferRow(t, orderId)).toMatchObject({
    amountCents: 2000,
    outcomeUnknown: true,
  });
  await retryAsOwner(t, tournamentId);
  expect(gatewayState.transfers).toHaveLength(1);
  expect((await payoutDoc(t, tournamentId)).status).toBe("blocked");
});

test("a definitively refused transfer disputed before the owner retries is not re-sent", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  const disputedOrderId = await payAsPlayer(t, tournamentId, 1);
  const keptOrderId = await payAsPlayer(t, tournamentId, 2);
  await markCompleted(t, tournamentId);

  gatewayState.failTransfers = true;
  await t.mutation(internal.payments.payouts.startPayoutSweep, {
    tournamentId,
  });
  await drainScheduler(t);
  expect((await payoutDoc(t, tournamentId)).status).toBe("failed");

  await dispute(t, "ch_p1");
  expect((await transferRow(t, disputedOrderId)).status).toBe("excluded");

  gatewayState.failTransfers = false;
  await retryAsOwner(t, tournamentId);

  expect(gatewayState.transfers.map((row) => row.sourceChargeId)).toEqual([
    "ch_p2",
  ]);
  expect((await transferRow(t, keptOrderId)).status).toBe("sent");
  expect(await payoutDoc(t, tournamentId)).toMatchObject({
    status: "completed",
    totalEntryCents: 2000,
    netCents: 2000,
  });
});

test("a dispute after the transfer was sent is recorded on the order and leaves the payout as paid", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  const orderId = await payAsPlayer(t, tournamentId, 1);
  await markCompleted(t, tournamentId);
  await t.mutation(internal.payments.payouts.startPayoutSweep, {
    tournamentId,
  });
  await drainScheduler(t);
  const completed = await payoutDoc(t, tournamentId);
  expect(completed).toMatchObject({ status: "completed", netCents: 2000 });

  await dispute(t, "ch_p1");

  // The money already moved: clawback is a support workflow, so the sent
  // row and the payout's totals stay a true record of what was transferred.
  const order = await t.run(async (ctx) =>
    ctx.db.get("paymentOrders", orderId),
  );
  expect(order!.status).toBe("disputed");
  expect(await transferRow(t, orderId)).toMatchObject({
    status: "sent",
    amountCents: 2000,
  });
  expect(await payoutDoc(t, tournamentId)).toMatchObject({
    status: "completed",
    totalEntryCents: 2000,
    netCents: 2000,
  });
  expect(gatewayState.transfers).toHaveLength(1);
});

test("a zero-amount row disputed after completion leaves the totals and never sends", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  const skippedOrderId = await payAsPlayer(t, tournamentId, 1);
  await payAsPlayer(t, tournamentId, 2);

  // An absorbed fee larger than one entry fee zeroes player 1's row.
  await t.run(async (ctx) => {
    const order = (await ctx.db.get("paymentOrders", skippedOrderId))!;
    await ctx.db.insert("paymentRefunds", {
      organizationId: order.organizationId,
      orderId: skippedOrderId,
      tournamentId,
      registrationId: order.registrationId,
      participantId: order.participantId,
      attemptCount: 0,
      kind: "full",
      reason: "organizer_remove",
      amountCents: 0,
      absorbedFeeCents: 2100,
      status: "succeeded",
      updatedAt: Date.now(),
    });
  });
  await markCompleted(t, tournamentId);
  await t.mutation(internal.payments.payouts.startPayoutSweep, {
    tournamentId,
  });
  await drainScheduler(t);
  expect((await transferRow(t, skippedOrderId)).status).toBe("skipped");
  expect(await payoutDoc(t, tournamentId)).toMatchObject({
    status: "completed",
    totalEntryCents: 4000,
    remainingDeductionCents: 0,
    netCents: 1900,
  });

  await dispute(t, "ch_p1");

  // The disputed entry no longer counts, and the deduction it absorbed is
  // reported as unrecovered; what was actually transferred is unchanged.
  expect((await transferRow(t, skippedOrderId)).status).toBe("excluded");
  expect(await payoutDoc(t, tournamentId)).toMatchObject({
    status: "completed",
    totalEntryCents: 2000,
    absorbedFeeCents: 2100,
    remainingDeductionCents: 2000,
    netCents: 1900,
  });
  expect(gatewayState.transfers.map((row) => row.amountCents)).toEqual([1900]);
});

test("a badge charge disputed while the convention payout is blocked is never transferred on retry", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  await insertStripeAccount(t, organizationId);
  const organizer = t.withIdentity(organizerIdentity);
  const conventionId: Id<"conventions"> = await organizer.mutation(
    api.conventions.lifecycle.createConvention,
    {
      organizationId,
      name: "Disputed Gathering",
      startDate: START_DATE,
      endDate: START_DATE + 2 * 86_400_000,
      playerCapacity: 50,
    },
  );
  const ticketTypes = await organizer.query(
    api.conventions.ticketTypes.listTicketTypesForOrganizer,
    { conventionId, now: Date.now() },
  );
  const ticketTypeId = ticketTypes[0]!._id;
  await organizer.mutation(api.conventions.ticketTypes.updateTicketType, {
    ticketTypeId,
    name: "Weekend badge",
    priceCents: 2000,
  });
  await organizer.mutation(api.conventions.lifecycle.publishConvention, {
    conventionId,
  });

  const orderIds: Array<Id<"paymentOrders">> = [];
  for (const n of [1, 2]) {
    await insertPlayerUser(t, n);
    await t
      .withIdentity(playerIdentity(n))
      .action(api.payments.checkout.createBadgeCheckout, {
        conventionId,
        ticketTypeId,
      });
    const order = await t.run(async (ctx) =>
      (
        await ctx.db
          .query("paymentOrders")
          .withIndex("by_conventionId_and_status", (q) =>
            q.eq("conventionId", conventionId).eq("status", "awaiting_payment"),
          )
          .take(4)
      ).at(-1),
    );
    await t.mutation(internal.payments.webhooks.handleCheckoutCompleted, {
      stripeEventId: `evt_badge_${n}`,
      orderId: order!._id,
      sessionId: order!.stripeCheckoutSessionId!,
      stripePaymentIntentId: `pi_badge_${n}`,
      stripeChargeId: `ch_badge_${n}`,
    });
    orderIds.push(order!._id);
  }

  gatewayState.capabilityStatus = "restricted";
  await organizer.mutation(api.conventions.lifecycle.completeConvention, {
    conventionId,
  });
  await drainScheduler(t);
  const conventionPayout = async () =>
    await organizer.query(api.payments.payouts.getConventionPayout, {
      conventionId,
    });
  expect(await conventionPayout()).toMatchObject({
    status: "blocked",
    error: BLOCKED_ERROR,
    totalEntryCents: 4000,
  });

  await dispute(t, "ch_badge_1");
  expect((await transferRow(t, orderIds[0]!)).status).toBe("excluded");

  gatewayState.capabilityStatus = "active";
  await organizer.action(api.payments.payouts.retryPayout, { conventionId });
  await drainScheduler(t);

  expect(
    gatewayState.transfers.map((row) => [row.sourceChargeId, row.amountCents]),
  ).toEqual([["ch_badge_2", 2000]]);
  expect(await conventionPayout()).toMatchObject({
    status: "completed",
    totalEntryCents: 2000,
    netCents: 2000,
  });
});
