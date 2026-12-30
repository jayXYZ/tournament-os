/// <reference types="vite/client" />
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  cancelRegistrationAsPlayer,
  rawSeed,
  organizerIdentity,
  playOutCurrentRound,
  seedOrganizer,
  specPublicCode,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";
import type { FunctionArgs } from "convex/server";
import type { TestConvex } from "convex-test";
import type schema from "./schema";

// The completion payout sweep: one transfer per paid order minus the greedy
// absorbed-fee deduction, blocked while refunds settle, blocked when the
// live capability is not active, and failed after transfer retries exhaust.
// The whole scheduled chain (enumerate → send → finalize) runs under
// convex-test's scheduler with the gateway mocked.

const gatewayState = vi.hoisted(() => ({
  transfers: [] as Array<{
    destinationAccountId: string;
    amountCents: number;
    sourceChargeId: string;
    transferGroup: string;
  }>,
  refunds: [] as Array<{ chargeId: string; amountCents: number }>,
  nextSessionNumber: 1,
  capabilityStatus: "active" as string,
  // When set, retrieveTransfersCapabilityStatus throws it (a lookup that
  // never reached a verdict), for capabilityFailuresLeft calls.
  capabilityError: null as Error | null,
  capabilityFailuresLeft: 0,
  failTransfers: false,
  // Stripe's idempotency layer: a replayed key returns the transfer its
  // first request created instead of creating another.
  transfersByKey: new Map<string, string>(),
  // Requests whose transfer Stripe creates but whose response is lost: the
  // call throws a connection error after the transfer exists.
  lostResponses: 0,
  // The creation (1-based) whose response comes back malformed, so its
  // local recording throws and kills the batch between Stripe creating the
  // transfer and our write; a replay of its key returns the real id.
  crashRecordingOnCreate: 0,
  // What findTransferForRow reports, and how often it was asked.
  foundTransfer: null as {
    stripeTransferId: string;
    amountCents: number;
    destinationAccountId: string;
  } | null,
  transferLookups: 0,
  onLookup: null as (() => Promise<void>) | null,
  // When set, createRefund throws it — an ambiguous failure on every call.
  createRefundError: null as Error | null,
  // What Stripe reports when asked for the refund stamped with a row.
  existingRefund: null as {
    stripeRefundId: string;
    status: "succeeded";
    amountCents: number;
    failureReason: null;
  } | null,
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
    createRefund: async (args: { chargeId: string; amountCents: number }) => {
      if (gatewayState.createRefundError) {
        throw gatewayState.createRefundError;
      }
      gatewayState.refunds.push(args);
      return {
        stripeRefundId: `re_test_${gatewayState.refunds.length}`,
        status: "succeeded" as const,
      };
    },
    findRefundForRow: async () => gatewayState.existingRefund,
    retrieveTransfersCapabilityStatus: async () => {
      if (gatewayState.capabilityError && gatewayState.capabilityFailuresLeft) {
        gatewayState.capabilityFailuresLeft -= 1;
        throw gatewayState.capabilityError;
      }
      return gatewayState.capabilityStatus;
    },
    createTransfer: async (args: {
      destinationAccountId: string;
      amountCents: number;
      sourceChargeId: string;
      transferGroup: string;
      transferRowId: string;
      idempotencyKey: string;
    }) => {
      if (gatewayState.failTransfers) {
        throw new Error("transfer boom");
      }
      let stripeTransferId = gatewayState.transfersByKey.get(
        args.idempotencyKey,
      );
      const created = !stripeTransferId;
      if (!stripeTransferId) {
        const { idempotencyKey: _key, transferRowId: _row, ...transfer } = args;
        gatewayState.transfers.push(transfer);
        stripeTransferId = `tr_test_${gatewayState.transfers.length}`;
        gatewayState.transfersByKey.set(args.idempotencyKey, stripeTransferId);
      }
      if (gatewayState.lostResponses > 0) {
        gatewayState.lostResponses -= 1;
        throw new Error("socket hang up");
      }
      if (
        created &&
        gatewayState.transfers.length === gatewayState.crashRecordingOnCreate
      ) {
        return { stripeTransferId: 42 as unknown as string };
      }
      return { stripeTransferId };
    },
    findTransferForRow: async () => {
      gatewayState.transferLookups += 1;
      await gatewayState.onLookup?.();
      return gatewayState.foundTransfer;
    },
  }),
}));

