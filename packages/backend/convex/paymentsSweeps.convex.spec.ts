/// <reference types="vite/client" />
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  cancelRegistrationAsPlayer,
  organizerDrop,
  organizerIdentity,
  paymentReturnForPlayer,
  rawSeed,
  refundFeesFirst,
  seedOrganizer,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";
import type { TestConvex } from "convex-test";
import type schema from "./schema";

// The lifecycle money sweeps and guards: cancelling a paid tournament makes
// every player whole (including a repeat-dropper's withheld fees), starting
// one lapses open checkouts, hard deletion refuses while money is
// unsettled, and a disputed order is excluded from the payout.

const gatewayState = vi.hoisted(() => ({
  refunds: [] as Array<{ chargeId: string; amountCents: number }>,
  transfers: [] as Array<{ amountCents: number; sourceChargeId: string }>,
  expired: [] as Array<string>,
  nextSessionNumber: 1,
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
    expireCheckoutSession: async (args: { sessionId: string }) => {
      gatewayState.expired.push(args.sessionId);
    },
    createRefund: async (args: { chargeId: string; amountCents: number }) => {
      gatewayState.refunds.push(args);
      return {
        stripeRefundId: `re_test_${gatewayState.refunds.length}`,
        status: "succeeded" as const,
      };
    },
    findRefundForRow: async () => null,
    retrieveTransfersCapabilityStatus: async () => "active",
    createTransfer: async (args: {
      amountCents: number;
      sourceChargeId: string;
    }) => {
      gatewayState.transfers.push(args);
      return { stripeTransferId: `tr_test_${gatewayState.transfers.length}` };
    },
  }),
}));

beforeEach(() => {
  gatewayState.refunds = [];
  gatewayState.transfers = [];
  gatewayState.expired = [];
  gatewayState.nextSessionNumber = 1;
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
  overrides?: { requiresApproval?: boolean },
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
      name: "Sweep Cup",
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
    registrationRequiresApproval: overrides?.requiresApproval ?? false,
  });
  await asOwner.mutation(api.tournaments.lifecycle.publishTournament, {
    tournamentId,
  });
  return tournamentId;
}

async function ensurePlayer(t: TestConvex<typeof schema>, n: number) {
  await t.run(async (ctx) => {
    const existing = await ctx.db
      .query("users")
      .withIndex("by_tokenIdentifier", (q) =>
        q.eq("tokenIdentifier", playerIdentity(n).tokenIdentifier),
      )
      .unique();
    if (!existing) {
      await ctx.db.insert("users", {
        tokenIdentifier: playerIdentity(n).tokenIdentifier,
        publicCode: 100 + n,
        email: playerIdentity(n).email,
        name: playerIdentity(n).name,
        updatedAt: Date.now(),
      });
    }
  });
}

let chargeCounter = 0;

async function beginCheckout(
  t: TestConvex<typeof schema>,
  tournamentId: Id<"tournaments">,
  n: number,
) {
  await ensurePlayer(t, n);
  await t
    .withIdentity(playerIdentity(n))
    .action(api.payments.checkout.createEntryCheckout, { tournamentId });
  return await t.run(async (ctx) => {
    const orders = await ctx.db
      .query("paymentOrders")
      .withIndex("by_tournamentId_and_status_and_offerGeneration", (q) =>
        q.eq("tournamentId", tournamentId).eq("status", "awaiting_payment"),
      )
      .take(32);
    orders.sort((a, b) => b._creationTime - a._creationTime);
    return orders[0]!;
  });
}

async function payAsPlayer(
  t: TestConvex<typeof schema>,
  tournamentId: Id<"tournaments">,
  n: number,
) {
  const order = await beginCheckout(t, tournamentId, n);
  chargeCounter += 1;
  await t.mutation(internal.payments.webhooks.handleCheckoutCompleted, {
    stripeEventId: `evt_${chargeCounter}`,
    orderId: order._id,
    sessionId: order.stripeCheckoutSessionId!,
    stripePaymentIntentId: `pi_${chargeCounter}`,
    stripeChargeId: `ch_${chargeCounter}`,
  });
  return order._id;
}