beforeEach(() => {
  gatewayState.transfers = [];
  gatewayState.refunds = [];
  gatewayState.nextSessionNumber = 1;
  gatewayState.capabilityStatus = "active";
  gatewayState.capabilityError = null;
  gatewayState.capabilityFailuresLeft = 0;
  gatewayState.failTransfers = false;
  gatewayState.transfersByKey = new Map();
  gatewayState.lostResponses = 0;
  gatewayState.crashRecordingOnCreate = 0;
  gatewayState.foundTransfer = null;
  gatewayState.transferLookups = 0;
  gatewayState.onLookup = null;
  gatewayState.createRefundError = null;
  gatewayState.existingRefund = null;
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

const START_DATE = Date.UTC(2027, 5, 12, 17, 0, 0);

function playerIdentity(n: number) {
  return {
    issuer: "https://convex.test",
    subject: `player-${n}`,
    tokenIdentifier: `https://convex.test|player-${n}`,
    email: `player${n}@example.test`,
    name: `Player ${n}`,
  };
}

async function seedPaidTournament(
  t: TestConvex<typeof schema>,
  organizationId: Id<"organizations">,
) {
  const asOwner = t.withIdentity(organizerIdentity);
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
  const tournamentId = await asOwner.mutation(
    api.tournaments.lifecycle.createTournamentWithPhases,
    {
      organizationId,
      name: "Payout Cup",
      startDate: START_DATE,
      playerCapacity: 16,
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

async function payAsPlayer(
  t: TestConvex<typeof schema>,
  tournamentId: Id<"tournaments">,
  n: number,
) {
  await t.run(async (ctx) => {
    await ctx.db.insert("users", {
      tokenIdentifier: playerIdentity(n).tokenIdentifier,
      publicCode: 100 + n,
      email: playerIdentity(n).email,
      name: playerIdentity(n).name,
      updatedAt: Date.now(),
    });
  });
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

async function drainScheduler(t: TestConvex<typeof schema>) {
  await t.finishAllScheduledFunctions(vi.runAllTimers);
}

test("payout transfers entry fees minus the absorbed refund fees, greedily deducted", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);

  // Player 1 pays then cancels (full refund; organizer absorbs the 94¢
  // estimate); players 2 and 3 stay paid.
  await payAsPlayer(t, tournamentId, 1);
  await cancelRegistrationAsPlayer(
    t.withIdentity(playerIdentity(1)),
    tournamentId,
  );
  await payAsPlayer(t, tournamentId, 2);
  await payAsPlayer(t, tournamentId, 3);
  await drainScheduler(t); // executes the queued refund

  await markCompleted(t, tournamentId);
  await t.mutation(internal.payments.payouts.startPayoutSweep, {
    tournamentId,
  });
  await drainScheduler(t);

  const payout = await payoutDoc(t, tournamentId);
  expect(payout).toMatchObject({
    status: "completed",
    totalEntryCents: 4000,
    absorbedFeeCents: 94,
    netCents: 3906,
  });

  expect(gatewayState.transfers).toHaveLength(2);
  expect(
    gatewayState.transfers.map((transfer) => transfer.amountCents),
  ).toEqual([1906, 2000]);
  for (const transfer of gatewayState.transfers) {
    expect(transfer.destinationAccountId).toBe("acct_test_ready");
    expect(transfer.sourceChargeId).toMatch(/^ch_p/);
    expect(transfer.transferGroup).toMatch(/^order:/);
  }

  const auditTypes = await t.run(async (ctx) =>
    (
      await ctx.db
        .query("tournamentAuditEvents")
        .withIndex("by_tournamentId", (q) => q.eq("tournamentId", tournamentId))
        .take(64)
    ).map((row) => row.event),
  );
  expect(auditTypes).toContainEqual({ type: "payout_sent", netCents: 3906 });
});

test.each(["owner", "admin"] as const)(
  "payout blocks while refunds are pending and the %s can retry once they settle",
  async (role) => {
    const t = createConvexTest();
    const { organizationId } = await seedOrganizer(t);
    const tournamentId = await seedPaidTournament(t, organizationId);

    const orderId = await payAsPlayer(t, tournamentId, 1);
    await payAsPlayer(t, tournamentId, 2);
    await cancelRegistrationAsPlayer(
      t.withIdentity(playerIdentity(1)),
      tournamentId,
    );
    // Deliberately do NOT drain the scheduler: the refund stays pending.
    await markCompleted(t, tournamentId);
    await t.mutation(internal.payments.payouts.startPayoutSweep, {
      tournamentId,
    });
    expect(await payoutDoc(t, tournamentId)).toMatchObject({
      status: "blocked",
      error: "Refunds are still settling",
    });

    const owner = t.withIdentity(organizerIdentity);
    const admin = t.withIdentity(playerIdentity(3));
    await owner.mutation(api.organizations.inviteMember, {
      organizationId,
      role: "admin",
      email: playerIdentity(3).email,
    });
    await admin.mutation(api.users.upsertMe, {});
    const manager = role === "owner" ? owner : admin;
    expect(
      await manager.query(api.payments.payouts.getTournamentPayout, {
        tournamentId,
      }),
    ).toMatchObject({ status: "blocked" });

    const refund = await t.run(async (ctx) =>
      (
        await ctx.db
          .query("paymentRefunds")
          .withIndex("by_orderId", (q) => q.eq("orderId", orderId))
          .take(2)
      ).at(0),
    );
    await t.action(internal.payments.refunds.executeRefund, {
      refundId: refund!._id,
    });
    await manager.action(api.payments.payouts.retryPayout, { tournamentId });
    await drainScheduler(t);

    expect(await payoutDoc(t, tournamentId)).toMatchObject({
      status: "completed",
      netCents: 2000 - 94,
    });
  },
);

test("a refund that exhausted its retries blocks the payout with a specific reason until Stripe's record settles it", async () => {
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const t = createConvexTest();
    const { organizationId } = await seedOrganizer(t);
    const tournamentId = await seedPaidTournament(t, organizationId);

    const orderId = await payAsPlayer(t, tournamentId, 1);
    await payAsPlayer(t, tournamentId, 2);
    gatewayState.createRefundError = new Error("socket hang up");
    await cancelRegistrationAsPlayer(
      t.withIdentity(playerIdentity(1)),
      tournamentId,
    );
    await drainScheduler(t);
    const refund = await t.run(async (ctx) =>
      (
        await ctx.db
          .query("paymentRefunds")
          .withIndex("by_orderId", (q) => q.eq("orderId", orderId))
          .take(2)
      ).at(0),
    );
    expect(refund!.status).toBe("needs_attention");

    // Not "still settling": the organizer is told a refund's outcome is
    // unknown and what to do, so the payout is never silently stuck behind
    // it. The reason stays generic; the row itself (player, amount,
    // attempts, error) is listed by listRefundsNeedingAttention beside the
    // payout.
    await markCompleted(t, tournamentId);
    await t.mutation(internal.payments.payouts.startPayoutSweep, {
      tournamentId,
    });
    await drainScheduler(t);
    const blocked = await payoutDoc(t, tournamentId);
    expect(blocked.status).toBe("blocked");
    expect(blocked.error).toBe(
      "A refund's outcome could not be confirmed. Check its status below (or resolve it with the platform operator), then retry the payout.",
    );
    expect(
      await t
        .withIdentity(organizerIdentity)
        .query(api.payments.refunds.listRefundsNeedingAttention, {
          tournamentId,
          status: "needs_attention",
          paginationOpts: { numItems: 8, cursor: null },
        }),
    ).toMatchObject({
      page: [
        {
          refundId: refund!._id,
          playerName: "Player 1",
          amountCents: 2194,
          attemptCount: 5,
          lastError: "socket hang up",
        },
      ],
      isDone: true,
    });
    expect(
      await t
        .withIdentity(organizerIdentity)
        .query(api.payments.payouts.getTournamentPayout, { tournamentId }),
    ).toMatchObject({ status: "blocked", error: blocked.error });

    const queue = () =>
      t
        .withIdentity(organizerIdentity)
        .query(api.payments.queries.listPaymentExceptions, {
          organizationId,
          section: "blockedPayout",
          paginationOpts: { numItems: 2, cursor: null },
        });
    expect((await queue()).page).toMatchObject([
      { event: { tournamentId }, details: { waitingForRefunds: true } },
    ]);

    // Stripe did hold the refund a dropped attempt created: the owner's
    // status check settles the row from it (no create), and the payout
    // retry then proceeds with the absorbed fee deducted.
    gatewayState.existingRefund = {
      stripeRefundId: "re_found_1",
      status: "succeeded",
      amountCents: 2194,
      failureReason: null,
    };
    expect(
      await t
        .withIdentity(organizerIdentity)
        .action(api.payments.refunds.checkRefundStatus, {
          refundId: refund!._id,
        }),
    ).toEqual({ result: "settled", status: "succeeded" });
    expect((await queue()).page).toMatchObject([
      { event: { tournamentId }, details: { waitingForRefunds: false } },
    ]);
    expect(gatewayState.refunds).toHaveLength(0);
    await t
      .withIdentity(organizerIdentity)
      .mutation(internal.payments.payouts.beginPayoutRetry, { tournamentId });
    await drainScheduler(t);
    expect(await payoutDoc(t, tournamentId)).toMatchObject({
      status: "completed",
      netCents: 2000 - 94,
    });
  } finally {
    consoleError.mockRestore();
  }
});

test("an inactive live capability blocks the send stage", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  await payAsPlayer(t, tournamentId, 1);
  await markCompleted(t, tournamentId);

  gatewayState.capabilityStatus = "restricted";
  await t.mutation(internal.payments.payouts.startPayoutSweep, {
    tournamentId,
  });
  await drainScheduler(t);

  expect(await payoutDoc(t, tournamentId)).toMatchObject({
    status: "blocked",
    error: "The organization's Stripe account is not ready to receive payouts",
  });
  expect(gatewayState.transfers).toHaveLength(0);
});

test("persistent transfer failures exhaust their retries and fail the payout", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  await payAsPlayer(t, tournamentId, 1);
  await markCompleted(t, tournamentId);

  gatewayState.failTransfers = true;
  await t.mutation(internal.payments.payouts.startPayoutSweep, {
    tournamentId,
  });
  await drainScheduler(t);

  expect(await payoutDoc(t, tournamentId)).toMatchObject({
    status: "failed",
    error: "transfer boom",
  });
  const auditTypes = await t.run(async (ctx) =>
    (
      await ctx.db
        .query("tournamentAuditEvents")
        .withIndex("by_tournamentId", (q) => q.eq("tournamentId", tournamentId))
        .take(64)
    ).map((row) => row.event.type),
  );
  expect(auditTypes).toContain("payout_failed");
});

test("stale organization stamps on transfers and payouts cannot expose another workspace's event", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const owner = t.withIdentity(organizerIdentity);
  const other = await owner.mutation(
    api.organizations.createOrganizerOrganization,
    { name: "Other workspace" },
  );
  const tournamentId = await seedPaidTournament(t, organizationId);
  await payAsPlayer(t, tournamentId, 1);
  await markCompleted(t, tournamentId);
  gatewayState.failTransfers = true;
  await t.mutation(internal.payments.payouts.startPayoutSweep, {
    tournamentId,
  });
  await drainScheduler(t);
  const payout = await payoutDoc(t, tournamentId);
  const [transfer] = await transferRows(t, tournamentId);
  expect(payout.status).toBe("failed");
  expect(transfer.status).toBe("failed");
  await rawSeed(
    t,
    "Simulate corrupt organization stamps on both sides of a payout.",
    async (ctx) => {
      await ctx.db.patch("eventPayouts", payout._id, other);
      await ctx.db.patch("payoutTransfers", transfer._id, other);
    },
  );
  for (const section of ["failedTransfer", "failedPayout"] as const) {
    const result = await owner.query(
      api.payments.queries.listPaymentExceptions,
      { ...other, section, paginationOpts: { numItems: 8, cursor: null } },
    );
    expect(result.page).toEqual([]);
  }
});