async function orderById(
  t: TestConvex<typeof schema>,
  orderId: Id<"paymentOrders">,
): Promise<Doc<"paymentOrders">> {
  return await t.run(
    async (ctx) => (await ctx.db.get("paymentOrders", orderId))!,
  );
}

// The entry row an order pays for — what the sweep must settle alongside
// the order itself.
async function registrationForOrder(
  t: TestConvex<typeof schema>,
  orderId: Id<"paymentOrders">,
): Promise<Doc<"tournamentRegistrations">> {
  return await t.run(async (ctx) => {
    const order = (await ctx.db.get("paymentOrders", orderId))!;
    return (await ctx.db.get(
      "tournamentRegistrations",
      order.registrationId as Id<"tournamentRegistrations">,
    ))!;
  });
}

// Approval mode's free application (registerSelf files the pending row with
// awaitingReview set; no order exists until the organizer approves).
async function applyAsPlayer(
  t: TestConvex<typeof schema>,
  tournamentId: Id<"tournaments">,
  n: number,
) {
  await ensurePlayer(t, n);
  return await t
    .withIdentity(playerIdentity(n))
    .mutation(api.tournaments.registrations.registerSelf, { tournamentId });
}

async function paymentAuditEvents(
  t: TestConvex<typeof schema>,
  tournamentId: Id<"tournaments">,
  registrationId: Id<"tournamentRegistrations">,
) {
  return await t.run(async (ctx) =>
    (
      await ctx.db
        .query("tournamentAuditEvents")
        .withIndex("by_tournamentId", (q) => q.eq("tournamentId", tournamentId))
        .take(128)
    )
      .map((row) => row.event)
      .filter(
        (event) =>
          "player" in event && event.player.registrationId === registrationId,
      )
      .map((event) => event.type),
  );
}

async function countAuditEvents(
  t: TestConvex<typeof schema>,
  tournamentId: Id<"tournaments">,
  registrationId: Id<"tournamentRegistrations">,
  type: Doc<"tournamentAuditEvents">["event"]["type"],
) {
  return (await paymentAuditEvents(t, tournamentId, registrationId)).filter(
    (eventType) => eventType === type,
  ).length;
}

async function undoDraft(
  organizer: Pick<TestConvex<typeof schema>, "query" | "mutation">,
  tournamentId: Id<"tournaments">,
) {
  const { tournament, phases } = await organizer.query(
    api.tournaments.rounds.getPairingsBoard,
    { tournamentId },
  );
  return await organizer.mutation(api.tournaments.draft.undoDraft, {
    phaseId: phases[0].phase._id,
    expectedRevision: tournament.progressionRevision ?? 0,
  });
}

async function drainScheduler(t: TestConvex<typeof schema>) {
  await t.finishAllScheduledFunctions(vi.runAllTimers);
}

test("cancelling a paid tournament refunds everyone, including a repeat-dropper's withheld fees", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);

  // Player 1: repeat dropper — full refund, re-pay, entry-only refund.
  await payAsPlayer(t, tournamentId, 1);
  await cancelRegistrationAsPlayer(
    t.withIdentity(playerIdentity(1)),
    tournamentId,
  );
  await drainScheduler(t);
  const repeatOrderId = await payAsPlayer(t, tournamentId, 1);
  await cancelRegistrationAsPlayer(
    t.withIdentity(playerIdentity(1)),
    tournamentId,
  );
  await drainScheduler(t);
  expect((await orderById(t, repeatOrderId)).status).toBe("partially_refunded");

  // Player 2 stays paid; player 3 has an open checkout.
  const paidOrderId = await payAsPlayer(t, tournamentId, 2);
  const openOrder = await beginCheckout(t, tournamentId, 3);

  await t
    .withIdentity(organizerIdentity)
    .mutation(api.tournaments.lifecycle.cancelTournament, { tournamentId });
  const archive = () =>
    t
      .withIdentity(organizerIdentity)
      .mutation(api.organizations.archiveOrganization, {
        organizationId,
        confirmationName: "Test Org",
      });
  await expect(archive()).rejects.toThrow("Payments for “Sweep Cup”");
  await drainScheduler(t);

  // The open checkout closed and its session expired, and the direct row it
  // was paying for is withdrawn rather than left pending on a cancelled
  // event (it never had a review step for anyone to clear it).
  expect((await orderById(t, openOrder._id)).status).toBe("canceled");
  expect(gatewayState.expired).toContain(openOrder.stripeCheckoutSessionId);
  expect((await registrationForOrder(t, openOrder._id)).entryStatus).toBe(
    "cancelled",
  );
  // The paid order refunded in full.
  expect((await orderById(t, paidOrderId)).status).toBe("refunded");
  // The repeat-dropper got the withheld fees (2194 − 2000) back too.
  const remainderRefund = await t.run(async (ctx) =>
    (
      await ctx.db
        .query("paymentRefunds")
        .withIndex("by_orderId", (q) => q.eq("orderId", repeatOrderId))
        .take(8)
    ).find((refund) => refund.reason === "tournament_cancelled"),
  );
  expect(remainderRefund).toMatchObject({
    amountCents: 194,
    status: "succeeded",
  });
  expect((await orderById(t, repeatOrderId)).status).toBe("refunded");
  await archive();
});