test("the absorbed-fee deduction sums past a single summing page", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  const orderId = await payAsPlayer(t, tournamentId, 1);
  await payAsPlayer(t, tournamentId, 2);

  // 300 succeeded absorbed-fee refunds — more than one SUMMING_BATCH page
  // (256) — so a one-shot capped read would truncate the deduction and
  // overpay the organizer.
  await t.run(async (ctx) => {
    const order = (await ctx.db.get("paymentOrders", orderId))!;
    const now = Date.now();
    for (let i = 0; i < 300; i++) {
      await ctx.db.insert("paymentRefunds", {
        organizationId: order.organizationId,
        orderId,
        tournamentId,
        registrationId: order.registrationId,
        participantId: order.participantId,
        attemptCount: 0,
        kind: "full",
        reason: "organizer_remove",
        amountCents: 0,
        absorbedFeeCents: 1,
        status: "succeeded",
        updatedAt: now,
      });
    }
  });

  await markCompleted(t, tournamentId);
  await t.mutation(internal.payments.payouts.startPayoutSweep, {
    tournamentId,
  });
  await drainScheduler(t);

  const payout = await payoutDoc(t, tournamentId);
  expect(payout).toMatchObject({
    status: "completed",
    totalEntryCents: 4000,
    absorbedFeeCents: 300,
    netCents: 3700,
  });
  expect(
    gatewayState.transfers.map((transfer) => transfer.amountCents),
  ).toEqual([1700, 2000]);
});