test("a tournament fee refund can settle before the entry cost", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  const player = t.withIdentity(playerIdentity(1));
  await payAsPlayer(t, tournamentId, 1);
  await cancelRegistrationAsPlayer(player, tournamentId);
  await drainScheduler(t);
  const orderId = await payAsPlayer(t, tournamentId, 1);
  await cancelRegistrationAsPlayer(player, tournamentId);

  await refundFeesFirst(t, { tournamentId }, orderId);
  expect(gatewayState.refunds.map((r) => r.amountCents)).toEqual([2194, 194]);
  expect(await paymentReturnForPlayer(player, { tournamentId })).toMatchObject({
    entry: { entryStatus: "cancelled" },
    order: { orderId, status: "partially_refunded" },
  });
  const publicCode = await t.run(
    async (ctx) => (await ctx.db.get("tournaments", tournamentId))!.publicCode,
  );
  const nativeReturn = () =>
    player.query(api.payments.queries.getMyEntryPayment, {
      publicCode,
      expectedSubject: playerIdentity(1).subject,
    });
  expect(await nativeReturn()).toMatchObject({
    confirmed: false,
    order: { orderId, status: "partially_refunded" },
  });
  await drainScheduler(t);
  expect(await nativeReturn()).toMatchObject({
    confirmed: false,
    order: { orderId, status: "refunded" },
  });
  expect((await orderById(t, orderId)).status).toBe("refunded");
});

test("the cancel sweep counts refunds already in flight instead of double-refunding", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);

  // Player 1: repeat dropper whose entry-only refund is still PENDING when
  // the cancellation sweeps — the sweep must queue only the withheld fees,
  // or the two refunds together would exceed the charge and the second
  // would fail at Stripe, stranding the fees.
  await payAsPlayer(t, tournamentId, 1);
  await cancelRegistrationAsPlayer(
    t.withIdentity(playerIdentity(1)),
    tournamentId,
  );
  await drainScheduler(t);
  const repeatOrderId = await payAsPlayer(t, tournamentId, 1);
  await cancelRegistrationAsPlayer(
    t.withIdentity(playerIdentity(1)),
    tournamentId,
  );

  // Player 2: a full player-cancel refund also still pending — the sweep
  // must queue nothing (everything is already coming back).
  const fullPendingOrderId = await payAsPlayer(t, tournamentId, 2);
  await cancelRegistrationAsPlayer(
    t.withIdentity(playerIdentity(2)),
    tournamentId,
  );

  // Both cancel refunds are queued but unexecuted (no drain): the sweep
  // observes them as pending, exactly the webhook-vs-sweep race.
  await t.mutation(internal.payments.refunds.cancelEventPaymentsSweep, {
    tournamentId,
  });

  const repeatRefunds = await t.run(
    async (ctx) =>
      await ctx.db
        .query("paymentRefunds")
        .withIndex("by_orderId", (q) => q.eq("orderId", repeatOrderId))
        .take(8),
  );
  const sweepRefund = repeatRefunds.find(
    (refund) => refund.reason === "tournament_cancelled",
  );
  expect(sweepRefund).toMatchObject({ amountCents: 194 });

  const fullPendingRefunds = await t.run(
    async (ctx) =>
      await ctx.db
        .query("paymentRefunds")
        .withIndex("by_orderId", (q) => q.eq("orderId", fullPendingOrderId))
        .take(8),
  );
  expect(
    fullPendingRefunds.filter((r) => r.reason === "tournament_cancelled"),
  ).toHaveLength(0);

  await drainScheduler(t);
  // Whatever order the refunds settled in, both orders end fully refunded
  // and no charge was over-refunded.
  expect((await orderById(t, repeatOrderId)).status).toBe("refunded");
  expect((await orderById(t, fullPendingOrderId)).status).toBe("refunded");
  const repeatCharge = (await orderById(t, repeatOrderId)).stripeChargeId!;
  const refundedOnRepeatCharge = gatewayState.refunds
    .filter((r) => r.chargeId === repeatCharge)
    .reduce((sum, r) => sum + r.amountCents, 0);
  expect(refundedOnRepeatCharge).toBe(2194);
});

test("starting a paid tournament lapses open checkouts without touching paid seats", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);

  const paidOne = await payAsPlayer(t, tournamentId, 1);
  const paidTwo = await payAsPlayer(t, tournamentId, 2);
  const openOrder = await beginCheckout(t, tournamentId, 3);

  await t
    .withIdentity(organizerIdentity)
    .mutation(api.tournaments.rounds.startTournament, { tournamentId });
  await drainScheduler(t);

  expect((await orderById(t, openOrder._id)).status).toBe("canceled");
  expect(gatewayState.expired).toContain(openOrder.stripeCheckoutSessionId);
  expect((await orderById(t, paidOne)).status).toBe("paid");
  expect((await orderById(t, paidTwo)).status).toBe("paid");

  // The direct row behind the lapsed checkout is withdrawn (a pending row
  // without a live order is a stranded state: not review work, not payable,
  // and "pending" forever on a started event), the same way the webhook's
  // session expiry withdraws it — with the matching audit line. Paid seats
  // are untouched.
  const lapsed = await registrationForOrder(t, openOrder._id);
  expect(lapsed.entryStatus).toBe("cancelled");
  const facts = await t.run((ctx) =>
    ctx.db
      .query("domainEvents")
      .withIndex("by_stream_and_version", (q) => q.eq("stream", lapsed._id))
      .take(10),
  );
  expect(facts.map((row) => row.fact.kind)).toEqual([
    "payment_requested",
    "checkout_closed",
  ]);
  expect(lapsed.paymentStatus).toBe("canceled");
  expect(await paymentAuditEvents(t, tournamentId, lapsed._id)).toContain(
    "payment_expired",
  );
  expect((await registrationForOrder(t, paidOne)).entryStatus).toBe(
    "confirmed",
  );
  expect((await registrationForOrder(t, paidTwo)).entryStatus).toBe(
    "confirmed",
  );
});

test("closing registration by hand lets an open checkout finish and refuses a new one", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  const [paying, returning] = [
    await beginCheckout(t, tournamentId, 1),
    await beginCheckout(t, tournamentId, 2),
  ];
  await t
    .withIdentity(organizerIdentity)
    .mutation(api.tournaments.lifecycle.setRegistration, {
      tournamentId,
      registration: "closed",
    });
  await expect(beginCheckout(t, tournamentId, 3)).rejects.toThrow();
  expect(gatewayState.expired).toEqual([]);

  await t.mutation(internal.payments.webhooks.handleCheckoutCompleted, {
    stripeEventId: "evt_after_closing",
    orderId: paying._id,
    sessionId: paying.stripeCheckoutSessionId!,
    stripePaymentIntentId: "pi_after_closing",
    stripeChargeId: "ch_after_closing",
  });
  expect((await orderById(t, paying._id)).status).toBe("paid");
  expect((await registrationForOrder(t, paying._id)).entryStatus).toBe(
    "confirmed",
  );
  // Someone who left Stripe's page can go back to the same order.
  await t
    .withIdentity(playerIdentity(2))
    .action(api.payments.checkout.createEntryCheckout, { tournamentId });
  expect((await orderById(t, returning._id)).status).toBe("awaiting_payment");
  expect(gatewayState.refunds).toEqual([]);
});