test("payout sweeps and retries reject an owner pair naming both entities", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  const conventionId = await t.run(async (ctx) => {
    const membership = await ctx.db
      .query("organizationMemberships")
      .withIndex("by_organizationId", (q) =>
        q.eq("organizationId", organizationId),
      )
      .first();
    return await ctx.db.insert("conventions", {
      timeZone: "UTC",
      name: "Other Owner",
      publicCode: specPublicCode(999_001),
      organizationId,
      createdBy: membership!.userId,
      visibility: "public",
      lifecycle: "registration",
      startDate: START_DATE,
      endDate: START_DATE + 86_400_000,
      playerCapacity: 10,
      isTestEvent: false,
      badgeRequiredForChildEvents: false,
      availableTicketWindows: [],
      confirmedRegistrationCount: 0,
      updatedAt: Date.now(),
    });
  });

  // A both-owner call must throw before any write: a payout row carrying
  // both ids would occupy both owner indexes and suppress the other
  // event's real payout.
  await expect(
    t.mutation(internal.payments.payouts.startPayoutSweep, {
      tournamentId,
      conventionId,
    }),
  ).rejects.toThrow(/both a tournamentId and a conventionId/);
  await expect(
    t.mutation(internal.payments.payouts.beginPayoutRetry, {
      tournamentId,
      conventionId,
    }),
  ).rejects.toThrow(/both a tournamentId and a conventionId/);
  const payouts = await t.run(async (ctx) =>
    ctx.db.query("eventPayouts").take(8),
  );
  expect(payouts).toEqual([]);
});

test("a suspended organization is paid only after reinstatement", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  await payAsPlayer(t, tournamentId, 1);
  await markCompleted(t, tournamentId);
  const decision = { organizationId, reviewer: "Operator" };
  await t.mutation(internal.organizationReviews.suspend, {
    ...decision,
    reason: "Impersonation",
  });
  await t.mutation(internal.payments.payouts.startPayoutSweep, {
    tournamentId,
  });
  await drainScheduler(t);
  expect(await payoutDoc(t, tournamentId)).toMatchObject({
    status: "blocked",
    error: "The organization is suspended",
  });
  expect(gatewayState.transfers).toHaveLength(0);

  const retry = () =>
    t
      .withIdentity(organizerIdentity)
      .mutation(internal.payments.payouts.beginPayoutRetry, { tournamentId });
  await expect(retry()).rejects.toThrow("suspended");
  await t.mutation(internal.organizationReviews.reinstate, decision);
  await retry();
  await drainScheduler(t);
  expect(await payoutDoc(t, tournamentId)).toMatchObject({
    status: "completed",
    netCents: 2000,
  });
  expect(gatewayState.transfers).toHaveLength(1);
});

test("a capability lookup that throws leaves the payout retryable instead of stuck sending", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  await payAsPlayer(t, tournamentId, 1);
  await markCompleted(t, tournamentId);

  gatewayState.capabilityError = new Error("Stripe is unreachable");
  gatewayState.capabilityFailuresLeft = Number.POSITIVE_INFINITY;
  await t.mutation(internal.payments.payouts.startPayoutSweep, {
    tournamentId,
  });
  await drainScheduler(t);

  const stalled = await payoutDoc(t, tournamentId);
  expect(stalled.status).toBe("blocked");
  expect(stalled.error).toMatch(/Stripe is unreachable/);
  expect(gatewayState.transfers).toHaveLength(0);

  // Stripe answers again: the owner's retry is accepted and pays out.
  gatewayState.capabilityError = null;
  await t
    .withIdentity(organizerIdentity)
    .mutation(internal.payments.payouts.beginPayoutRetry, { tournamentId });
  await drainScheduler(t);
  expect(await payoutDoc(t, tournamentId)).toMatchObject({
    status: "completed",
    netCents: 2000,
  });
  expect(gatewayState.transfers).toHaveLength(1);
});

test("a capability lookup that fails once is retried without the owner", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  await payAsPlayer(t, tournamentId, 1);
  await markCompleted(t, tournamentId);

  gatewayState.capabilityError = new Error("rate limited");
  gatewayState.capabilityFailuresLeft = 1;
  await t.mutation(internal.payments.payouts.startPayoutSweep, {
    tournamentId,
  });
  await drainScheduler(t);

  expect(await payoutDoc(t, tournamentId)).toMatchObject({
    status: "completed",
    sendInterruptions: 0,
  });
  expect(gatewayState.transfers).toHaveLength(1);
});

async function transferRows(
  t: TestConvex<typeof schema>,
  tournamentId: Id<"tournaments">,
) {
  const payout = await payoutDoc(t, tournamentId);
  return await t.run(async (ctx) =>
    ctx.db
      .query("payoutTransfers")
      .withIndex("by_payoutId_and_status", (q) => q.eq("payoutId", payout._id))
      .take(16),
  );
}

test("a batch that dies after Stripe created a transfer is resumed by its guard without paying twice", async () => {
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const t = createConvexTest();
    const { organizationId } = await seedOrganizer(t);
    const tournamentId = await seedPaidTournament(t, organizationId);
    await payAsPlayer(t, tournamentId, 1);
    await payAsPlayer(t, tournamentId, 2);
    await payAsPlayer(t, tournamentId, 3);
    await markCompleted(t, tournamentId);

    // The first row records; the second row's transfer is created but its
    // recording kills the batch, leaving only that row claimed.
    gatewayState.crashRecordingOnCreate = 2;
    await t.mutation(internal.payments.payouts.startPayoutSweep, {
      tournamentId,
    });
    await drainScheduler(t);

    // Three orders, three transfers: the replay of the crashed row's key
    // returned the transfer Stripe already held.
    expect(gatewayState.transfers).toHaveLength(3);
    expect(
      new Set(gatewayState.transfers.map((transfer) => transfer.sourceChargeId))
        .size,
    ).toBe(3);
    expect(await payoutDoc(t, tournamentId)).toMatchObject({
      status: "completed",
      netCents: 6000,
    });
    const rows = await transferRows(t, tournamentId);
    expect(rows.map((row) => row.status)).toEqual(["sent", "sent", "sent"]);
    expect(rows.filter((row) => row.outcomeUnknown)).toHaveLength(1);
  } finally {
    consoleError.mockRestore();
  }
});

test("a lost response is replayed under the same key inside the window", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  await payAsPlayer(t, tournamentId, 1);
  await markCompleted(t, tournamentId);

  gatewayState.lostResponses = 2;
  await t.mutation(internal.payments.payouts.startPayoutSweep, {
    tournamentId,
  });
  await drainScheduler(t);

  expect(gatewayState.transfers).toHaveLength(1);
  expect(await payoutDoc(t, tournamentId)).toMatchObject({
    status: "completed",
  });
  const [row] = await transferRows(t, tournamentId);
  expect(row).toMatchObject({
    status: "sent",
    stripeTransferId: "tr_test_1",
    outcomeUnknown: true,
  });
});

test("a dispute after a lost response forces lookup even inside the replay window", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  await payAsPlayer(t, tournamentId, 1);
  await markCompleted(t, tournamentId);
  gatewayState.lostResponses = Number.POSITIVE_INFINITY;
  await t.mutation(internal.payments.payouts.startPayoutSweep, {
    tournamentId,
  });
  await drainScheduler(t);
  const [failed] = await transferRows(t, tournamentId);
  expect(failed).toMatchObject({ status: "failed", outcomeUnknown: true });
  await t.mutation(internal.payments.webhooks.handleDisputeCreated, {
    stripeEventId: "evt_disputed_after_lost_response",
    stripeChargeId: failed!.stripeChargeId,
  });
  gatewayState.lostResponses = 0;
  gatewayState.transfersByKey.clear();
  const retry = async () => {
    await t
      .withIdentity(organizerIdentity)
      .mutation(internal.payments.payouts.beginPayoutRetry, { tournamentId });
    await drainScheduler(t);
  };
  await retry();
  expect(gatewayState.transferLookups).toBe(1);
  expect(gatewayState.transfers).toHaveLength(1);
  expect((await transferRows(t, tournamentId))[0]).toMatchObject({
    status: "needs_attention",
    amountCents: 2000,
  });
  expect(await payoutDoc(t, tournamentId)).toMatchObject({
    status: "blocked",
    netCents: 2000,
  });
  gatewayState.foundTransfer = {
    stripeTransferId: "tr_test_1",
    amountCents: 2000,
    destinationAccountId: "acct_test_ready",
  };
  await retry();
  expect(gatewayState.transferLookups).toBe(2);
  expect(gatewayState.transfers).toHaveLength(1);
  expect((await transferRows(t, tournamentId))[0]).toMatchObject({
    status: "sent",
    stripeTransferId: "tr_test_1",
  });
  expect(await payoutDoc(t, tournamentId)).toMatchObject({
    status: "completed",
    netCents: 2000,
  });
});

test("an unknown outcome past the replay window is looked up, never sent again", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  await payAsPlayer(t, tournamentId, 1);
  await markCompleted(t, tournamentId);

  // Every attempt loses its response: the payout fails with the row's
  // outcome unknown (Stripe did create the transfer on the first call).
  gatewayState.lostResponses = Number.POSITIVE_INFINITY;
  await t.mutation(internal.payments.payouts.startPayoutSweep, {
    tournamentId,
  });
  await drainScheduler(t);
  expect(await payoutDoc(t, tournamentId)).toMatchObject({
    status: "failed",
    error: "socket hang up",
  });
  expect(gatewayState.transfers).toHaveLength(1);

  // A day later Stripe may have forgotten the key: a retry must not send.
  gatewayState.lostResponses = 0;
  gatewayState.transfersByKey = new Map();
  vi.advanceTimersByTime(24 * 60 * 60 * 1000);
  await t
    .withIdentity(organizerIdentity)
    .mutation(internal.payments.payouts.beginPayoutRetry, { tournamentId });
  await drainScheduler(t);
  expect(gatewayState.transfers).toHaveLength(1);
  expect(gatewayState.transferLookups).toBe(1);
  expect(await payoutDoc(t, tournamentId)).toMatchObject({
    status: "blocked",
    error:
      "A transfer's outcome could not be confirmed with Stripe. Contact the platform operator before retrying the payout.",
  });
  const [parked] = await transferRows(t, tournamentId);
  expect(parked!.status).toBe("needs_attention");

  // Stripe's record does hold the stamped transfer: the next retry settles
  // the row from it, still without a create.
  gatewayState.foundTransfer = {
    stripeTransferId: "tr_test_1",
    amountCents: 2000,
    destinationAccountId: "acct_test_ready",
  };
  await t
    .withIdentity(organizerIdentity)
    .mutation(internal.payments.payouts.beginPayoutRetry, { tournamentId });
  await drainScheduler(t);
  expect(gatewayState.transfers).toHaveLength(1);
  expect(await payoutDoc(t, tournamentId)).toMatchObject({
    status: "completed",
  });
  const [settled] = await transferRows(t, tournamentId);
  expect(settled).toMatchObject({
    status: "sent",
    stripeTransferId: "tr_test_1",
  });
});