test("seating a paid draft lapses open checkouts before it can be undone, and a player who leaves is not refunded", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  const asOwner = t.withIdentity(organizerIdentity);
  await asOwner.mutation(api.tournaments.lifecycle.updateTournamentSetup, {
    tournamentId,
    format: "draft",
  });
  const paid = await payAsPlayer(t, tournamentId, 1);
  await payAsPlayer(t, tournamentId, 2);
  const openOrder = await beginCheckout(t, tournamentId, 3);
  const phaseId = (
    await asOwner.query(api.tournaments.lifecycle.getTournamentSetup, {
      tournamentId,
    })
  ).phases[0]._id;

  await asOwner.mutation(api.tournaments.draft.startDraft, { phaseId });
  const undo = () => undoDraft(asOwner, tournamentId);
  await expect(undo()).rejects.toThrow("still closing");
  await drainScheduler(t);
  expect((await orderById(t, openOrder._id)).status).toBe("canceled");

  await expect(
    cancelRegistrationAsPlayer(t.withIdentity(playerIdentity(1)), tournamentId),
  ).rejects.toThrow("The event has started");
  await organizerDrop(asOwner, (await registrationForOrder(t, paid))._id);
  await drainScheduler(t);
  expect(gatewayState.refunds).toEqual([]);
  expect((await orderById(t, paid)).status).toBe("paid");

  await undo();
  await asOwner.mutation(api.tournaments.lifecycle.setRegistration, {
    tournamentId,
    registration: "open",
  });
  const fresh = await beginCheckout(t, tournamentId, 4);
  await drainScheduler(t);
  expect((await orderById(t, fresh._id)).status).toBe("awaiting_payment");
});

test("a sweep left over from an undone draft spares checkouts opened since", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  const asOwner = t.withIdentity(organizerIdentity);
  await asOwner.mutation(api.tournaments.lifecycle.updateTournamentSetup, {
    tournamentId,
    format: "draft",
  });
  await payAsPlayer(t, tournamentId, 1);
  await payAsPlayer(t, tournamentId, 2);
  await drainScheduler(t);
  const phaseId = (
    await asOwner.query(api.tournaments.lifecycle.getTournamentSetup, {
      tournamentId,
    })
  ).phases[0]._id;

  // Nothing was open to sweep, so the undo goes through before it runs.
  await asOwner.mutation(api.tournaments.draft.startDraft, { phaseId });
  await undoDraft(asOwner, tournamentId);
  await asOwner.mutation(api.tournaments.lifecycle.setRegistration, {
    tournamentId,
    registration: "open",
  });
  const fresh = await beginCheckout(t, tournamentId, 3);
  await drainScheduler(t);

  expect((await orderById(t, fresh._id)).status).toBe("awaiting_payment");
  expect((await registrationForOrder(t, fresh._id)).entryStatus).toBe(
    "pending",
  );
});

test("rewinding round one waits for the start sweep, which spares later checkouts", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  const asOwner = t.withIdentity(organizerIdentity);
  await payAsPlayer(t, tournamentId, 1);
  await payAsPlayer(t, tournamentId, 2);
  const old = await beginCheckout(t, tournamentId, 3);
  await asOwner.mutation(api.tournaments.rounds.startTournament, {
    tournamentId,
  });
  const rewind = () =>
    asOwner.mutation(api.tournaments.rounds.rewindLatestRound, {
      tournamentId,
    });
  await expect(rewind()).rejects.toThrow("still closing");
  await drainScheduler(t);
  expect((await orderById(t, old._id)).status).toBe("canceled");
  expect((await registrationForOrder(t, old._id)).entryStatus).toBe(
    "cancelled",
  );

  await rewind();
  await expect(beginCheckout(t, tournamentId, 4)).rejects.toThrow(
    "not open for registration",
  );
  await asOwner.mutation(api.tournaments.lifecycle.setRegistration, {
    tournamentId,
    registration: "open",
  });
  const fresh = await beginCheckout(t, tournamentId, 4);
  await drainScheduler(t);
  expect((await orderById(t, fresh._id)).status).toBe("awaiting_payment");
});