test("a superseded send batch sends nothing and a retry cannot start a second chain", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  await payAsPlayer(t, tournamentId, 1);
  await markCompleted(t, tournamentId);

  gatewayState.capabilityStatus = "restricted";
  await t.mutation(internal.payments.payouts.startPayoutSweep, {
    tournamentId,
  });
  await drainScheduler(t);
  const blocked = await payoutDoc(t, tournamentId);
  expect(blocked.status).toBe("blocked");

  gatewayState.capabilityStatus = "active";
  const asOwner = t.withIdentity(organizerIdentity);
  await asOwner.mutation(internal.payments.payouts.beginPayoutRetry, {
    tournamentId,
  });
  await expect(
    asOwner.mutation(internal.payments.payouts.beginPayoutRetry, {
      tournamentId,
    }),
  ).rejects.toThrow(/not awaiting a retry/);

  // The batch the block retired runs late: it stands down.
  await t.action(internal.payments.payouts.sendTransfers, {
    payoutId: blocked._id,
    sendEpoch: blocked.sendEpoch! - 1,
  });
  expect(gatewayState.transfers).toHaveLength(0);

  await drainScheduler(t);
  expect(await payoutDoc(t, tournamentId)).toMatchObject({
    status: "completed",
  });
  expect(gatewayState.transfers).toHaveLength(1);
});

test("archive waits through the payout scheduling gap, a blocked payout and the owner's retry", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  const owner = t.withIdentity(organizerIdentity);
  const archive = () =>
    owner.mutation(api.organizations.archiveOrganization, {
      organizationId,
      confirmationName: "Test Org",
    });
  await payAsPlayer(t, tournamentId, 1);
  await payAsPlayer(t, tournamentId, 2);
  await owner.mutation(api.tournaments.rounds.startTournament, {
    tournamentId,
  });
  await playOutCurrentRound(t, tournamentId);
  await owner.mutation(api.tournaments.lifecycle.completeTournament, {
    tournamentId,
  });
  await expect(archive()).rejects.toThrow("Payments for “Payout Cup”");
  gatewayState.capabilityStatus = "inactive";
  await drainScheduler(t);
  expect((await payoutDoc(t, tournamentId)).status).toBe("blocked");
  await expect(archive()).rejects.toThrow("Check refunds and payouts");
  gatewayState.capabilityStatus = "active";
  await owner.action(api.payments.payouts.retryPayout, { tournamentId });
  await expect(archive()).rejects.toThrow("must settle");
  await drainScheduler(t);
  expect((await payoutDoc(t, tournamentId)).status).toBe("completed");
  await archive();
  expect(await owner.query(api.organizations.listMine, {})).toEqual([]);

  await t.mutation(internal.payments.webhooks.handleDisputeCreated, {
    stripeEventId: "evt_dispute",
    stripeChargeId: "ch_p1",
  });
  expect(await owner.query(api.organizations.listMine, {})).toHaveLength(1);
  await expect(archive()).rejects.toThrow("contact support about disputes");
});

test("a late stray charge restores access through a parked refund and the owner's status check", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  const owner = t.withIdentity(organizerIdentity);
  const archive = () =>
    owner.mutation(api.organizations.archiveOrganization, {
      organizationId,
      confirmationName: "Test Org",
    });
  const orderId = await payAsPlayer(t, tournamentId, 1);
  await owner.mutation(api.tournaments.lifecycle.cancelTournament, {
    tournamentId,
  });
  await drainScheduler(t);
  await archive();
  expect(await owner.query(api.organizations.listMine, {})).toEqual([]);

  const queue = () =>
    owner.query(api.payments.queries.listPaymentExceptions, {
      organizationId,
      section: "parkedRefund",
      paginationOpts: { numItems: 2, cursor: null },
    });
  await expect(queue()).rejects.toThrow("Organization not found");
  gatewayState.createRefundError = new Error("socket hang up");
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    await t.mutation(internal.payments.webhooks.handleCheckoutCompleted, {
      stripeEventId: "evt_stray",
      orderId,
      sessionId: "cs_stray",
      stripePaymentIntentId: "pi_stray",
      stripeChargeId: "ch_stray",
    });
    expect(await owner.query(api.organizations.listMine, {})).toHaveLength(1);
    await expect(archive()).rejects.toThrow("must settle");
    await drainScheduler(t);
  } finally {
    consoleError.mockRestore();
  }
  const { page } = await owner.query(
    api.payments.refunds.listRefundsNeedingAttention,
    {
      tournamentId,
      status: "needs_attention",
      paginationOpts: { numItems: 8, cursor: null },
    },
  );
  expect(page).toHaveLength(1);
  expect((await queue()).page).toMatchObject([
    { event: { tournamentId }, details: { refundId: page[0].refundId } },
  ]);
  await expect(archive()).rejects.toThrow("Check refunds and payouts");
  gatewayState.existingRefund = {
    stripeRefundId: "re_stray",
    status: "succeeded",
    amountCents: page[0].amountCents,
    failureReason: null,
  };
  expect(
    await owner.action(api.payments.refunds.checkRefundStatus, {
      refundId: page[0].refundId,
    }),
  ).toEqual({ result: "settled", status: "succeeded" });
  expect((await queue()).page).toEqual([]);
  expect(
    await owner.action(api.payments.refunds.checkRefundStatus, {
      refundId: page[0].refundId,
    }),
  ).toEqual({ result: "settled", status: "succeeded" });
  await archive();
  await expect(queue()).rejects.toThrow("Organization not found");
});

test.each([
  [511, 0, 1],
  [512, 0, 1],
  [513, 0, 1],
  [512, 513, 513],
  [1025, 0, 1],
  [0, 1025, 1],
])(
  "retry selection across %i exhausted before and %i after %i eligible transfers",
  async (before, after, count) => {
    const t = createConvexTest(true);
    const { organizationId } = await seedOrganizer(t);
    const tournamentId = await seedPaidTournament(t, organizationId);
    const orderId = await payAsPlayer(t, tournamentId, 1);
    const payoutId = await rawSeed(
      t,
      "Synthetic failures share an order. Finish reads only transfer rows and never dispatches.",
      async (ctx) => {
        const updatedAt = Date.now();
        const id = await ctx.db.insert("eventPayouts", {
          tournamentId,
          organizationId,
          stripeAccountId: "acct_test_ready",
          status: "sending",
          sendEpoch: 1,
          totalEntryCents: 2000 * (before + after + count),
          netCents: 2000 * (before + after + count),
          remainingDeductionCents: 0,
          absorbedFeeCents: 0,
          updatedAt,
        });
        for (let i = 0; i < before + after + count; i++) {
          const stripeChargeId = "ch_retry_" + i;
          const eligible = i >= before && i < before + count;
          await ctx.db.insert("payoutTransfers", {
            organizationId,
            payoutId: id,
            tournamentId,
            orderId,
            stripeChargeId,
            entryFeeCents: 2000,
            amountCents: 2000,
            status: "failed",
            attemptCount: eligible ? 1 : 5,
            outcomeUnknown: true,
            firstRequestAt: updatedAt,
            updatedAt,
          });
        }
        return id;
      },
    );
    let remaining = count;
    let sendEpoch = 1;
    while (remaining > 0) {
      await t.mutation(internal.payments.payouts.finishSendBatch, {
        payoutId,
        sendEpoch,
      });
      const payout = await payoutDoc(t, tournamentId);
      expect(payout.status).toBe("sending");
      sendEpoch = payout.sendEpoch!;
      const queued = await t.run(async (ctx) => {
        const rows = await ctx.db
          .query("payoutTransfers")
          .withIndex("by_payoutId_and_status", (q) =>
            q.eq("payoutId", payoutId).eq("status", "queued"),
          )
          .take(513);
        for (const row of rows)
          await ctx.db.patch("payoutTransfers", row._id, { status: "sent" });
        return rows;
      });
      expect(queued).toHaveLength(Math.min(512, remaining));
      expect(
        queued.every(
          (row) =>
            row.attemptCount === 1 && row.outcomeUnknown && row.firstRequestAt,
        ),
      ).toBe(true);
      remaining -= queued.length;
    }
    await t.mutation(internal.payments.payouts.finishSendBatch, {
      payoutId,
      sendEpoch,
    });
    expect((await payoutDoc(t, tournamentId)).status).toBe("failed");
  },
);

test("payment exception pages isolate workspaces, recheck membership and keep later rows reachable", async () => {
  const t = createConvexTest(true);
  const { organizationId } = await seedOrganizer(t);
  const owner = t.withIdentity(organizerIdentity);
  const tournamentId = await seedPaidTournament(t, organizationId);
  const orderId = await payAsPlayer(t, tournamentId, 1);
  const other = await owner.mutation(
    api.organizations.createOrganizerOrganization,
    { name: "Second workspace" },
  );
  const member = t.withIdentity(playerIdentity(5));
  await owner.mutation(api.organizations.inviteMember, {
    organizationId,
    email: playerIdentity(5).email,
    role: "admin",
  });
  await member.mutation(api.users.upsertMe, {});
  const { membership } = await member.query(api.organizations.getById, {
    organizationId,
  });

  const refundIds = await rawSeed(
    t,
    "Keep a mixed backlog stationary without running the refund executor.",
    async (ctx) => {
      const order = (await ctx.db.get("paymentOrders", orderId))!;
      const refund = {
        organizationId,
        tournamentId,
        orderId,
        registrationId: order.registrationId,
        participantId: order.participantId,
        amountCents: 2194,
        kind: "full" as const,
        reason: "player_cancel" as const,
        absorbedFeeCents: 94,
        attemptCount: 5,
        updatedAt: Date.now(),
      };
      for (let i = 0; i < 75; i++)
        await ctx.db.insert("paymentRefunds", { ...refund, status: "pending" });
      await ctx.db.insert("paymentRefunds", {
        ...refund,
        status: "pending",
        stripeRefundId: "re_private",
      });
      await ctx.db.insert("paymentRefunds", { ...refund, status: "succeeded" });
      await ctx.db.insert("paymentRefunds", { ...refund, status: "failed" });
      // A stale organization stamp must not disclose the source event to the second workspace.
      await ctx.db.insert("paymentRefunds", {
        ...refund,
        ...other,
        status: "needs_attention",
      });
      const ids = [];
      for (let i = 0; i < 5; i++)
        ids.push(
          await ctx.db.insert("paymentRefunds", {
            ...refund,
            status: "needs_attention",
            lastError: "private diagnostic",
          }),
        );
      return ids;
    },
  );

  const list = api.payments.queries.listPaymentExceptions;
  const args = {
    organizationId,
    section: "parkedRefund" as const,
    paginationOpts: { numItems: 2, cursor: null },
  };
  await expect(t.query(list, args)).rejects.toThrow();
  expect((await owner.query(list, { ...args, ...other })).page).toEqual([]);
  await expect(member.query(list, { ...args, ...other })).rejects.toThrow(
    "Unauthorized",
  );
  await expect(
    member.query(list, {
      ...args,
      paginationOpts: { numItems: 1000, cursor: null },
    }),
  ).rejects.toThrow("Page size");
  const first = await member.query(list, args);
  expect(first.page).toHaveLength(2);
  expect(first.isDone).toBe(false);
  expect(first.page[0]).toMatchObject({
    event: { tournamentId },
    name: "Payout Cup",
    details: { refundId: refundIds[0], orderId, canCheck: true },
  });
  expect(JSON.stringify(first.page)).not.toMatch(
    /private diagnostic|participantId|registrationId|stripeChargeId/,
  );
  const processing = await member.query(list, {
    ...args,
    section: "processingRefund",
  });
  expect(processing.page).toHaveLength(1);
  expect(JSON.stringify(processing.page)).not.toContain("re_private");
  expect(
    (await member.query(list, { ...args, section: "failedRefund" })).page,
  ).toEqual([]);
  const next = {
    ...args,
    paginationOpts: { numItems: 3, cursor: first.continueCursor },
  };
  expect(
    (await member.query(list, next)).page.map(
      (item) => item.details.kind === "refund" && item.details.refundId,
    ),
  ).toEqual(refundIds.slice(2));

  await rawSeed(
    t,
    "Demote the Admin with a page and two recovery controls still open.",
    (ctx) =>
      ctx.db.patch("organizationMemberships", membership._id, {
        role: "staff",
      }),
  );
  await expect(member.query(list, next)).rejects.toThrow("Unauthorized");
  await expect(
    member.action(api.payments.refunds.checkRefundStatus, {
      refundId: refundIds[0],
    }),
  ).rejects.toThrow("Unauthorized");
  await expect(
    member.action(api.payments.payouts.retryPayout, { tournamentId }),
  ).rejects.toThrow("Unauthorized");
  await rawSeed(t, "An inactive membership keeps its previous role.", (ctx) =>
    ctx.db.patch("organizationMemberships", membership._id, {
      role: "admin",
      status: "inactive",
    }),
  );
  await expect(member.query(list, args)).rejects.toThrow("Unauthorized");
  expect((await owner.query(list, args)).page).toEqual(first.page);
});