test("starting an approval-mode tournament lapses an approved-but-unpaid entry and leaves undecided applications in the queue", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId, {
    requiresApproval: true,
  });
  const asOwner = t.withIdentity(organizerIdentity);

  // Players 1 and 2: applied, approved, paid — the seated field.
  for (const n of [1, 2]) {
    const registrationId = await applyAsPlayer(t, tournamentId, n);
    await asOwner.mutation(api.tournaments.registrations.approveRegistration, {
      registrationId,
    });
    await payAsPlayer(t, tournamentId, n);
  }
  // Player 3: approved, checkout open, never pays.
  const approvedId = await applyAsPlayer(t, tournamentId, 3);
  await asOwner.mutation(api.tournaments.registrations.approveRegistration, {
    registrationId: approvedId,
  });
  const openOrder = await beginCheckout(t, tournamentId, 3);
  expect(openOrder).toMatchObject({
    purpose: "post_approval",
    registrationId: approvedId,
  });
  // Player 4: applied, never decided.
  const undecidedId = await applyAsPlayer(t, tournamentId, 4);
  // Player 5: approved, never opened Checkout (order requires_payment, no
  // session).
  const neverOpenedId = await applyAsPlayer(t, tournamentId, 5);
  await asOwner.mutation(api.tournaments.registrations.approveRegistration, {
    registrationId: neverOpenedId,
  });
  // Player 6: approved, opened Checkout, and let it expire before the
  // start — the webhook already logged that expiry and reset the order to
  // requires_payment without a session.
  const expiredEarlierId = await applyAsPlayer(t, tournamentId, 6);
  await asOwner.mutation(api.tournaments.registrations.approveRegistration, {
    registrationId: expiredEarlierId,
  });
  const expiredEarlierOrder = await beginCheckout(t, tournamentId, 6);
  await t.mutation(internal.payments.webhooks.handleCheckoutExpired, {
    stripeEventId: "evt_expired_earlier",
    orderId: expiredEarlierOrder._id,
    sessionId: expiredEarlierOrder.stripeCheckoutSessionId!,
  });
  const resetOrder = await orderById(t, expiredEarlierOrder._id);
  expect(resetOrder.status).toBe("requires_payment");
  expect(resetOrder.stripeCheckoutSessionId).toBeUndefined();
  expect(
    await countAuditEvents(
      t,
      tournamentId,
      expiredEarlierId,
      "payment_expired",
    ),
  ).toBe(1);

  await asOwner.mutation(api.tournaments.rounds.startTournament, {
    tournamentId,
  });
  await drainScheduler(t);

  // The approval lapsed: its order closed for good (unlike a session
  // expiry, which keeps the approval payable), so the row is withdrawn
  // rather than left "pending" with nothing to pay.
  expect((await orderById(t, openOrder._id)).status).toBe("canceled");
  const lapsed = await t.run(
    async (ctx) => (await ctx.db.get("tournamentRegistrations", approvedId))!,
  );
  expect(lapsed.entryStatus).toBe("cancelled");
  expect(lapsed.awaitingReview).toBeUndefined();
  expect(await paymentAuditEvents(t, tournamentId, approvedId)).toContain(
    "payment_expired",
  );

  // Approvals with no live session lapse the same way, but without a
  // "checkout expired" line: one never opened Checkout, and the other's
  // expiry was already logged by the webhook.
  for (const [registrationId, orderId] of [
    [neverOpenedId, null],
    [expiredEarlierId, expiredEarlierOrder._id],
  ] as const) {
    const row = await t.run(
      async (ctx) =>
        (await ctx.db.get("tournamentRegistrations", registrationId))!,
    );
    expect(row.entryStatus).toBe("cancelled");
    expect(row.awaitingReview).toBeUndefined();
    if (orderId) {
      expect((await orderById(t, orderId)).status).toBe("canceled");
    }
  }
  expect(
    await countAuditEvents(t, tournamentId, neverOpenedId, "payment_expired"),
  ).toBe(0);
  expect(
    await countAuditEvents(
      t,
      tournamentId,
      expiredEarlierId,
      "payment_expired",
    ),
  ).toBe(1);

  // The undecided application has no order, so the sweep never sees it:
  // it stays in the review queue exactly as before.
  const undecided = await t.run(
    async (ctx) => (await ctx.db.get("tournamentRegistrations", undecidedId))!,
  );
  expect(undecided).toMatchObject({
    entryStatus: "pending",
    awaitingReview: true,
  });
  expect(undecided.paymentStatus).toBeUndefined();
});