test("a dispute survives repeated payout recovery while uncertain transfers follow the sender", async () => {
  const t = createConvexTest(true);
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  const orderId = await payAsPlayer(t, tournamentId, 1);
  await markCompleted(t, tournamentId);
  const owner = t.withIdentity(organizerIdentity);
  const list = api.payments.queries.listPaymentExceptions;
  const page = async (section: FunctionArgs<typeof list>["section"]) =>
    (
      await owner.query(list, {
        organizationId,
        section,
        paginationOpts: { numItems: 8, cursor: null },
      })
    ).page;
  gatewayState.lostResponses = Infinity;
  await t.mutation(internal.payments.payouts.startPayoutSweep, {
    tournamentId,
  });
  await drainScheduler(t);
  expect(await page("failedPayout")).toMatchObject([
    { event: { tournamentId }, details: { waitingForRefunds: false } },
  ]);
  expect(await page("failedTransfer")).toMatchObject([
    { details: { orderId, outcomeUnknown: true, payoutStatus: "failed" } },
  ]);
  await t.mutation(internal.payments.webhooks.handleDisputeCreated, {
    stripeEventId: "evt_disputed",
    stripeChargeId: "ch_p1",
  });
  const inFlight: Awaited<ReturnType<typeof page>>[] = [];
  gatewayState.onLookup = async () => {
    inFlight.push(await page("sendingUnknown"));
  };
  gatewayState.lostResponses = 0;
  gatewayState.transfersByKey.clear();
  const retry = () =>
    owner.action(api.payments.payouts.retryPayout, { tournamentId });
  await retry();
  await expect(retry()).rejects.toThrow("not awaiting a retry");
  await drainScheduler(t);
  expect(await page("failedTransfer")).toEqual([]);
  expect(await page("failedPayout")).toEqual([]);
  expect(await page("parkedTransfer")).toMatchObject([
    { details: { orderId, outcomeUnknown: true, payoutStatus: "blocked" } },
  ]);
  expect(await page("blockedPayout")).toHaveLength(1);
  expect(await page("disputed")).toMatchObject([
    { details: { orderId, transferStatus: "needs_attention" } },
  ]);
  gatewayState.capabilityStatus = "inactive";
  await retry();
  await drainScheduler(t);
  expect(await page("parkedTransfer")).toEqual([]);
  expect(await page("queuedUnknown")).toMatchObject([
    { details: { orderId, payoutStatus: "blocked" } },
  ]);
  gatewayState.capabilityStatus = "active";
  gatewayState.foundTransfer = {
    stripeTransferId: "tr_test_1",
    amountCents: 2000,
    destinationAccountId: "acct_test_ready",
  };
  await retry();
  await drainScheduler(t);
  expect(await page("disputed")).toMatchObject([
    { details: { orderId, transferStatus: "sent" } },
  ]);
  expect(await page("blockedPayout")).toEqual([]);
  expect(await page("queuedUnknown")).toEqual([]);
  expect(await page("sendingUnknown")).toEqual([]);
  expect(gatewayState.transfers).toHaveLength(1);
  expect(inFlight).toHaveLength(2);
  for (const rows of inFlight) {
    expect(rows).toMatchObject([
      { details: { orderId, outcomeUnknown: true, payoutStatus: "sending" } },
    ]);
  }
  expect(gatewayState.transferLookups).toBe(2);
});