test("hard deletion refuses while payments are unsettled and proceeds after the cancel sweep", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  await payAsPlayer(t, tournamentId, 1);
  const asOwner = t.withIdentity(organizerIdentity);
  await rawSeed(
    t,
    "only a test event may be deleted once published, and a test event cannot charge an entry fee through the public seam; this scenario exercises the money guard that sits behind the deletion gate",
    async (ctx) => {
      await ctx.db.patch("tournaments", tournamentId, { isTestEvent: true });
    },
  );

  await expect(
    asOwner.mutation(api.tournaments.lifecycle.deleteTournament, {
      tournamentId,
    }),
  ).rejects.toThrow("still holds player payments");

  await asOwner.mutation(api.tournaments.lifecycle.cancelTournament, {
    tournamentId,
  });
  await drainScheduler(t);

  // A refund whose outcome is unknown is still unsettled money: deleting
  // the event would erase the only record of it. The event is already
  // cancelled, so "let payments settle" would be a dead end; the message
  // names the status check instead.
  const refund = await t.run(async (ctx) =>
    (
      await ctx.db
        .query("paymentRefunds")
        .withIndex("by_tournamentId_and_status", (q) =>
          q.eq("tournamentId", tournamentId).eq("status", "succeeded"),
        )
        .take(1)
    ).at(0),
  );
  await t.run(async (ctx) => {
    await ctx.db.patch("paymentRefunds", refund!._id, {
      status: "needs_attention",
    });
  });
  await expect(
    asOwner.mutation(api.tournaments.lifecycle.deleteTournament, {
      tournamentId,
    }),
  ).rejects.toThrow(
    "This tournament has a refund that needs attention. An owner or admin can check its status in payout settings",
  );
  await t.run(async (ctx) => {
    await ctx.db.patch("paymentRefunds", refund!._id, { status: "succeeded" });
  });

  await asOwner.mutation(api.tournaments.lifecycle.deleteTournament, {
    tournamentId,
  });
  await drainScheduler(t);
  expect(
    await t.run(async (ctx) => ctx.db.get("tournaments", tournamentId)),
  ).toBeNull();
});

test("a disputed order is excluded from the payout", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);

  await payAsPlayer(t, tournamentId, 1);
  const disputedOrderId = await payAsPlayer(t, tournamentId, 2);
  const disputedCharge = (await orderById(t, disputedOrderId)).stripeChargeId!;

  await t.mutation(internal.payments.webhooks.handleDisputeCreated, {
    stripeEventId: "evt_dispute_1",
    stripeChargeId: disputedCharge,
  });
  expect((await orderById(t, disputedOrderId)).status).toBe("disputed");

  await t.run(async (ctx) => {
    await ctx.db.patch("tournaments", tournamentId, {
      lifecycle: "completed",
      updatedAt: Date.now(),
    });
  });
  await t.mutation(internal.payments.payouts.startPayoutSweep, {
    tournamentId,
  });
  await drainScheduler(t);

  expect(gatewayState.transfers).toHaveLength(1);
  expect(gatewayState.transfers[0]!.amountCents).toBe(2000);
  expect(gatewayState.transfers[0]!.sourceChargeId).not.toBe(disputedCharge);

  const auditTypes = await t.run(async (ctx) =>
    (
      await ctx.db
        .query("tournamentAuditEvents")
        .withIndex("by_tournamentId", (q) => q.eq("tournamentId", tournamentId))
        .take(64)
    ).map((row) => row.event.type),
  );
  expect(auditTypes).toContain("order_disputed");
});
