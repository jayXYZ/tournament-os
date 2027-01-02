/// <reference types="vite/client" />
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { patchOrder } from "./model/payments";
import * as seats from "./model/seats";
import { ACCOUNT_NAME_REQUIRED } from "./model/users";
import type { EntryCheckoutOutcome } from "./payments/checkout";
import {
  cancelRegistrationAsPlayer,
  insertLinkedParticipant,
  organizerIdentity,
  paymentReturnForPlayer,
  rawSeed,
  reviewOrganizerDrop,
  registrationOf,
  seedOrganizer,
  tournamentState,
} from "./specHelpers";
import { createConvexTest, lastSeatRowFirst } from "./specHelpers.runtime";
import type { TestConvex } from "convex-test";
import type schema from "./schema";

// Paid registration end to end at the mutation level: checkout begin/attach,
// webhook fulfillment with the capacity re-check, expiry, the approval-mode
// pay-after-approval flow, and the fee freeze. The Stripe gateway is mocked;
// every state change under test is a Convex mutation.

const gatewayState = vi.hoisted(() => ({
  origin: "https://app.test",
  key: "rk_test_fake",
  configured: true,
  sessions: [] as Array<Record<string, unknown>>,
  expired: [] as Array<string>,
  expiryAttempts: [] as Array<string>,
  refunds: [] as Array<{ chargeId: string; amountCents: number }>,
  nextSessionNumber: 1,
  failCreate: false,
  // When set, expireCheckoutSession throws and the status probe reports this
  // value — simulating a session Stripe refuses to expire.
  unexpirableStatus: null as "open" | "complete" | "expired" | null,
}));

vi.mock("./stripe/config", async (importOriginal) => {
  const original = await importOriginal<typeof import("./stripe/config")>();
  return {
    ...original,
    requireStripeSecretKey: () => gatewayState.key,
    requireWebAppOrigin: () => gatewayState.origin,
    isStripeConfigured: () => gatewayState.configured,
  };
});

vi.mock("./stripe/client", () => ({
  getStripeGateway: () => ({
    createCheckoutSession: async (args: Record<string, unknown>) => {
      if (gatewayState.failCreate) throw new Error("Session creation failed");
      gatewayState.sessions.push(args);
      const sessionId = `cs_test_${gatewayState.nextSessionNumber++}`;
      return { sessionId, url: `https://checkout.stripe.test/${sessionId}` };
    },
    expireCheckoutSession: async (args: { sessionId: string }) => {
      gatewayState.expiryAttempts.push(args.sessionId);
      if (gatewayState.unexpirableStatus) {
        throw new Error("This Checkout Session cannot be expired");
      }
      gatewayState.expired.push(args.sessionId);
    },
    retrieveCheckoutSessionStatus: async () =>
      gatewayState.unexpirableStatus ?? "expired",
    createRefund: async (args: { chargeId: string; amountCents: number }) => {
      gatewayState.refunds.push(args);
      return {
        stripeRefundId: `re_test_${gatewayState.refunds.length}`,
        status: "succeeded" as const,
      };
    },
    findRefundForRow: async () => null,
  }),
}));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

beforeEach(() => {
  // Hold scheduled refunds and expiries. On real timers they can outlive
  // their test and reach a later test's gatewayState.
  vi.useFakeTimers();
  gatewayState.origin = "https://app.test";
  gatewayState.key = "rk_test_fake";
  gatewayState.configured = true;
  gatewayState.sessions = [];
  gatewayState.expired = [];
  gatewayState.expiryAttempts = [];
  gatewayState.refunds = [];
  gatewayState.failCreate = false;
  gatewayState.nextSessionNumber = 1;
  gatewayState.unexpirableStatus = null;
});

const START_DATE = Date.UTC(2027, 5, 12, 17, 0, 0);

// The Checkout URL a begun checkout redirects to. A checkout that answered
// with an enrolled seat instead (EntryCheckoutOutcome "registered") is a
// test failure here, not a missing URL.
function checkoutUrl(outcome: EntryCheckoutOutcome): string {
  if (outcome.kind !== "checkout") {
    throw new Error(`Expected a checkout, got ${outcome.kind}`);
  }
  return outcome.url;
}

// The begin mutation on its own, narrowed to the checkout it filed — the
// order and attempt token the attach tests drive by hand. A begin that
// answered with an enrolled seat instead is a test failure here.
async function beginCheckout(
  asPlayer: ReturnType<TestConvex<typeof schema>["withIdentity"]>,
  args: { tournamentId: Id<"tournaments">; inviteCode?: string },
) {
  const begin = await asPlayer.mutation(
    internal.payments.checkout.beginEntryCheckout,
    args,
  );
  if (begin.kind !== "checkout") {
    throw new Error(`Expected a checkout, got ${begin.kind}`);
  }
  return begin;
}

function playerIdentity(n: number) {
  return {
    issuer: "https://convex.test",
    subject: `player-${n}`,
    tokenIdentifier: `https://convex.test|player-${n}`,
    email: `player${n}@example.test`,
    name: `Player ${n}`,
  };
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

async function seedPaidTournament(
  t: TestConvex<typeof schema>,
  organizationId: Id<"organizations">,
  overrides?: {
    playerCapacity?: number;
    requiresApproval?: boolean;
    collect?: boolean;
    automaticWaitlist?: boolean;
  },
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
      name: "Paid Cup",
      startDate: START_DATE,
      playerCapacity: overrides?.playerCapacity ?? 16,
      format: "modern",
      isTestEvent: false,
      phases: [{ phaseOrder: 1, phaseRoundMode: "dynamic" }],
    },
  );
  await asOwner.mutation(api.tournaments.lifecycle.updateTournamentSetup, {
    tournamentId,
    entryFeeCents: 2000,
    automaticWaitlist: overrides?.automaticWaitlist,
    registrationRequiresApproval: overrides?.requiresApproval ?? false,
    registrationFields: overrides?.collect
      ? {
          expected: null,
          next: { publisher: "required", eligibility: "optional" },
        }
      : undefined,
  });
  await asOwner.mutation(api.tournaments.lifecycle.publishTournament, {
    tournamentId,
  });
  return tournamentId;
}

// The review queue as the organizer's Registrations tab sees it — the
// badge count, the "Pending review" filter (list and search), and the
// unfiltered history for contrast — reduced to each row's entry and payment
// state.
async function reviewQueue(
  t: TestConvex<typeof schema>,
  tournamentId: Id<"tournaments">,
) {
  const asOwner = t.withIdentity(organizerIdentity);
  const summarize = (
    rows: Array<{
      registration: Doc<"tournamentRegistrations">;
      paymentStatus: Doc<"paymentOrders">["status"] | null;
    }>,
  ) =>
    rows.map((row) => ({
      entryStatus: row.registration.entryStatus,
      paymentStatus: row.paymentStatus,
    }));
  const count = await asOwner.query(
    api.tournaments.registrations.getPendingReviewCount,
    { tournamentId },
  );
  const listed = await asOwner.query(
    api.tournaments.registrations.listRegistrationPage,
    {
      tournamentId,
      filter: "awaiting_review",
      paginationOpts: { numItems: 100, cursor: null },
    },
  );
  const searched = await asOwner.query(
    api.tournaments.registrations.searchRegistrations,
    { tournamentId, search: "Player", filter: "awaiting_review" },
  );
  const history = await asOwner.query(
    api.tournaments.registrations.listRegistrationPage,
    { tournamentId, paginationOpts: { numItems: 100, cursor: null } },
  );
  return {
    count,
    listed: summarize(listed.page),
    searched: summarize(searched),
    history: summarize(history.page),
  };
}

async function latestOrderFor(
  t: TestConvex<typeof schema>,
  tournamentId: Id<"tournaments">,
  playerN: number,
): Promise<Doc<"paymentOrders">> {
  return await latestOrderForIdentity(
    t,
    tournamentId,
    playerIdentity(playerN).tokenIdentifier,
  );
}

async function latestOrderForIdentity(
  t: TestConvex<typeof schema>,
  tournamentId: Id<"tournaments">,
  tokenIdentifier: string,
): Promise<Doc<"paymentOrders">> {
  return await t.run(async (ctx) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_tokenIdentifier", (q) =>
        q.eq("tokenIdentifier", tokenIdentifier),
      )
      .unique();
    const participant = await ctx.db
      .query("participants")
      .withIndex("by_userId", (q) => q.eq("userId", user!._id))
      .unique();
    const registration = await ctx.db
      .query("tournamentRegistrations")
      .withIndex("by_tournamentId_and_participantId", (q) =>
        q
          .eq("tournamentId", tournamentId)
          .eq("participantId", participant!._id),
      )
      .unique();
    const orders = await ctx.db
      .query("paymentOrders")
      .withIndex("by_registrationId", (q) =>
        q.eq("registrationId", registration!._id),
      )
      .order("desc")
      .take(8);
    return orders[0]!;
  });
}

async function completePayment(
  t: TestConvex<typeof schema>,
  order: Doc<"paymentOrders">,
  eventSuffix: string,
) {
  await t.mutation(internal.payments.webhooks.handleCheckoutCompleted, {
    stripeEventId: `evt_${eventSuffix}`,
    orderId: order._id,
    sessionId: order.stripeCheckoutSessionId!,
    stripePaymentIntentId: `pi_${eventSuffix}`,
    stripeChargeId: `ch_${eventSuffix}`,
  });
}

async function tournamentDoc(
  t: TestConvex<typeof schema>,
  tournamentId: Id<"tournaments">,
) {
  return await t.run(
    async (ctx) => (await tournamentState(ctx, tournamentId))!,
  );
}

test("registerSelf refuses direct registration on a paid event", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  await insertPlayerUser(t, 1);

  await expect(
    t
      .withIdentity(playerIdentity(1))
      .mutation(api.tournaments.registrations.registerSelf, { tournamentId }),
  ).rejects.toThrow("register through the payment checkout");
});

test("players paying together use different rows of seats", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId, {
    playerCapacity: 40,
  });
  await insertPlayerUser(t, 1);
  const random = lastSeatRowFirst();
  const spread = vi.spyOn(seats, "spreadSeats");
  try {
    const player = t.withIdentity(playerIdentity(1));
    await beginCheckout(player, { tournamentId });
    expect(spread).toHaveBeenCalledTimes(1);
    checkoutUrl(
      await player.action(api.payments.checkout.createEntryCheckout, {
        tournamentId,
      }),
    );
    await completePayment(t, await latestOrderFor(t, tournamentId, 1), "one");
  } finally {
    random.mockRestore();
    spread.mockRestore();
  }
  const rows = await t.run((ctx) => ctx.db.query("seatCounts").collect());
  expect(rows).toMatchObject([{ ownerId: tournamentId, shard: 2, taken: 1 }]);
});

test("direct paid registration: checkout, webhook confirm, idempotent redelivery", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  await insertPlayerUser(t, 1);
  const asPlayer = t.withIdentity(playerIdentity(1));

  const url = checkoutUrl(
    await asPlayer.action(api.payments.checkout.createEntryCheckout, {
      tournamentId,
    }),
  );
  expect(url).toMatch(/^https:\/\/checkout\.stripe\.test\//);

  // Session created with the plan's separate-charges shape.
  const sessionArgs = gatewayState.sessions[0]!;
  const eventUrl = `https://app.test/tournaments/${(await tournamentDoc(t, tournamentId)).publicCode}`;
  expect(sessionArgs).toMatchObject({
    successUrl: `${eventUrl}/payment?session_id={CHECKOUT_SESSION_ID}`,
    cancelUrl: eventUrl,
  });
  expect(sessionArgs.totalCents).toBe(2194);
  expect(sessionArgs.transferGroup).toMatch(/^order:/);
  expect(sessionArgs.successUrl).toContain(
    "/payment?session_id={CHECKOUT_SESSION_ID}",
  );

  let order = await latestOrderFor(t, tournamentId, 1);
  expect(
    await paymentReturnForPlayer(asPlayer, { tournamentId }),
  ).toMatchObject({
    entry: { entryStatus: "pending" },
    order: { orderId: order._id, status: "awaiting_payment" },
  });
  expect(order.status).toBe("awaiting_payment");
  expect(order.amountBreakdown).toMatchObject({
    entryFeeCents: 2000,
    platformFeeCents: 100,
    processingFeeCents: 94,
    totalCents: 2194,
  });
  const beforeConfirm = await tournamentDoc(t, tournamentId);
  expect(beforeConfirm.confirmedRegistrationCount).toBe(0);
  // The pending row a direct checkout files is awaiting its payment, not a
  // decision — approval is off — so it is in the history but not the
  // review queue, and the badge stays quiet.
  expect(await reviewQueue(t, tournamentId)).toEqual({
    count: { count: 0, capped: false },
    listed: [],
    searched: [],
    history: [{ entryStatus: "pending", paymentStatus: "awaiting_payment" }],
  });

  await completePayment(t, order, "one");
  order = await latestOrderFor(t, tournamentId, 1);
  expect(order.status).toBe("paid");
  expect(order.stripeChargeId).toBe("ch_one");
  expect(
    await paymentReturnForPlayer(asPlayer, { tournamentId }),
  ).toMatchObject({
    entry: { entryStatus: "confirmed" },
    order: { orderId: order._id, status: "paid" },
  });
  // The player gets the cost and cancellation policy, even when the stored
  // order also has checkout, charge, intent and account identifiers.
  const args = { tournamentId };
  expect(
    await asPlayer.query(api.payments.queries.getMyEntryOrder, args),
  ).toEqual({
    orderId: order._id,
    status: "paid",
    purpose: "registration",
    cancelOutcomes: { before: "full_refund", after: "full_refund" },
    amountBreakdown: {
      entryFeeCents: 2000,
      platformFeeCents: 100,
      processingFeeCents: 94,
      totalCents: 2194,
      currency: "usd",
    },
  });
  expect(await t.query(api.payments.queries.getMyEntryOrder, args)).toBeNull();

  const registration = await t.run(
    async (ctx) =>
      (await ctx.db.get(
        "tournamentRegistrations",
        order.registrationId as Id<"tournamentRegistrations">,
      ))!,
  );
  expect(registration.entryStatus).toBe("confirmed");
  expect(registration.participationStatus).toBe("active");
  expect(
    (await tournamentDoc(t, tournamentId)).confirmedRegistrationCount,
  ).toBe(1);

  // An ordinary paid seat was never claimed.
  await expect(
    asPlayer.action(api.payments.checkout.createEntryCheckout, {
      tournamentId,
    }),
  ).rejects.toThrow("Already registered");
  expect(gatewayState.sessions).toHaveLength(1);

  // Redelivery of the same event id is an exact no-op.
  await completePayment(t, order, "one");
  expect(
    (await tournamentDoc(t, tournamentId)).confirmedRegistrationCount,
  ).toBe(1);

  const auditTypes = await t.run(async (ctx) =>
    (
      await ctx.db
        .query("tournamentAuditEvents")
        .withIndex("by_tournamentId", (q) => q.eq("tournamentId", tournamentId))
        .take(64)
    ).map((row) => row.event.type),
  );
  expect(auditTypes).toContain("payment_completed");
  expect(auditTypes).toContain("player_registered");
});

test("a checkout by an identity without a name is refused before any order is filed", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  // The checkout's identity hop signs the caller in (ensureCurrentUser), and
  // a first sign-in without a name is refused there — an account always has
  // one — so no account, registration, or order comes of the attempt.
  const nameless = {
    issuer: "https://convex.test",
    subject: "nameless",
    tokenIdentifier: "https://convex.test|nameless",
    email: "nameless@example.test",
  };

  await expect(
    t
      .withIdentity(nameless)
      .action(api.payments.checkout.createEntryCheckout, { tournamentId }),
  ).rejects.toThrow(ACCOUNT_NAME_REQUIRED);

  const filed = await t.run(async (ctx) => ({
    users: await ctx.db
      .query("users")
      .withIndex("by_tokenIdentifier", (q) =>
        q.eq("tokenIdentifier", nameless.tokenIdentifier),
      )
      .collect(),
    registrations: await ctx.db
      .query("tournamentRegistrations")
      .withIndex("by_tournamentId_and_tournamentStartDate", (q) =>
        q.eq("tournamentId", tournamentId),
      )
      .collect(),
    orders: await ctx.db.query("paymentOrders").collect(),
  }));
  expect(filed).toEqual({ users: [], registrations: [], orders: [] });
});

// convex-test serializes mutations, so the race is driven as an explicit
// interleaving: all three payments complete against a two-seat field, in the
// arbitrary order the webhooks would land in. True wire-level concurrency
// reduces to exactly this — each handler is one serializable transaction.
test("capacity race: the losing payment is auto-refunded in full", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId, {
    playerCapacity: 2,
  });

  for (const n of [1, 2, 3]) {
    await insertPlayerUser(t, n);
    await t
      .withIdentity(playerIdentity(n))
      .action(api.payments.checkout.createEntryCheckout, { tournamentId });
  }
  for (const n of [1, 2, 3]) {
    const order = await latestOrderFor(t, tournamentId, n);
    await completePayment(t, order, `p${n}`);
  }

  expect(
    (await tournamentDoc(t, tournamentId)).confirmedRegistrationCount,
  ).toBe(2);
  const loserOrder = await latestOrderFor(t, tournamentId, 3);
  expect(loserOrder.status).toBe("paid");
  const loserRegistration = await registrationOf(t, loserOrder);
  expect(loserRegistration.entryStatus).toBe("cancelled");
  const loser = t.withIdentity(playerIdentity(3));
  expect(await paymentReturnForPlayer(loser, { tournamentId })).toMatchObject({
    entry: { entryStatus: "cancelled" },
    order: { orderId: loserOrder._id, status: "paid", cancelOutcome: null },
  });

  const nativeStatus = async () =>
    t
      .withIdentity(playerIdentity(3))
      .query(api.payments.queries.getMyEntryPayment, {
        publicCode: (await tournamentDoc(t, tournamentId)).publicCode,
        expectedSubject: playerIdentity(3).subject,
      });
  expect(await nativeStatus()).toMatchObject({
    confirmed: false,
    order: { status: "paid" },
  });
  const refund = await t.run(async (ctx) =>
    (
      await ctx.db
        .query("paymentRefunds")
        .withIndex("by_orderId", (q) => q.eq("orderId", loserOrder._id))
        .take(4)
    ).at(0),
  );
  expect(refund).toMatchObject({
    kind: "full",
    reason: "seat_unavailable",
    amountCents: 2194,
    absorbedFeeCents: 0,
    status: "pending",
  });

  await t.action(internal.payments.refunds.executeRefund, {
    refundId: refund!._id,
  });
  expect(gatewayState.refunds).toHaveLength(1);
  expect(gatewayState.refunds[0]).toMatchObject({
    chargeId: "ch_p3",
    amountCents: 2194,
  });
  expect(await nativeStatus()).toMatchObject({
    confirmed: false,
    order: { status: "refunded" },
  });
  const settledOrder = await latestOrderFor(t, tournamentId, 3);
  expect(settledOrder.status).toBe("refunded");
  expect(await paymentReturnForPlayer(loser, { tournamentId })).toMatchObject({
    entry: { entryStatus: "cancelled" },
    order: { orderId: loserOrder._id, status: "refunded", cancelOutcome: null },
  });
});

test("a checkout already opening when the organization is suspended never becomes payable", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  await insertPlayerUser(t, 1);
  const { orderId, checkoutAttempt } = await beginCheckout(
    t.withIdentity(playerIdentity(1)),
    { tournamentId },
  );
  await t.mutation(internal.organizationReviews.suspend, {
    organizationId,
    reviewer: "Operator",
    reason: "Impersonation",
  });
  await t.mutation(internal.organizationReviews.copySuspension, {
    organizationId,
    table: "tournaments",
  });
  expect(
    await t.mutation(internal.payments.checkout.attachCheckoutSession, {
      orderId,
      stripeCheckoutSessionId: "cs_late",
      checkoutAttempt,
    }),
  ).toBe(false);
});

test("a sweep that runs late spares a checkout when the reopened event is suspended", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  await insertPlayerUser(t, 1);
  await t
    .withIdentity(playerIdentity(1))
    .action(api.payments.checkout.createEntryCheckout, { tournamentId });
  await t.mutation(internal.organizationReviews.suspend, {
    organizationId,
    reviewer: "Operator",
    reason: "Impersonation",
  });
  await t.mutation(internal.organizationReviews.copySuspension, {
    organizationId,
    table: "tournaments",
  });
  await t.mutation(internal.payments.refunds.closeOpenOrdersSweep, {
    tournamentId,
  });
  expect(await latestOrderFor(t, tournamentId, 1)).toMatchObject({
    status: "awaiting_payment",
  });
});

test("a payment that lands after suspension is refunded, and no new checkout starts", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  await insertPlayerUser(t, 1);
  await insertPlayerUser(t, 2);
  const player = t.withIdentity(playerIdentity(1));
  await player.action(api.payments.checkout.createEntryCheckout, {
    tournamentId,
  });
  const order = await latestOrderFor(t, tournamentId, 1);
  await t.mutation(internal.organizationReviews.suspend, {
    organizationId,
    reviewer: "Operator",
    reason: "Impersonation",
  });
  await t.mutation(internal.organizationReviews.copySuspension, {
    organizationId,
    table: "tournaments",
  });

  await expect(
    t
      .withIdentity(playerIdentity(2))
      .action(api.payments.checkout.createEntryCheckout, { tournamentId }),
  ).rejects.toThrow("not open for registration");
  await completePayment(t, order, "p1");
  expect(
    await player.query(api.tournaments.registrations.getMyRegistration, {
      tournamentId,
    }),
  ).not.toMatchObject({ entryStatus: "confirmed" });
  expect(
    await t.run((ctx) =>
      ctx.db
        .query("paymentRefunds")
        .withIndex("by_orderId", (q) => q.eq("orderId", order._id))
        .collect(),
    ),
  ).toMatchObject([{ kind: "full", reason: "seat_unavailable" }]);
});

test("no checkout starts once registration's closing time passes, but an open order can still be paid", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  await insertPlayerUser(t, 1);
  await insertPlayerUser(t, 2);
  const closesAt = Date.now() + 60_000;
  await t
    .withIdentity(organizerIdentity)
    .mutation(api.tournaments.lifecycle.updateTournamentSetup, {
      tournamentId,
      registrationClosesAt: closesAt,
    });
  const checkout = (n: number) =>
    t
      .withIdentity(playerIdentity(n))
      .action(api.payments.checkout.createEntryCheckout, { tournamentId });
  await checkout(1);
  // The clock moves without the closing job, which can run late.
  vi.setSystemTime(closesAt);
  expect((await tournamentDoc(t, tournamentId)).registration).toBe("open");
  await expect(checkout(2)).rejects.toThrow("not open for registration");
  await checkout(1);
  await completePayment(t, await latestOrderFor(t, tournamentId, 1), "p1");
  expect(
    await t
      .withIdentity(playerIdentity(1))
      .query(api.tournaments.registrations.getMyRegistration, { tournamentId }),
  ).toMatchObject({ entryStatus: "confirmed" });
});

test("concurrent checkouts: the newest attempt's attach wins and the stale one is refused", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  await insertPlayerUser(t, 1);
  const asPlayer = t.withIdentity(playerIdentity(1));

  // Both begins run before either attach — the double-click interleaving.
  const beginA = await beginCheckout(asPlayer, { tournamentId });
  const beginB = await beginCheckout(asPlayer, { tournamentId });
  expect(beginB.orderId).toBe(beginA.orderId);
  // Each begin persists its own attempt token — the Stripe idempotency
  // scope, so two attempts can never be handed the same session.
  expect(beginB.checkoutAttempt).toBe(beginA.checkoutAttempt + 1);
  expect(beginA.existingSessionId).toBeNull();
  expect(beginB.existingSessionId).toBeNull();

  const attachedA = await t.mutation(
    internal.payments.checkout.attachCheckoutSession,
    {
      orderId: beginA.orderId,
      stripeCheckoutSessionId: "cs_race_a",
      checkoutAttempt: beginA.checkoutAttempt,
    },
  );
  const attachedB = await t.mutation(
    internal.payments.checkout.attachCheckoutSession,
    {
      orderId: beginB.orderId,
      stripeCheckoutSessionId: "cs_race_b",
      checkoutAttempt: beginB.checkoutAttempt,
    },
  );
  expect(attachedA).toBe(false);
  expect(attachedB).toBe(true);

  // The winner's session survives, so its payment fulfills normally instead
  // of arriving at the webhook unrecognized.
  let order = await latestOrderFor(t, tournamentId, 1);
  expect(order.stripeCheckoutSessionId).toBe("cs_race_b");
  await completePayment(t, order, "race");
  order = await latestOrderFor(t, tournamentId, 1);
  expect(order.status).toBe("paid");
  const registration = await registrationOf(t, order);
  expect(registration.entryStatus).toBe("confirmed");
});

test("a paid session the order no longer owns is refunded, never silently discarded", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  await insertPlayerUser(t, 1);
  const asPlayer = t.withIdentity(playerIdentity(1));

  await asPlayer.action(api.payments.checkout.createEntryCheckout, {
    tournamentId,
  });
  let order = await latestOrderFor(t, tournamentId, 1);
  await completePayment(t, order, "kept");
  order = await latestOrderFor(t, tournamentId, 1);
  expect(order.status).toBe("paid");
  expect(order.stripeChargeId).toBe("ch_kept");

  // The duplicate-session race: a second successful charge arrives for the
  // same order on a session it does not carry (the invariant-violation case
  // the checkout supersede-proof is meant to exclude). The order's own
  // payment must stand untouched and the stray money must come back.
  await t.mutation(internal.payments.webhooks.handleCheckoutCompleted, {
    stripeEventId: "evt_stray",
    orderId: order._id,
    sessionId: "cs_stray_session",
    stripePaymentIntentId: "pi_stray",
    stripeChargeId: "ch_stray",
  });

  order = await latestOrderFor(t, tournamentId, 1);
  expect(order.status).toBe("paid");
  expect(order.stripeChargeId).toBe("ch_kept");
  const registration = await registrationOf(t, order);
  expect(registration.entryStatus).toBe("confirmed");
  expect(
    (await tournamentDoc(t, tournamentId)).confirmedRegistrationCount,
  ).toBe(1);

  const refunds = await t.run(
    async (ctx) =>
      await ctx.db
        .query("paymentRefunds")
        .withIndex("by_orderId", (q) => q.eq("orderId", order._id))
        .take(8),
  );
  expect(refunds).toHaveLength(1);
  expect(refunds[0]).toMatchObject({
    kind: "full",
    reason: "seat_unavailable",
    amountCents: 2194,
    stripeChargeId: "ch_stray",
    status: "pending",
  });

  // The executor refunds the stray charge, not the order's recorded one,
  // and settling it leaves the order paid.
  await t.action(internal.payments.refunds.executeRefund, {
    refundId: refunds[0]!._id,
  });
  expect(gatewayState.refunds).toHaveLength(1);
  expect(gatewayState.refunds[0]).toMatchObject({
    chargeId: "ch_stray",
    amountCents: 2194,
  });
  order = await latestOrderFor(t, tournamentId, 1);
  expect(order.status).toBe("paid");

  // A second completion event for the same stray charge (completed +
  // async_payment_succeeded arrive as distinct event ids) refunds once.
  await t.mutation(internal.payments.webhooks.handleCheckoutCompleted, {
    stripeEventId: "evt_stray_redelivery",
    orderId: order._id,
    sessionId: "cs_stray_session",
    stripePaymentIntentId: "pi_stray",
    stripeChargeId: "ch_stray",
  });
  const refundsAfter = await t.run(
    async (ctx) =>
      await ctx.db
        .query("paymentRefunds")
        .withIndex("by_orderId", (q) => q.eq("orderId", order._id))
        .take(8),
  );
  expect(refundsAfter).toHaveLength(1);
});

test("attach refuses an order a webhook closed mid-flight", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  await insertPlayerUser(t, 1);
  const asPlayer = t.withIdentity(playerIdentity(1));

  const begin = await beginCheckout(asPlayer, { tournamentId });
  await t.run(async (ctx) => {
    const order = (await ctx.db.get("paymentOrders", begin.orderId))!;
    await patchOrder(ctx, order, { status: "canceled" });
  });

  const attached = await t.mutation(
    internal.payments.checkout.attachCheckoutSession,
    {
      orderId: begin.orderId,
      stripeCheckoutSessionId: "cs_after_close",
      checkoutAttempt: begin.checkoutAttempt,
    },
  );
  expect(attached).toBe(false);
  const order = await latestOrderFor(t, tournamentId, 1);
  expect(order.status).toBe("canceled");
  expect(order.stripeCheckoutSessionId).toBeUndefined();
});

test("a session Stripe cannot expire blocks the replacement checkout", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  await insertPlayerUser(t, 1);
  const asPlayer = t.withIdentity(playerIdentity(1));

  await asPlayer.action(api.payments.checkout.createEntryCheckout, {
    tournamentId,
  });
  let order = await latestOrderFor(t, tournamentId, 1);
  expect(order.stripeCheckoutSessionId).toBe("cs_test_1");

  // The first session completed (payment racing the webhook), so it can
  // neither be expired nor safely replaced.
  gatewayState.unexpirableStatus = "complete";
  await expect(
    asPlayer.action(api.payments.checkout.createEntryCheckout, {
      tournamentId,
    }),
  ).rejects.toThrow("still being processed");
  expect(gatewayState.sessions).toHaveLength(1);
  // The begin already detached the superseded session, so the order sits
  // open and a racing payment still matches the detached session.
  order = await latestOrderFor(t, tournamentId, 1);
  expect(order.status).toBe("requires_payment");
  expect(order.stripeCheckoutSessionId).toBeUndefined();
  // The detach parks the session rather than forgetting it, so retries keep
  // having to prove it dead.
  expect(order.supersededSessionId).toBe("cs_test_1");

  // A retry while the charge is still in flight is blocked the same way —
  // no second session is ever minted over a live charge.
  await expect(
    asPlayer.action(api.payments.checkout.createEntryCheckout, {
      tournamentId,
    }),
  ).rejects.toThrow("still being processed");
  expect(gatewayState.sessions).toHaveLength(1);

  // Once the session is proven dead, the retry mints its replacement.
  gatewayState.unexpirableStatus = null;
  await asPlayer.action(api.payments.checkout.createEntryCheckout, {
    tournamentId,
  });
  order = await latestOrderFor(t, tournamentId, 1);
  expect(order.stripeCheckoutSessionId).toBe("cs_test_2");
  expect(order.supersededSessionId).toBeUndefined();
});

test("a failed mint after expiry still requires proof on the next retry", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  await insertPlayerUser(t, 1);
  const player = t.withIdentity(playerIdentity(1));
  const start = () =>
    player.action(api.payments.checkout.createEntryCheckout, { tournamentId });
  await start();
  gatewayState.failCreate = true;
  await expect(start()).rejects.toThrow("Session creation failed");
  expect(gatewayState.expired).toEqual(["cs_test_1"]);
  const parked = await latestOrderFor(t, tournamentId, 1);
  expect(parked.supersededSessionId).toBe("cs_test_1");
  await t.mutation(internal.payments.webhooks.handleCheckoutExpired, {
    stripeEventId: "evt_expiry",
    orderId: parked._id,
    sessionId: "cs_test_1",
  });
  expect(await latestOrderFor(t, tournamentId, 1)).toEqual(parked);
  gatewayState.failCreate = false;
  gatewayState.unexpirableStatus = "expired";
  await start();
  expect(gatewayState.expiryAttempts).toEqual(["cs_test_1", "cs_test_1"]);
  expect(await latestOrderFor(t, tournamentId, 1)).toMatchObject({
    _id: parked._id,
    checkoutAttempt: 3,
    stripeCheckoutSessionId: "cs_test_2",
  });
});

test.each(["ordinary approval", "timed offer", "expired offer"])(
  "async failure during a retry respects the %s",
  async (scenario) => {
    const automaticWaitlist = scenario !== "ordinary approval";
    vi.useFakeTimers();
    try {
      const t = createConvexTest();
      const { organizationId } = await seedOrganizer(t);
      const tournamentId = await seedPaidTournament(t, organizationId, {
        requiresApproval: true,
        automaticWaitlist,
        collect: true,
      });
      const player = t.withIdentity(playerIdentity(1));
      const registrationId = await player.mutation(
        api.tournaments.registrations.registerSelf,
        {
          tournamentId,
          answers: { publisherId: "SYN-APPROVAL" },
        },
      );
      const entry = () =>
        t.run((ctx) => ctx.db.get("tournamentRegistrations", registrationId));
      await t
        .withIdentity(organizerIdentity)
        .mutation(api.tournaments.registrations.approveRegistration, {
          registrationId,
          expectedRevision: (await entry())?.admissionRevision,
        });
      const approved = await entry();
      const args = {
        tournamentId,
        expectedRevision: approved?.admissionRevision,
      };
      const start = () =>
        player.action(api.payments.checkout.createEntryCheckout, args);
      const read = () => latestOrderFor(t, tournamentId, 1);
      await start();
      const original = await read();
      expect(original.purpose).toBe("post_approval");
      gatewayState.unexpirableStatus = "complete";
      await expect(start()).rejects.toThrow("still being processed");
      const failure = {
        stripeEventId: "evt_failure",
        orderId: original._id,
        sessionId: original.stripeCheckoutSessionId!,
      };
      const fail = internal.payments.webhooks.handleAsyncPaymentFailed;
      if (scenario === "expired offer") {
        vi.setSystemTime(original.offerExpiresAt!);
        await t.mutation(internal.tournaments.registrations.expireOffer, {
          orderId: original._id,
        });
        await t.mutation(fail, failure);
        expect((await read()).status).toBe("expired");
        await completePayment(t, original, "late");
        expect((await entry())?.entryStatus).toBe("cancelled");
        expect((await tournamentDoc(t, tournamentId)).openOffers).toBe(0);
        expect(
          await t.run((ctx) => ctx.db.query("paymentRefunds").unique()),
        ).toMatchObject({ orderId: original._id, kind: "full" });
        return;
      }
      await t.mutation(fail, failure);
      await t.mutation(fail, failure);
      const failures = await t.run(async (ctx) =>
        (
          await ctx.db
            .query("tournamentAuditEvents")
            .withIndex("by_tournamentId", (q) =>
              q.eq("tournamentId", tournamentId),
            )
            .take(32)
        ).filter((row) => row.event.type === "payment_failed"),
      );
      expect(failures).toHaveLength(1);
      const settled = await read();
      expect(settled.supersededSessionId).toBeUndefined();
      if (automaticWaitlist) {
        expect(settled.status).toBe("failed");
        expect(settled.offerExpiresAt).toBe(original.offerExpiresAt);
        expect((await entry())?.entryStatus).toBe("cancelled");
        expect((await entry())?.intakeChecked).toBeUndefined();
        expect((await tournamentDoc(t, tournamentId)).openOffers).toBe(0);
        await expect(start()).rejects.toThrow("Registration changed");
        expect(gatewayState.sessions).toHaveLength(1);
        return;
      }
      expect(settled.status).toBe("requires_payment");
      expect(settled.stripeCheckoutSessionId).toBeUndefined();
      expect(await entry()).toMatchObject({
        entryStatus: "pending",
        intakeChecked: true,
      });
      gatewayState.failCreate = true;
      await expect(start()).rejects.toThrow("Session creation failed");
      const between = await read();
      await completePayment(t, original, "stray");
      expect(await read()).toEqual(between);
      expect(
        await t.run((ctx) => ctx.db.query("paymentRefunds").unique()),
      ).toMatchObject({ stripeChargeId: "ch_stray" });
      gatewayState.failCreate = false;
      await start();
      const replacement = await read();
      expect(replacement).toMatchObject({
        _id: original._id,
        amountBreakdown: original.amountBreakdown,
        stripeCheckoutSessionId: "cs_test_2",
      });
      await t.mutation(fail, { ...failure, stripeEventId: "evt_old" });
      expect(await read()).toEqual(replacement);
      await expect(start()).rejects.toThrow("still being processed");
      const parked = await read();
      await t.mutation(fail, { ...failure, stripeEventId: "evt_old_again" });
      await completePayment(t, original, "stale");
      expect(await read()).toEqual(parked);
      await completePayment(t, replacement, "winner");
      expect((await entry())?.entryStatus).toBe("confirmed");
      expect(gatewayState.sessions).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  },
);

test("a superseded session's expiry event cannot cancel the replacement checkout", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  await insertPlayerUser(t, 1);
  const asPlayer = t.withIdentity(playerIdentity(1));

  await asPlayer.action(api.payments.checkout.createEntryCheckout, {
    tournamentId,
  });
  const first = await latestOrderFor(t, tournamentId, 1);
  expect(first.stripeCheckoutSessionId).toBe("cs_test_1");

  // The retry's begin detaches the old session before the action expires it.
  const begin = await beginCheckout(asPlayer, { tournamentId });
  expect(begin.existingSessionId).toBe("cs_test_1");

  // The race under test: Stripe's checkout.session.expired for the old
  // session lands before the replacement attaches. It must read as the
  // supersede it is, not as an abandonment that closes the order and
  // cancels the entry.
  await t.mutation(internal.payments.webhooks.handleCheckoutExpired, {
    stripeEventId: "evt_supersede_expired",
    orderId: begin.orderId,
    sessionId: "cs_test_1",
  });
  let order = await latestOrderFor(t, tournamentId, 1);
  expect(order.status).toBe("requires_payment");
  let registration = await registrationOf(t, order);
  expect(registration.entryStatus).toBe("pending");

  // The replacement attaches and its payment seats normally.
  const attached = await t.mutation(
    internal.payments.checkout.attachCheckoutSession,
    {
      orderId: begin.orderId,
      stripeCheckoutSessionId: "cs_replacement",
      checkoutAttempt: begin.checkoutAttempt,
    },
  );
  expect(attached).toBe(true);
  order = await latestOrderFor(t, tournamentId, 1);
  await completePayment(t, order, "supersede");
  registration = await registrationOf(t, order);
  expect(registration.entryStatus).toBe("confirmed");
});

test("a late payment on a closed order refunds without cancelling the newer registration", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  await insertPlayerUser(t, 1);
  const asPlayer = t.withIdentity(playerIdentity(1));

  // First attempt dies by expiry: order closed, entry cancelled.
  await asPlayer.action(api.payments.checkout.createEntryCheckout, {
    tournamentId,
  });
  const oldOrder = await latestOrderFor(t, tournamentId, 1);
  await t.mutation(internal.payments.webhooks.handleCheckoutExpired, {
    stripeEventId: "evt_late_expired",
    orderId: oldOrder._id,
    sessionId: oldOrder.stripeCheckoutSessionId!,
  });

  // The player starts over: same registration row back to pending, fresh
  // order.
  await asPlayer.action(api.payments.checkout.createEntryCheckout, {
    tournamentId,
  });
  const newOrder = await latestOrderFor(t, tournamentId, 1);
  expect(newOrder._id).not.toBe(oldOrder._id);

  // The old attempt's async payment lands anyway. It must refund itself
  // without withdrawing the retry's pending registration.
  await t.mutation(internal.payments.webhooks.handleCheckoutCompleted, {
    stripeEventId: "evt_late_success",
    orderId: oldOrder._id,
    sessionId: oldOrder.stripeCheckoutSessionId!,
    stripePaymentIntentId: "pi_late",
    stripeChargeId: "ch_late",
  });
  const settledOld = await t.run(
    async (ctx) => (await ctx.db.get("paymentOrders", oldOrder._id))!,
  );
  expect(settledOld.status).toBe("paid");
  const refund = await t.run(async (ctx) =>
    (
      await ctx.db
        .query("paymentRefunds")
        .withIndex("by_orderId", (q) => q.eq("orderId", oldOrder._id))
        .take(4)
    ).at(0),
  );
  expect(refund).toMatchObject({
    kind: "full",
    reason: "seat_unavailable",
    amountCents: 2194,
    status: "pending",
  });
  let registration = await registrationOf(t, newOrder);
  expect(registration.entryStatus).toBe("pending");

  // The retry's own payment still seats the player.
  await completePayment(t, newOrder, "retry");
  registration = await registrationOf(t, newOrder);
  expect(registration.entryStatus).toBe("confirmed");
});

test("a private paid event admits a first-time payer through its invite code", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  const asOwner = t.withIdentity(organizerIdentity);
  await asOwner.mutation(api.tournaments.lifecycle.updateTournamentVisibility, {
    tournamentId,
    visibility: "private",
  });
  const code: string = await asOwner.mutation(
    api.tournaments.invites.regenerateInviteLink,
    { tournamentId },
  );
  await insertPlayerUser(t, 1);
  const asPlayer = t.withIdentity(playerIdentity(1));

  // No code (or a wrong one) leaves the event closed to a stranger.
  await expect(
    asPlayer.action(api.payments.checkout.createEntryCheckout, {
      tournamentId,
    }),
  ).rejects.toThrow("not open for registration");
  await expect(
    asPlayer.action(api.payments.checkout.createEntryCheckout, {
      tournamentId,
      inviteCode: "0000000000",
    }),
  ).rejects.toThrow("not open for registration");

  // The invite code opens the paid direct path end to end.
  const url = checkoutUrl(
    await asPlayer.action(api.payments.checkout.createEntryCheckout, {
      tournamentId,
      inviteCode: code,
    }),
  );
  expect(url).toMatch(/^https:\/\/checkout\.stripe\.test\//);
  const order = await latestOrderFor(t, tournamentId, 1);
  await completePayment(t, order, "invited");
  const registration = await registrationOf(t, order);
  expect(registration.entryStatus).toBe("confirmed");
});

test("session expiry closes a direct registration; a fresh checkout starts over", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  await insertPlayerUser(t, 1);
  const asPlayer = t.withIdentity(playerIdentity(1));

  await asPlayer.action(api.payments.checkout.createEntryCheckout, {
    tournamentId,
  });
  let order = await latestOrderFor(t, tournamentId, 1);
  await t.mutation(internal.payments.webhooks.handleCheckoutExpired, {
    stripeEventId: "evt_expired_1",
    orderId: order._id,
    sessionId: order.stripeCheckoutSessionId!,
  });

  order = await latestOrderFor(t, tournamentId, 1);
  expect(order.status).toBe("expired");
  const registration = await registrationOf(t, order);
  expect(registration.entryStatus).toBe("cancelled");

  // Starting over mints a fresh order on the reused registration row.
  await asPlayer.action(api.payments.checkout.createEntryCheckout, {
    tournamentId,
  });
  const freshOrder = await latestOrderFor(t, tournamentId, 1);
  expect(freshOrder._id).not.toBe(order._id);
  expect(freshOrder.status).toBe("awaiting_payment");
});

test("approval mode: apply free, approval requests payment, payment seats", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId, {
    requiresApproval: true,
  });
  await insertPlayerUser(t, 1);
  const asPlayer = t.withIdentity(playerIdentity(1));
  const asOwner = t.withIdentity(organizerIdentity);

  // Paying before approval has nothing to pay.
  const registrationId = await asPlayer.mutation(
    api.tournaments.registrations.registerSelf,
    { tournamentId },
  );
  await expect(
    asPlayer.action(api.payments.checkout.createEntryCheckout, {
      tournamentId,
    }),
  ).rejects.toThrow("pending organizer approval");

  // Until the organizer decides, the application is the review queue.
  expect(await reviewQueue(t, tournamentId)).toEqual({
    count: { count: 1, capped: false },
    listed: [{ entryStatus: "pending", paymentStatus: null }],
    searched: [{ entryStatus: "pending", paymentStatus: null }],
    history: [{ entryStatus: "pending", paymentStatus: null }],
  });

  await asOwner.mutation(api.tournaments.registrations.approveRegistration, {
    registrationId,
  });
  const registration = await t.run(
    async (ctx) =>
      (await ctx.db.get("tournamentRegistrations", registrationId))!,
  );
  expect(registration.entryStatus).toBe("pending");
  expect(
    (await tournamentDoc(t, tournamentId)).confirmedRegistrationCount,
  ).toBe(0);
  await asOwner.mutation(api.tournaments.registrations.approveRegistration, {
    registrationId,
  });
  const facts = async () =>
    (
      await t.run((ctx) =>
        ctx.db
          .query("domainEvents")
          .withIndex("by_stream_and_version", (q) =>
            q.eq("stream", registrationId),
          )
          .take(8),
      )
    ).map((e) => e.fact.kind);
  expect(await facts()).toEqual(["applied", "approved", "payment_requested"]);
  // Approval leaves the entry pending for its payment, but the decision is
  // made: the row leaves the queue, the badge, and the filtered search,
  // and the unfiltered history shows it with its payment state instead.
  expect(await reviewQueue(t, tournamentId)).toEqual({
    count: { count: 0, capped: false },
    listed: [],
    searched: [],
    history: [{ entryStatus: "pending", paymentStatus: "requires_payment" }],
  });
  let order = await latestOrderFor(t, tournamentId, 1);
  expect(order).toMatchObject({
    purpose: "post_approval",
    status: "requires_payment",
  });

  await asPlayer.action(api.payments.checkout.createEntryCheckout, {
    tournamentId,
  });
  order = await latestOrderFor(t, tournamentId, 1);
  expect(order.status).toBe("awaiting_payment");

  // Post-approval expiry keeps the approval payable.
  await t.mutation(internal.payments.webhooks.handleCheckoutExpired, {
    stripeEventId: "evt_expired_pa",
    orderId: order._id,
    sessionId: order.stripeCheckoutSessionId!,
  });
  order = await latestOrderFor(t, tournamentId, 1);
  expect(order.status).toBe("requires_payment");
  expect(order.stripeCheckoutSessionId).toBeUndefined();

  await asPlayer.action(api.payments.checkout.createEntryCheckout, {
    tournamentId,
  });
  order = await latestOrderFor(t, tournamentId, 1);
  await completePayment(t, order, "pa");
  expect(await facts()).toEqual([
    "applied",
    "approved",
    "payment_requested",
    "confirmed",
  ]);

  const seated = await t.run(
    async (ctx) =>
      (await ctx.db.get("tournamentRegistrations", registrationId))!,
  );
  expect(seated.entryStatus).toBe("confirmed");
  expect(
    (await tournamentDoc(t, tournamentId)).confirmedRegistrationCount,
  ).toBe(1);
  const auditTypes = await t.run(async (ctx) =>
    (
      await ctx.db
        .query("tournamentAuditEvents")
        .withIndex("by_tournamentId", (q) => q.eq("tournamentId", tournamentId))
        .take(64)
    ).map((row) => row.event.type),
  );
  expect(auditTypes).toContain("payment_requested");
});

test("the entry fee freezes once an order exists", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  await insertPlayerUser(t, 1);
  await t
    .withIdentity(playerIdentity(1))
    .action(api.payments.checkout.createEntryCheckout, { tournamentId });

  await expect(
    t
      .withIdentity(organizerIdentity)
      .mutation(api.tournaments.lifecycle.updateTournamentSetup, {
        tournamentId,
        entryFeeCents: 3000,
      }),
  ).rejects.toThrow("locked once a payment exists");

  // A terminal order locks it too: an expired session can still complete
  // late (async payments), so no order status is safe to reprice around.
  const order = await latestOrderFor(t, tournamentId, 1);
  await t.mutation(internal.payments.webhooks.handleCheckoutExpired, {
    stripeEventId: "evt_freeze_expired",
    orderId: order._id,
    sessionId: order.stripeCheckoutSessionId!,
  });
  expect((await latestOrderFor(t, tournamentId, 1)).status).toBe("expired");
  await expect(
    t
      .withIdentity(organizerIdentity)
      .mutation(api.tournaments.lifecycle.updateTournamentSetup, {
        tournamentId,
        entryFeeCents: 3000,
      }),
  ).rejects.toThrow("locked once a payment exists");
});

// The player's own view of the event, as the registration panel reads it.
async function myRegistration(
  t: TestConvex<typeof schema>,
  tournamentId: Id<"tournaments">,
  playerN: number,
) {
  return await t
    .withIdentity(playerIdentity(playerN))
    .query(api.tournaments.registrations.getMyRegistration, { tournamentId });
}

// Every entry row the event holds, oldest first.
async function registrationRows(
  t: TestConvex<typeof schema>,
  tournamentId: Id<"tournaments">,
) {
  return await t.run(
    async (ctx) =>
      await ctx.db
        .query("tournamentRegistrations")
        .withIndex("by_tournamentId_and_participantId", (q) =>
          q.eq("tournamentId", tournamentId),
        )
        .collect(),
  );
}

async function orderCount(t: TestConvex<typeof schema>): Promise<number> {
  return await t.run(
    async (ctx) => (await ctx.db.query("paymentOrders").collect()).length,
  );
}

test("a private event needs admission and Claim retries preserve the reviewed seat", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  const { lifecycle, registrations } = api.tournaments;
  const owner = t.withIdentity(organizerIdentity);
  const player = t.withIdentity(playerIdentity(1));
  const event = { tournamentId };
  await owner.mutation(lifecycle.updateTournamentVisibility, {
    ...event,
    visibility: "private",
  });
  await player.mutation(api.users.upsertMe, {});
  const checkout = () =>
    player.action(api.payments.checkout.createEntryCheckout, event);
  await expect(checkout()).rejects.toThrow(
    "Tournament is not open for registration",
  );
  expect(await registrationRows(t, tournamentId)).toEqual([]);

  // The organizer's enrollment admits the player. Capture the cancellation
  // review before sign-in changes the participant behind the same seat.
  const registrationId = await owner.mutation(registrations.enrollPlayer, {
    ...event,
    email: playerIdentity(1).email,
  });
  await owner.mutation(registrations.setCheckInEnabled, {
    ...event,
    enabled: true,
  });
  const decision = { kind: "override", reason: "Delayed train" } as const;
  await owner.mutation(registrations.setAttendance, {
    ...event,
    registrationId,
    expectedRevision: 0,
    decision,
  });
  const stale = await reviewOrganizerDrop(owner, registrationId);
  await player.mutation(api.users.upsertMe, {});
  const claimed = await t.run((ctx) =>
    ctx.db.get("tournamentRegistrations", registrationId),
  );
  expect(claimed).toMatchObject({
    entryStatus: "confirmed",
    attendance: decision,
    attendanceRevision: 1,
    entryFeeExempt: true,
  });
  const current = await reviewOrganizerDrop(owner, registrationId);

  expect(await player.mutation(registrations.registerSelf, event)).toBe(
    registrationId,
  );
  expect(await checkout()).toEqual({ kind: "registered" });
  await expect(
    owner.mutation(registrations.dropRegistration, stale),
  ).rejects.toThrow("changed");
  expect(await registrationRows(t, tournamentId)).toEqual([claimed]);
  expect(
    (await tournamentDoc(t, tournamentId)).confirmedRegistrationCount,
  ).toBe(1);
  expect(await owner.query(registrations.getAttendance, event)).toMatchObject({
    included: 1,
    awaiting: 0,
  });
  expect(
    await player.query(registrations.getMyRegistration, event),
  ).not.toHaveProperty("attendance");

  // A review obtained after Claim remains valid across both retries.
  await owner.mutation(registrations.dropRegistration, current);
  const released = await t.run((ctx) =>
    ctx.db.get("tournamentRegistrations", registrationId),
  );
  expect(released).toMatchObject({
    entryStatus: "cancelled",
    attendanceRevision: 2,
  });
  expect(released?.attendance).toBeUndefined();
  expect(released?.claimedGuestSeat).toBeUndefined();
  expect(
    (await tournamentDoc(t, tournamentId)).confirmedRegistrationCount,
  ).toBe(0);
  expect(await orderCount(t)).toBe(0);
  expect(gatewayState.sessions).toEqual([]);
  expect(gatewayState.refunds).toEqual([]);
});

test("private CSV seats survive Claim and email changes without duplicate admission or payment", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  const { entrantImport, invites, lifecycle, registrations } = api.tournaments;
  const owner = t.withIdentity(organizerIdentity);
  const identity = { ...playerIdentity(1), emailVerified: true };
  const player = t.withIdentity(identity);
  const event = { tournamentId };
  const { publicCode } = await tournamentDoc(t, tournamentId);
  await owner.mutation(lifecycle.updateTournamentVisibility, {
    ...event,
    visibility: "private",
  });
  await owner.mutation(registrations.setCheckInEnabled, {
    ...event,
    enabled: true,
  });
  const file = { ...event, csv: "name,email\r\n," + identity.email };
  const { token } = await owner.query(entrantImport.preview, file);
  expect(await owner.mutation(entrantImport.confirm, { ...file, token })).toBe(
    1,
  );
  const [guest] = await registrationRows(t, tournamentId);
  const registrationId = guest._id;
  expect(guest.csvEmailKey).toEqual(expect.any(String));
  expect(guest.claimedGuestSeat).toBeUndefined();
  await owner.mutation(registrations.setAttendance, {
    ...event,
    registrationId,
    expectedRevision: 0,
    decision: { kind: "checked_in" },
  });
  const beforeClaim = await reviewOrganizerDrop(owner, registrationId);

  // A matching Guest alone cannot open a private page. A live invite can.
  const inviteCode = await owner.mutation(invites.regenerateInviteLink, event);
  const page = lifecycle.getPublicTournament;
  expect(await player.query(page, { publicCode })).toBeNull();
  expect(
    (await player.query(page, { publicCode, inviteCode }))?.joinAccess,
  ).toEqual({ invited: true, canClaim: true });
  await player.mutation(api.users.upsertMe, {});
  const reviewed = await reviewOrganizerDrop(owner, registrationId);
  const claimed = await t.run((ctx) =>
    ctx.db.get("tournamentRegistrations", registrationId),
  );
  expect(claimed).toMatchObject({
    csvEmailKey: guest.csvEmailKey,
    claimedGuestSeat: true,
    entryFeeExempt: true,
    playerName: identity.name,
    entryStatus: "confirmed",
    attendance: { kind: "checked_in" },
    attendanceRevision: 1,
  });
  expect(claimed?.participantId).not.toBe(guest.participantId);

  // The same account keeps its seat after invite rotation and an address
  // change. The digest must never authorize a new holder of the old email.
  const live = await owner.mutation(invites.regenerateInviteLink, event);
  const moved = t.withIdentity({ ...identity, email: "moved@example.test" });
  await moved.mutation(api.users.upsertMe, {});
  expect(
    (await moved.query(page, { publicCode, inviteCode }))?.joinAccess,
  ).toEqual({ invited: false, canClaim: false });
  expect(await moved.mutation(registrations.registerSelf, event)).toBe(
    registrationId,
  );
  expect(
    await moved.mutation(registrations.registerSelf, {
      ...event,
      inviteCode,
      claimOnly: true,
    }),
  ).toBe(registrationId);
  expect(
    await moved.action(api.payments.checkout.createEntryCheckout, event),
  ).toEqual({ kind: "registered" });
  const other = t.withIdentity({
    ...playerIdentity(2),
    email: identity.email,
    emailVerified: true,
  });
  await other.mutation(api.users.upsertMe, {});
  expect(await other.query(page, { publicCode })).toBeNull();
  expect(
    (await other.query(page, { publicCode, inviteCode: live }))?.joinAccess,
  ).toEqual({ invited: true, canClaim: false });
  await expect(
    other.mutation(registrations.registerSelf, {
      ...event,
      inviteCode: live,
      claimOnly: true,
    }),
  ).rejects.toThrow("no longer available to claim");

  // An email-only file cannot be deduplicated by matching a name.
  await expect(
    owner.mutation(entrantImport.confirm, { ...file, token }),
  ).rejects.toThrow("preview changed");
  const replay = await owner.query(entrantImport.preview, file);
  expect(replay.rows[0]).toMatchObject({
    status: "duplicate",
    detail: expect.stringContaining("Previously imported email"),
  });
  await expect(
    owner.mutation(entrantImport.confirm, { ...file, token: replay.token }),
  ).rejects.toThrow("at least one new entrant");
  await expect(
    owner.mutation(registrations.dropRegistration, beforeClaim),
  ).rejects.toThrow("changed");
  expect(await registrationRows(t, tournamentId)).toEqual([claimed]);
  expect(
    (await tournamentDoc(t, tournamentId)).confirmedRegistrationCount,
  ).toBe(1);
  await owner.mutation(registrations.dropRegistration, reviewed);
  const [cancelled] = await registrationRows(t, tournamentId);
  expect(cancelled).toMatchObject({
    _id: registrationId,
    entryStatus: "cancelled",
    csvEmailKey: guest.csvEmailKey,
    attendanceRevision: 2,
  });
  expect(cancelled.claimedGuestSeat).toBeUndefined();
  expect(cancelled.attendance).toBeUndefined();
  expect((await owner.query(entrantImport.preview, file)).rows[0].status).toBe(
    "duplicate",
  );
  expect(
    (await tournamentDoc(t, tournamentId)).confirmedRegistrationCount,
  ).toBe(0);
  expect(await orderCount(t)).toBe(0);
  expect(gatewayState.sessions).toEqual([]);
  expect(gatewayState.refunds).toEqual([]);
});

test.each([true, false])(
  "checkout returns the claimed seat without payment (separate sign-in %s)",
  async (priorSignIn) => {
    const t = createConvexTest();
    const { organizationId } = await seedOrganizer(t);
    const tournamentId = await seedPaidTournament(t, organizationId);
    await insertPlayerUser(t, 1);
    // The player's app is open: its root sign-in has run, with nothing to
    // claim yet.
    const asPlayer = t.withIdentity(playerIdentity(1));
    await asPlayer.mutation(api.users.upsertMe, {});
    // The organizer then enrolls the player's email: a Guest's confirmed,
    // fee-exempt seat, which the open event page reads as not registered.
    const enrolledSeat = await t
      .withIdentity(organizerIdentity)
      .mutation(api.tournaments.registrations.enrollPlayer, {
        tournamentId,
        email: playerIdentity(1).email,
      });
    expect(await myRegistration(t, tournamentId, 1)).toBeNull();

    if (priorSignIn) {
      await asPlayer.mutation(api.users.upsertMe, {});
      expect((await myRegistration(t, tournamentId, 1))?._id).toBe(
        enrolledSeat,
      );
    }
    const outcome = await asPlayer.action(
      api.payments.checkout.createEntryCheckout,
      { tournamentId },
    );
    expect(outcome).toEqual({ kind: "registered" });
    await expect(
      asPlayer.action(api.payments.checkout.createEntryCheckout, {
        tournamentId,
        personalInvitation: "invalid",
      }),
    ).rejects.toThrow("invitation is unavailable");
    expect(gatewayState.sessions).toHaveLength(0);
    expect(await orderCount(t)).toBe(0);
    expect(await myRegistration(t, tournamentId, 1)).toMatchObject({
      _id: enrolledSeat,
      entryStatus: "confirmed",
      participationStatus: "active",
      entryFeeExempt: true,
      playerName: "Player 1",
    });
    expect(
      (await registrationRows(t, tournamentId)).map((row) => row._id),
    ).toEqual([enrolledSeat]);
    expect(
      (await tournamentDoc(t, tournamentId)).confirmedRegistrationCount,
    ).toBe(1);
    // The guest that carried the email is gone: one participant, the account's.
    await t.run(async (ctx) => {
      expect(await ctx.db.query("participants").collect()).toHaveLength(1);
    });

    expect(
      await asPlayer.action(api.payments.checkout.createEntryCheckout, {
        tournamentId,
      }),
    ).toEqual({ kind: "registered" });
    expect(gatewayState.sessions).toHaveLength(0);
    expect(await orderCount(t)).toBe(0);
  },
);

async function setupClaimCollision() {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  await insertPlayerUser(t, 1);
  // The organizer enrolled the player's email: a Guest's confirmed, fee-exempt
  // seat, since an enrollment never links the account.
  const enrolledSeat = await t
    .withIdentity(organizerIdentity)
    .mutation(api.tournaments.registrations.enrollPlayer, {
      tournamentId,
      email: playerIdentity(1).email,
    });
  const guestId = (await t.run(
    async (ctx) => await ctx.db.get("tournamentRegistrations", enrolledSeat),
  ))!.participantId;
  // In another event the guest and the account both hold an entry, so the
  // sign-in Claim leaves the guest whole and unclaimed (ADR 0002).
  await rawSeed(
    t,
    "a Claim collision: the account's own entry beside the guest's in a second event, which no public write files for a guest carrying the account's email",
    async (ctx) => {
      const paid = (await ctx.db.get("tournaments", tournamentId))!;
      const { _id, _creationTime, ...fields } = paid;
      const other = await ctx.db.insert("tournaments", {
        ...fields,
        publicCode: fields.publicCode === "ABC123" ? "XYZ123" : "ABC123",
      });
      const user = (await ctx.db
        .query("users")
        .withIndex("by_tokenIdentifier", (q) =>
          q.eq("tokenIdentifier", playerIdentity(1).tokenIdentifier),
        )
        .unique())!;
      const now = Date.now();
      for (const participantId of [
        guestId,
        await insertLinkedParticipant(ctx, user._id),
      ]) {
        await ctx.db.insert("tournamentRegistrations", {
          tournamentId: other,
          participantId,
          tournamentStartDate: fields.startDate,
          entryStatus: "cancelled",
          playerName: "Player 1",
          createdAt: now,
          tiebreakRandom: 1,
          updatedAt: now,
        });
      }
    },
  );

  // A checkout started before the panel showed Claim can still arrive
  // after sign-in leaves the guest whole.
  const asPlayer = t.withIdentity(playerIdentity(1));
  await asPlayer.mutation(api.users.upsertMe, {});
  expect(await myRegistration(t, tournamentId, 1)).toBeNull();
  return { t, tournamentId, asPlayer, enrolledSeat, guestId };
}

test("a cancelled Guest left by a Claim collision allows only a reviewed app re-entry", async () => {
  vi.stubEnv("NATIVE_ENTRY_CHECKOUT", "sandbox");
  const { t, tournamentId, asPlayer, enrolledSeat } =
    await setupClaimCollision();
  const owner = t.withIdentity(organizerIdentity);
  const { registrations, lifecycle } = api.tournaments;
  const { publicCode } = await tournamentDoc(t, tournamentId);
  const preview = async (client: typeof asPlayer) =>
    (await client.query(lifecycle.getPublicTournament, { publicCode }))!
      .joinAccess;
  const withdraw = async () =>
    owner.mutation(
      registrations.dropRegistration,
      await reviewOrganizerDrop(owner, enrolledSeat),
    );
  const checkout = api.payments.checkout.createEntryCheckout;
  const args = {
    tournamentId,
    returnTo: "app" as const,
    expectedSubject: playerIdentity(1).subject,
  };
  await withdraw();
  await expect(asPlayer.action(checkout, args)).rejects.toThrow(
    "Registration changed",
  );
  const first = await preview(asPlayer);
  expect(first.canClaim).toBe(false);
  expect(first.cancelledGuestFiling).toBeTruthy();
  expect(first.cancelledGuestFiling).not.toContain(enrolledSeat);
  for (const other of [
    t.withIdentity(playerIdentity(2)),
    t.withIdentity({ ...playerIdentity(1), emailVerified: false }),
  ])
    expect(await preview(other)).not.toHaveProperty("cancelledGuestFiling");
  expect(
    (await t.query(lifecycle.getPublicTournament, { publicCode }))!.joinAccess,
  ).not.toHaveProperty("cancelledGuestFiling");
  expect(
    await owner.mutation(registrations.enrollPlayer, {
      tournamentId,
      email: playerIdentity(1).email,
    }),
  ).toBe(enrolledSeat);
  await withdraw();
  await expect(
    asPlayer.action(checkout, {
      ...args,
      expectedCancelledFiling: first.cancelledGuestFiling,
    }),
  ).rejects.toThrow("Registration changed");
  expect(await orderCount(t)).toBe(0);
  expect(await myRegistration(t, tournamentId, 1)).toBeNull();
  const current = await preview(asPlayer);
  expect(current.cancelledGuestFiling).not.toBe(first.cancelledGuestFiling);
  await asPlayer.action(checkout, {
    ...args,
    expectedCancelledFiling: current.cancelledGuestFiling,
  });
  expect(await myRegistration(t, tournamentId, 1)).toMatchObject({
    _id: enrolledSeat,
    entryStatus: "pending",
  });
  expect(await orderCount(t)).toBe(1);
  expect(gatewayState.sessions).toHaveLength(1);
  expect(JSON.stringify(gatewayState.sessions)).not.toContain(
    current.cancelledGuestFiling!,
  );
});

test("a checkout for an event where a guest the Claim could not merge holds the player's seat takes that seat over: no second entry, no payment", async () => {
  const { t, tournamentId, asPlayer, enrolledSeat, guestId } =
    await setupClaimCollision();

  // Paying would seat the same person twice, so the checkout takes the
  // enrolled seat over (the targeted Claim) and answers with it: nothing
  // filed, nothing to pay, and the hand-over committed.
  const outcome = await asPlayer.action(
    api.payments.checkout.createEntryCheckout,
    { tournamentId },
  );
  expect(outcome).toEqual({ kind: "registered" });
  expect(gatewayState.sessions).toHaveLength(0);
  expect(await orderCount(t)).toBe(0);
  expect(await myRegistration(t, tournamentId, 1)).toMatchObject({
    _id: enrolledSeat,
    entryStatus: "confirmed",
    entryFeeExempt: true,
    playerName: "Player 1",
  });
  const rows = await registrationRows(t, tournamentId);
  expect(rows.map((row) => row._id)).toEqual([enrolledSeat]);
  expect(rows[0]!.participantId).not.toBe(guestId);
  expect(
    (await tournamentDoc(t, tournamentId)).confirmedRegistrationCount,
  ).toBe(1);
  // The guest keeps its other entry, still unclaimed beside the account's.
  await t.run(async (ctx) => {
    expect((await ctx.db.get("participants", guestId))?.userId).toBeUndefined();
  });

  expect(
    await asPlayer.action(api.payments.checkout.createEntryCheckout, {
      tournamentId,
    }),
  ).toEqual({ kind: "registered" });
  expect(gatewayState.sessions).toHaveLength(0);
  expect(await orderCount(t)).toBe(0);
});

test("paying back into an entry an organizer once named files it under the account's own name", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  await insertPlayerUser(t, 1);
  const organizer = t.withIdentity(organizerIdentity);
  const registrationId = await organizer.mutation(
    api.tournaments.registrations.enrollPlayer,
    { tournamentId, email: playerIdentity(1).email },
  );
  await organizer.mutation(api.tournaments.registrations.continueAsGuest, {
    registrationId,
    displayName: "Event Alias",
  });
  const asPlayer = t.withIdentity(playerIdentity(1));
  // The sign-in claims the entry, which replaces the organizer's name.
  await asPlayer.mutation(api.users.upsertMe, {});
  await cancelRegistrationAsPlayer(asPlayer, tournamentId);

  const begin = await beginCheckout(asPlayer, { tournamentId });
  expect(begin.totalCents).toBeGreaterThan(0);
  const pending = await t.run(
    async (ctx) => await ctx.db.get("tournamentRegistrations", registrationId),
  );
  expect(pending).toMatchObject({
    entryStatus: "pending",
    playerName: "Player 1",
    organizerLabel: "Player 1",
  });
  expect(pending?.entryFeeExempt).toBeUndefined();
});

// The mirror reads differently on a confirmed seat, and a seat can be taken
// without an order write: a player whose checkout was abandoned and entry
// cancelled is enrolled by the organizer, who settles the fee outside the
// app. The roster must not call that seat "Unpaid".
test("an enrolled seat over a cancelled checkout reads as owing nothing", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  await insertPlayerUser(t, 1);
  const asPlayer = t.withIdentity(playerIdentity(1));
  const organizer = t.withIdentity(organizerIdentity);

  await asPlayer.action(api.payments.checkout.createEntryCheckout, {
    tournamentId,
  });
  await cancelRegistrationAsPlayer(asPlayer, tournamentId);
  const cancelled = await latestOrderFor(t, tournamentId, 1);
  expect(cancelled.status).toBe("canceled");
  const cancelledRow = await registrationOf(t, cancelled);
  // A cancelled entry's lapsed order is honestly "Unpaid".
  expect(cancelledRow).toMatchObject({
    entryStatus: "cancelled",
    paymentStatus: "canceled",
  });

  const registrationId = await organizer.mutation(
    api.tournaments.registrations.enrollPlayer,
    { tournamentId, email: playerIdentity(1).email },
  );
  expect(registrationId).toBe(cancelled.registrationId);
  const seated = await t.run(
    async (ctx) =>
      (await ctx.db.get("tournamentRegistrations", registrationId))!,
  );
  expect(seated.entryStatus).toBe("confirmed");
  expect(seated.paymentStatus).toBeUndefined();
  const roster = await organizer.query(
    api.tournaments.registrations.listRegistrationPage,
    { tournamentId, paginationOpts: { numItems: 100, cursor: null } },
  );
  expect(
    roster.page.map((row) => ({
      entryStatus: row.registration.entryStatus,
      paymentStatus: row.paymentStatus,
    })),
  ).toEqual([{ entryStatus: "confirmed", paymentStatus: null }]);
});

test("approval mode: a payment on a full event is refused before Checkout", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId, {
    requiresApproval: true,
    playerCapacity: 2,
  });
  const asOwner = t.withIdentity(organizerIdentity);
  // Three applications, all approved: approval counts the seats as they
  // stand, and none is taken until a payment lands.
  for (const n of [1, 2, 3]) {
    await insertPlayerUser(t, n);
    const registrationId = await t
      .withIdentity(playerIdentity(n))
      .mutation(api.tournaments.registrations.registerSelf, { tournamentId });
    await asOwner.mutation(api.tournaments.registrations.approveRegistration, {
      registrationId,
    });
  }
  for (const n of [1, 2]) {
    await t
      .withIdentity(playerIdentity(n))
      .action(api.payments.checkout.createEntryCheckout, { tournamentId });
    await completePayment(t, await latestOrderFor(t, tournamentId, n), `p${n}`);
  }
  expect(
    (await tournamentDoc(t, tournamentId)).confirmedRegistrationCount,
  ).toBe(2);

  expect(
    await t
      .withIdentity(playerIdentity(3))
      .query(api.payments.queries.getMyEntryPayment, {
        publicCode: (await tournamentDoc(t, tournamentId)).publicCode,
        expectedSubject: playerIdentity(3).subject,
      }),
  ).toMatchObject({
    retryBlocked: "full",
    order: { status: "requires_payment" },
  });
  // The third approval stands, but its payment could only be refunded by
  // the webhook: Checkout refuses it at capacity, as it does a direct
  // checkout, and the approved entry stays payable for a seat that frees.
  await expect(
    t
      .withIdentity(playerIdentity(3))
      .action(api.payments.checkout.createEntryCheckout, { tournamentId }),
  ).rejects.toThrow("Tournament is at capacity");
  expect(await latestOrderFor(t, tournamentId, 3)).toMatchObject({
    purpose: "post_approval",
    status: "requires_payment",
  });
  expect(gatewayState.sessions).toHaveLength(2);
});

test.each([true, false])(
  "personal access preserves checkout and approval (%s), then revocation leaves the order payable",
  async (requiresApproval) => {
    vi.useFakeTimers();
    vi.stubEnv("INVITATION_MAIL_MODE", "capture");
    try {
      const t = createConvexTest();
      const { organizationId } = await seedOrganizer(t);
      const tournamentId = await seedPaidTournament(t, organizationId, {
        requiresApproval,
      });
      const owner = t.withIdentity(organizerIdentity);
      const identity = { ...playerIdentity(1), emailVerified: true };
      const player = t.withIdentity(identity);
      await owner.mutation(
        api.tournaments.lifecycle.updateTournamentVisibility,
        { tournamentId, visibility: "private" },
      );
      await owner.mutation(api.personalInvitations.send, {
        tournamentId,
        email: identity.email,
      });
      const [invite] = await t.run((ctx) =>
        ctx.db.query("personalInvitations").take(1),
      );
      const args = { tournamentId, personalInvitation: invite.reference! };
      const currentArgs = async () => ({
        ...args,
        expectedRevision: (
          await player.query(api.tournaments.registrations.getMyRegistration, {
            tournamentId,
          })
        )?.admissionRevision,
      });
      const checkout = api.payments.checkout.createEntryCheckout;
      await expect(
        t
          .withIdentity({ ...playerIdentity(2), emailVerified: true })
          .action(checkout, args),
      ).rejects.toThrow("invitation is unavailable");
      expect(
        await t.run((ctx) => ctx.db.query("paymentOrders").take(1)),
      ).toEqual([]);
      if (requiresApproval) {
        const registrationId = await player.mutation(
          api.tournaments.registrations.registerSelf,
          args,
        );
        await expect(
          player.action(checkout, await currentArgs()),
        ).rejects.toThrow("pending organizer approval");
        await owner.mutation(
          api.tournaments.registrations.approveRegistration,
          {
            registrationId,
            expectedRevision: (await currentArgs()).expectedRevision,
          },
        );
      }
      expect(await player.action(checkout, await currentArgs())).toMatchObject({
        kind: "checkout",
      });
      expect(
        (await tournamentDoc(t, tournamentId)).confirmedRegistrationCount,
      ).toBe(0);
      await owner.mutation(api.personalInvitations.revoke, {
        id: invite._id,
        version: invite.version,
      });
      await expect(
        player.action(checkout, await currentArgs()),
      ).rejects.toThrow("invitation is unavailable");
      expect(
        await t.run((ctx) => ctx.db.query("paymentOrders").take(2)),
      ).toHaveLength(1);
      expect(
        await t.run((ctx) => ctx.db.query("deliveries").take(2)),
      ).toHaveLength(1);
    } finally {
      vi.unstubAllEnvs();
      vi.useRealTimers();
    }
  },
);

test("app checkout rejects arbitrary returns, unsafe origins, disabled and non-sandbox calls before filing", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  const player = t.withIdentity(playerIdentity(1));
  const start = (returnTo: "app" = "app") =>
    player.action(api.payments.checkout.createEntryCheckout, {
      tournamentId,
      returnTo,
      expectedSubject: playerIdentity(1).subject,
    });
  vi.stubEnv("NATIVE_ENTRY_CHECKOUT", undefined);
  await expect(start()).rejects.toThrow("disabled");
  vi.stubEnv("NATIVE_ENTRY_CHECKOUT", "sandbox");
  await expect(
    player.action(api.payments.checkout.createEntryCheckout, {
      tournamentId,
      returnTo: "app",
    }),
  ).rejects.toThrow("account changed");
  await expect(start("https://elsewhere.test" as "app")).rejects.toThrow();
  gatewayState.configured = false;
  await expect(start()).rejects.toThrow("disabled");
  gatewayState.configured = true;
  gatewayState.key = "non_test_fixture";
  await expect(start()).rejects.toThrow("disabled");
  gatewayState.key = "rk_test_fake";
  for (const origin of [
    "http://example.test",
    "https://user@app.test",
    "https://app.test/?invite=abc",
  ]) {
    gatewayState.origin = origin;
    await expect(start()).rejects.toThrow("Invalid web origin");
  }
  expect(await orderCount(t)).toBe(0);
  expect(gatewayState.sessions).toHaveLength(0);
});

test("native private entry returns only to the public code and observes the current player's order through a late payment", async () => {
  vi.stubEnv("NATIVE_ENTRY_CHECKOUT", "sandbox");
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId, {
    collect: true,
  });
  const owner = t.withIdentity(organizerIdentity);
  await owner.mutation(api.tournaments.lifecycle.updateTournamentVisibility, {
    tournamentId,
    visibility: "private",
  });
  const inviteCode = await owner.mutation(
    api.tournaments.invites.regenerateInviteLink,
    { tournamentId },
  );
  const publicCode = (await tournamentDoc(t, tournamentId)).publicCode;
  const player = t.withIdentity(playerIdentity(1));
  const expectedSubject = playerIdentity(1).subject;
  const checkout = api.payments.checkout.createEntryCheckout;
  const args = { tournamentId, returnTo: "app" as const, expectedSubject };
  await expect(player.action(checkout, args)).rejects.toThrow("not open");
  await expect(
    player.action(checkout, { ...args, inviteCode, expectedSubject: "other" }),
  ).rejects.toThrow("account changed");
  await expect(
    player.action(checkout, { ...args, inviteCode }),
  ).rejects.toThrow("publisher ID");
  expect(gatewayState.sessions).toHaveLength(0);
  const result = await player.action(checkout, {
    ...args,
    inviteCode,
    answers: { publisherId: "PLAYER-PRIVATE" },
  });
  expect(JSON.stringify(gatewayState.sessions)).not.toMatch(
    /PLAYER-PRIVATE|publisherId/,
  );
  if (result.kind !== "checkout") throw new Error("Expected checkout");
  expect(result.appReturnId).toMatch(/^[a-f0-9-]{36}$/);
  const url = `https://app.test/tournaments/${publicCode}/payment?returnTo=app&attempt=${result.appReturnId}`;
  expect(gatewayState.sessions[0]).toMatchObject({
    successUrl: url,
    cancelUrl: `${url}&cancelled=true`,
  });
  const query = api.payments.queries.getMyEntryPayment;
  const view = { publicCode, expectedSubject };
  expect(
    await player.query(query, { ...view, publicCode: inviteCode }),
  ).toBeNull();
  expect(
    await player.query(query, { ...view, expectedSubject: "other" }),
  ).toBeNull();
  expect(await t.query(query, view)).toBeNull();
  expect(
    await t
      .withIdentity(playerIdentity(2))
      .query(query, { publicCode, expectedSubject: playerIdentity(2).subject }),
  ).toBeNull();
  const order = await latestOrderFor(t, tournamentId, 1);
  expect(result.appOrderId).toBe(order._id);
  expect(await player.query(query, view)).toEqual({
    tournamentId,
    name: "Paid Cup",
    confirmed: false,
    line: false,
    session: null,
    repeatDropFeesKept: false,
    order: { orderId: order._id, totalCents: 2194, status: "awaiting_payment" },
  });
  const retry = { ...args, expectedOrderId: order._id };
  gatewayState.unexpirableStatus = "complete";
  await expect(player.action(checkout, retry)).rejects.toThrow(
    "still being processed",
  );
  expect(await player.query(query, view)).toMatchObject({
    confirmed: false,
    line: false,
    order: { status: "requires_payment" },
  });
  await completePayment(t, order, "late");
  await completePayment(t, order, "late");
  expect(await player.query(query, view)).toMatchObject({
    confirmed: true,
    line: false,
    order: { status: "paid" },
  });
  await expect(player.action(checkout, retry)).rejects.toThrow();
  expect(gatewayState.sessions).toHaveLength(1);
});

test("a stale first app filing cannot supersede a concurrent web session", async () => {
  vi.stubEnv("NATIVE_ENTRY_CHECKOUT", "sandbox");
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  const player = t.withIdentity(playerIdentity(1));
  const start = api.payments.checkout.createEntryCheckout;
  await player.action(start, { tournamentId });
  const before = await latestOrderFor(t, tournamentId, 1);
  await expect(
    player.action(start, {
      tournamentId,
      returnTo: "app",
      expectedSubject: playerIdentity(1).subject,
    }),
  ).rejects.toThrow("order changed");
  expect(await latestOrderFor(t, tournamentId, 1)).toEqual(before);
  expect(gatewayState.sessions).toHaveLength(1);
  expect(gatewayState.expired).toEqual([]);
});

test("a delayed app filing cannot undo a web withdrawal, before or after a reviewed re-entry", async () => {
  vi.stubEnv("NATIVE_ENTRY_CHECKOUT", "sandbox");
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId, {
    collect: true,
  });
  const player = t.withIdentity(playerIdentity(1));
  const checkout = api.payments.checkout.createEntryCheckout;
  const delayed = {
    tournamentId,
    expectedSubject: playerIdentity(1).subject,
    returnTo: "app" as const,
    answers: { publisherId: "STALE" },
  };
  await player.action(checkout, {
    tournamentId,
    answers: { publisherId: "WEB" },
  });
  await cancelRegistrationAsPlayer(player, tournamentId);
  const entry = () =>
    player.query(api.tournaments.registrations.getMyRegistration, {
      tournamentId,
    });
  const cancelled = (await entry())!;
  expect(cancelled.entryStatus).toBe("cancelled");
  expect(cancelled.admissionRevision).toBeTruthy();
  const previous = await latestOrderFor(t, tournamentId, 1);
  const mine = () =>
    player.query(api.tournaments.registrationFields.mine, {
      registrationId: cancelled._id,
    });
  const before = await mine();
  await expect(player.action(checkout, delayed)).rejects.toThrow(
    "order changed",
  );
  expect(await entry()).toEqual(cancelled);
  expect(await mine()).toEqual(before);
  expect(await orderCount(t)).toBe(1);
  expect(gatewayState.sessions).toHaveLength(1);

  const reviewed = {
    ...delayed,
    previousOrderId: previous._id,
    expectedCancelledFiling: cancelled.cancelledFiling,
    expectedRevision: cancelled.admissionRevision,
    answers: { publisherId: "FRESH" },
  };
  await player.action(checkout, reviewed);
  expect(await mine()).toMatchObject({ answers: reviewed.answers });
  await cancelRegistrationAsPlayer(player, tournamentId);
  await expect(player.action(checkout, reviewed)).rejects.toThrow(
    "order changed",
  );
  expect((await entry())?.entryStatus).toBe("cancelled");
  expect(await orderCount(t)).toBe(2);
  expect(gatewayState.sessions).toHaveLength(2);
});

test("stale app filings cannot reopen either withdrawal of a staff seat with no order", async () => {
  vi.stubEnv("NATIVE_ENTRY_CHECKOUT", "sandbox");
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId, {
    collect: true,
  });
  const identity = { ...playerIdentity(1), emailVerified: true };
  await insertPlayerUser(t, 1);
  const player = t.withIdentity(identity);
  const owner = t.withIdentity(organizerIdentity);
  const roster = api.tournaments.registrations;
  const checkout = api.payments.checkout.createEntryCheckout;
  const observed = () =>
    player.query(roster.getMyRegistration, { tournamentId });
  const delayed = {
    tournamentId,
    returnTo: "app" as const,
    expectedSubject: identity.subject,
    answers: { publisherId: "STALE" },
  };
  expect(await observed()).toBeNull();
  const enroll = (expectedRevision?: string) =>
    owner.mutation(roster.enrollPlayer, {
      tournamentId,
      email: identity.email,
      expectedRevision,
      answers: { publisherId: "STAFF" },
    });
  const registrationId = await enroll();
  await player.mutation(roster.registerSelf, { tournamentId, claimOnly: true });
  expect(await observed()).toMatchObject({
    _id: registrationId,
    entryStatus: "confirmed",
    entryFeeExempt: true,
  });
  await cancelRegistrationAsPlayer(player, tournamentId);
  const first = (await observed())!;
  expect(first.admissionRevision).toBeTruthy();
  await expect(player.action(checkout, delayed)).rejects.toThrow(
    "Registration changed",
  );
  expect(await observed()).toEqual(first);
  expect(first.cancelledFiling).toBeTruthy();
  expect(await enroll(first.admissionRevision)).toBe(registrationId);
  await cancelRegistrationAsPlayer(player, tournamentId);
  const second = (await observed())!;
  expect(second.cancelledFiling).not.toBe(first.cancelledFiling);
  await expect(
    player.action(checkout, {
      ...delayed,
      expectedRevision: second.admissionRevision,
      expectedCancelledFiling: first.cancelledFiling,
    }),
  ).rejects.toThrow("Registration changed");
  expect(await observed()).toEqual(second);
  expect(
    await player.query(api.tournaments.registrationFields.mine, {
      registrationId,
    }),
  ).toBeNull();
  expect(await orderCount(t)).toBe(0);
  expect(gatewayState.sessions).toHaveLength(0);
  await player.action(checkout, {
    ...delayed,
    expectedRevision: second.admissionRevision,
    expectedCancelledFiling: second.cancelledFiling,
    answers: { publisherId: "FRESH" },
  });
  expect(await orderCount(t)).toBe(1);
  expect(
    await player.query(api.tournaments.registrationFields.mine, {
      registrationId,
    }),
  ).toMatchObject({ answers: { publisherId: "FRESH" } });
  expect(JSON.stringify(gatewayState.sessions)).not.toContain(registrationId);
});

test("explicit app retry supersedes one unpaid session and cannot reopen a withdrawal", async () => {
  vi.stubEnv("NATIVE_ENTRY_CHECKOUT", "sandbox");
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId);
  const player = t.withIdentity(playerIdentity(1));
  const start = api.payments.checkout.createEntryCheckout;
  const expectedSubject = playerIdentity(1).subject;
  const first = await player.action(start, {
    tournamentId,
    returnTo: "app",
    expectedSubject,
  });
  const order = await latestOrderFor(t, tournamentId, 1);
  const retry = {
    tournamentId,
    returnTo: "app" as const,
    expectedSubject,
    expectedOrderId: order._id,
  };
  const second = await player.action(start, retry);
  if (first.kind !== "checkout" || second.kind !== "checkout")
    throw new Error("Expected checkout");
  expect(second.appReturnId).not.toBe(first.appReturnId);
  expect(gatewayState.expired).toEqual(["cs_test_1"]);
  expect(await orderCount(t)).toBe(1);
  await cancelRegistrationAsPlayer(player, tournamentId);
  await expect(player.action(start, retry)).rejects.toThrow("order changed");
  expect(gatewayState.sessions).toHaveLength(2);
});

test("the app can only pay an approved application and reuses the approved order", async () => {
  vi.stubEnv("NATIVE_ENTRY_CHECKOUT", "sandbox");
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId, {
    requiresApproval: true,
  });
  await insertPlayerUser(t, 1);
  const player = t.withIdentity(playerIdentity(1));
  const registrationId = await player.mutation(
    api.tournaments.registrations.registerSelf,
    { tournamentId },
  );
  const start = api.payments.checkout.createEntryCheckout;
  const request = {
    tournamentId,
    returnTo: "app" as const,
    expectedSubject: playerIdentity(1).subject,
  };
  await expect(player.action(start, request)).rejects.toThrow(
    "pending organizer approval",
  );
  expect(gatewayState.sessions).toHaveLength(0);
  await t
    .withIdentity(organizerIdentity)
    .mutation(api.tournaments.registrations.approveRegistration, {
      registrationId,
    });
  const order = await latestOrderFor(t, tournamentId, 1);
  const { publicCode } = await tournamentDoc(t, tournamentId);
  const status = () =>
    player.query(api.payments.queries.getMyEntryPayment, {
      publicCode,
      expectedSubject: playerIdentity(1).subject,
    });
  expect(await status()).toMatchObject({
    confirmed: false,
    order: { status: "requires_payment", orderId: order._id },
  });
  await player.action(start, { ...request, expectedOrderId: order._id });
  expect(await status()).toMatchObject({
    confirmed: false,
    order: { status: "awaiting_payment", orderId: order._id },
  });
  expect(gatewayState.sessions).toHaveLength(1);
  await completePayment(
    t,
    await latestOrderFor(t, tournamentId, 1),
    "approved",
  );
  expect(await status()).toMatchObject({
    confirmed: true,
    order: { status: "paid", orderId: order._id },
  });
});

test.each([
  [true, true],
  [true, false],
  [false, true],
  [false, false],
])(
  "private details stay out of Checkout through retries, approval=%s erase=%s",
  async (requiresApproval, erase) => {
    const t = createConvexTest();
    const { organizationId } = await seedOrganizer(t);
    const tournamentId = await seedPaidTournament(t, organizationId, {
      collect: true,
      requiresApproval,
    });
    const player = t.withIdentity(playerIdentity(1));
    const owner = t.withIdentity(organizerIdentity);
    const checkout = api.payments.checkout.createEntryCheckout;
    const answers = { publisherId: "SYN-PAY", eligible: true };
    const event = { tournamentId };
    if (requiresApproval) {
      const registrationId = await player.mutation(
        api.tournaments.registrations.registerSelf,
        { ...event, answers },
      );
      await owner.mutation(api.tournaments.registrations.approveRegistration, {
        registrationId,
      });
    } else {
      await expect(player.action(checkout, event)).rejects.toThrow(
        "publisher ID",
      );
      expect(gatewayState.sessions).toHaveLength(0);
    }
    await player.action(
      checkout,
      requiresApproval ? event : { ...event, answers },
    );
    const privacy = api.tournaments.registrationFields;
    const original = await latestOrderFor(t, tournamentId, 1);
    const target = {
      registrationId: original.registrationId as Id<"tournamentRegistrations">,
    };
    const mine = () => player.query(privacy.mine, target);
    const first = (await mine())!;
    expect(first).toMatchObject({ answers, shared: false });
    for (const draft of [answers, { ...answers, publisherId: "SYN-CHANGED" }]) {
      await player.action(checkout, { ...event, answers: draft });
      expect(await mine()).toEqual(first);
    }
    if (erase) {
      await player.mutation(privacy.decide, {
        ...target,
        answerId: first.answerId,
        revision: first.revision,
        decision: "delete",
      });
      await player.action(checkout, { ...event, answers });
      expect(await mine()).toBeNull();
    }
    await player.action(checkout, event);
    const order = await latestOrderFor(t, tournamentId, 1);
    expect(order._id).toBe(original._id);
    expect(gatewayState.sessions).toHaveLength(erase ? 5 : 4);
    expect(JSON.stringify([gatewayState.sessions, order])).not.toMatch(
      /SYN-|publisherId|eligible"/,
    );
    await completePayment(t, order, "synthetic");
    const registration = await player.query(
      api.tournaments.registrations.getMyRegistration,
      event,
    );
    expect(registration?.entryStatus).toBe("confirmed");
    expect(registration!._id).toBe(target.registrationId);
    expect(await mine()).toEqual(erase ? null : first);
  },
);

test.each([false, true])(
  "paid CSV Claim preserves private answers, revocation and deletion across checkout retries, prior sign-in %s",
  async (priorSignIn) => {
    const t = createConvexTest();
    const { organizationId } = await seedOrganizer(t);
    const tournamentId = await seedPaidTournament(t, organizationId, {
      collect: true,
    });
    const event = { tournamentId };
    const owner = t.withIdentity(organizerIdentity);
    const identity = { ...playerIdentity(1), emailVerified: true };
    const player = t.withIdentity(identity);
    const {
      registrations,
      entrantImport,
      lifecycle,
      registrationFields: privacy,
    } = api.tournaments;
    const checkout = api.payments.checkout.createEntryCheckout;
    await owner.mutation(lifecycle.updateTournamentVisibility, {
      ...event,
      visibility: "private",
    });
    const visitor = t.withIdentity(playerIdentity(2));
    await visitor.mutation(api.users.upsertMe, {});
    const answers = { publisherId: "SYN-PAID", eligible: true };
    await expect(
      visitor.action(checkout, { ...event, answers }),
    ).rejects.toThrow("not open for registration");
    const missing = { ...event, csv: "name,email\n," + identity.email };
    const blocked = await owner.query(entrantImport.preview, missing);
    expect(blocked.rows[0].detail).toContain("publisher ID");
    await expect(
      owner.mutation(entrantImport.confirm, {
        ...missing,
        token: blocked.token,
      }),
    ).rejects.toThrow("Fix errors");
    expect(await registrationRows(t, tournamentId)).toEqual([]);
    const file = {
      ...event,
      csv:
        "name,email,publisher_id,eligibility\n," +
        identity.email +
        ",SYN-PAID,yes",
    };
    const review = await owner.query(entrantImport.preview, file);
    expect(JSON.stringify(review)).not.toContain(answers.publisherId);
    expect(
      await owner.mutation(entrantImport.confirm, {
        ...file,
        token: review.token,
      }),
    ).toBe(1);
    const [guest] = await registrationRows(t, tournamentId);
    const target = { registrationId: guest._id };
    expect(await player.query(privacy.mine, target)).toBeNull();
    if (priorSignIn) await player.mutation(api.users.upsertMe, {});
    expect(await player.action(checkout, event)).toEqual({
      kind: "registered",
    });
    expect(
      await player.query(api.payments.queries.getMyEntryPayment, {
        publicCode: (await tournamentDoc(t, tournamentId)).publicCode,
        expectedSubject: identity.subject,
      }),
    ).toMatchObject({ confirmed: true, order: null });
    const mine = await player.query(privacy.mine, target);
    expect(mine).toMatchObject({ answers, shared: false, revision: 0 });
    expect(await owner.query(privacy.shared, target)).toBeNull();
    const version = { ...target, answerId: mine!.answerId };
    await player.mutation(privacy.decide, {
      ...version,
      decision: "share",
      revision: 0,
    });
    expect(await owner.query(privacy.shared, target)).toEqual(answers);
    expect(await visitor.query(privacy.shared, target)).toBeNull();
    expect(await visitor.query(privacy.mine, target)).toBeNull();
    await player.mutation(privacy.decide, {
      ...version,
      decision: "withdraw",
      revision: 1,
    });
    const moved = t.withIdentity({ ...identity, email: "moved@example.test" });
    await moved.mutation(api.users.upsertMe, {});
    const successor = t.withIdentity({
      ...playerIdentity(3),
      email: identity.email,
      emailVerified: true,
    });
    await successor.mutation(api.users.upsertMe, {});
    expect(await successor.query(privacy.mine, target)).toBeNull();
    await expect(
      successor.mutation(privacy.decide, {
        ...version,
        revision: 2,
        decision: "share",
      }),
    ).rejects.toThrow("changed");
    expect(
      await moved.mutation(registrations.registerSelf, {
        ...event,
        claimOnly: true,
      }),
    ).toBe(guest._id);
    expect(
      await moved.action(checkout, {
        ...event,
        answers: { publisherId: "SYN-NEW" },
      }),
    ).toEqual({ kind: "registered" });
    const replay = await owner.query(entrantImport.preview, file);
    expect(replay.rows[0].status).toBe("duplicate");
    await expect(
      owner.mutation(entrantImport.confirm, { ...file, token: replay.token }),
    ).rejects.toThrow("at least one new entrant");
    expect(await moved.query(privacy.mine, target)).toEqual({
      ...mine,
      revision: 2,
      shared: false,
    });
    expect(await owner.query(privacy.shared, target)).toBeNull();
    await moved.mutation(privacy.decide, {
      ...version,
      revision: 2,
      decision: "delete",
    });
    expect(await moved.action(checkout, event)).toEqual({ kind: "registered" });
    expect(await moved.query(privacy.mine, target)).toBeNull();
    expect(await registrationRows(t, tournamentId)).toMatchObject([
      {
        _id: guest._id,
        claimedGuestSeat: true,
        csvEmailKey: guest.csvEmailKey,
      },
    ]);
    expect(await orderCount(t)).toBe(0);
    expect(gatewayState.sessions).toEqual([]);
    expect(gatewayState.refunds).toEqual([]);
  },
);

test.each([false, true])(
  "a convention conflict leaves paid checkout and fulfillment unchanged (approval %s)",
  async (requiresApproval) => {
    const t = createConvexTest();
    const { organizationId } = await seedOrganizer(t);
    const owner = t.withIdentity(organizerIdentity);
    const player = t.withIdentity(playerIdentity(1));
    const tournamentId = await seedPaidTournament(t, organizationId, {
      requiresApproval,
    });
    const conventionId = await owner.mutation(
      api.conventions.lifecycle.createConvention,
      {
        organizationId,
        name: "Summer Con",
        startDate: START_DATE,
        endDate: START_DATE + 86400000,
        playerCapacity: 100,
      },
    );
    await owner.mutation(api.conventions.lifecycle.publishConvention, {
      conventionId,
    });
    await owner.mutation(api.conventions.events.attachTournament, {
      tournamentId,
      conventionId,
    });
    const free = await owner.mutation(
      api.conventions.events.createTournamentForConvention,
      {
        conventionId,
        name: "Side Event",
        playerCapacity: 16,
        format: "draft",
        phases: [{ phaseOrder: 1, phaseRoundMode: "dynamic" }],
      },
    );
    await owner.mutation(api.tournaments.lifecycle.publishTournament, {
      tournamentId: free,
    });
    await player.mutation(api.tournaments.registrations.registerSelf, {
      tournamentId: free,
    });
    const warning = async (id: typeof free) =>
      (
        await player.query(api.tournaments.lifecycle.getPublicTournament, {
          publicCode: (await tournamentDoc(t, id)).publicCode,
        })
      )?.convention?.scheduleWarning;
    expect(await warning(tournamentId)).toBe("same_start");
    if (requiresApproval) {
      const registrationId = await player.mutation(
        api.tournaments.registrations.registerSelf,
        { tournamentId },
      );
      await owner.mutation(api.tournaments.registrations.approveRegistration, {
        registrationId,
      });
      expect(await warning(tournamentId)).toBe("same_start");
    }
    expect(gatewayState.sessions).toHaveLength(0);
    await player.action(api.payments.checkout.createEntryCheckout, {
      tournamentId,
    });
    const snapshot = await player.query(
      api.payments.queries.getMyEntryPayment,
      {
        publicCode: (await tournamentDoc(t, tournamentId)).publicCode,
        expectedSubject: playerIdentity(1).subject,
      },
    );
    expect(snapshot?.scheduleWarning).toBe("same_start");
    expect(JSON.stringify(snapshot)).not.toMatch(/Side Event|Summer Con/);
    expect(await warning(free)).toBe("same_start");
    const order = await latestOrderFor(t, tournamentId, 1);
    expect(order.amountBreakdown.totalCents).toBe(2194);
    expect(
      (await tournamentDoc(t, tournamentId)).confirmedRegistrationCount,
    ).toBe(0);
    await completePayment(t, order, "conflict");
    expect(
      (await tournamentDoc(t, tournamentId)).confirmedRegistrationCount,
    ).toBe(1);
    expect((await tournamentDoc(t, free)).confirmedRegistrationCount).toBe(1);
    expect(await warning(tournamentId)).toBe("same_start");
    expect(gatewayState.sessions).toHaveLength(1);
    expect(
      await t.run((ctx) => ctx.db.query("paymentRefunds").first()),
    ).toBeNull();
  },
);

test("native waitlist retry binds the open offer, current admission and expiry without resubmitting answers", async () => {
  vi.stubEnv("NATIVE_ENTRY_CHECKOUT", "sandbox");
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId, {
    automaticWaitlist: true,
    collect: true,
  });
  const player = t.withIdentity(playerIdentity(1));
  const registrationId = await player.mutation(
    api.tournaments.registrations.registerSelf,
    {
      tournamentId,
      answers: { publisherId: "SYN-OFFER" },
    },
  );
  const { publicCode } = await tournamentDoc(t, tournamentId);
  const expectedSubject = playerIdentity(1).subject;
  const read = () =>
    player.query(api.payments.queries.getMyEntryPayment, {
      publicCode,
      expectedSubject,
    });
  const view = await read();
  const order = await latestOrderFor(t, tournamentId, 1);
  const registration = await player.query(
    api.tournaments.registrations.getMyRegistration,
    { tournamentId },
  );
  expect(registration?._id).toBe(registrationId);
  expect(view?.admissionRevision).toBeTruthy();
  expect(order.offerExpiresAt).toBeGreaterThan(Date.now());
  expect(view).toMatchObject({
    admissionRevision: registration?.admissionRevision,
    order: {
      orderId: order._id,
      status: "requires_payment",
      offerExpiresAt: order.offerExpiresAt,
    },
  });
  const args = {
    tournamentId,
    expectedSubject,
    returnTo: "app" as const,
    expectedOrderId: order._id,
    expectedRevision: view?.admissionRevision,
  };
  const start = api.payments.checkout.createEntryCheckout;
  await expect(
    player.action(start, { ...args, expectedRevision: "old" }),
  ).rejects.toThrow("Registration changed");
  expect(gatewayState.sessions).toHaveLength(0);
  await player.action(start, args);
  await player.action(start, args);
  expect(gatewayState.sessions).toHaveLength(2);
  expect((await read())?.order?.offerExpiresAt).toBe(order.offerExpiresAt);
  for (const value of [view, gatewayState.sessions]) {
    expect(JSON.stringify(value)).not.toContain("SYN-OFFER");
  }
  expect(JSON.stringify(gatewayState.sessions)).not.toContain(
    view!.admissionRevision!,
  );
  expect(await orderCount(t)).toBe(1);
  // The scheduled expiry may be late. Even an exact order and revision
  // cannot authorize a new session at the deadline.
  const beforeExpiry = await latestOrderFor(t, tournamentId, 1);
  vi.useFakeTimers();
  try {
    vi.setSystemTime(order.offerExpiresAt!);
    await expect(player.action(start, args)).rejects.toThrow(
      "check your payment offer",
    );
    expect(await latestOrderFor(t, tournamentId, 1)).toEqual(beforeExpiry);
    expect(gatewayState.sessions).toHaveLength(2);
    expect(gatewayState.expired).toEqual(["cs_test_1"]);
  } finally {
    vi.useRealTimers();
  }
});

test("native re-entry after an optional invitation expires needs the reviewed cancellation and preserves erased intake on retry", async () => {
  vi.useFakeTimers();
  vi.stubEnv("INVITATION_MAIL_MODE", "capture");
  vi.stubEnv("NATIVE_ENTRY_CHECKOUT", "sandbox");
  try {
    const t = createConvexTest();
    const { organizationId } = await seedOrganizer(t);
    const tournamentId = await seedPaidTournament(t, organizationId, {
      collect: true,
    });
    const identity = { ...playerIdentity(1), emailVerified: true };
    const player = t.withIdentity(identity);
    const { registrations, registrationFields } = api.tournaments;
    const checkout = api.payments.checkout.createEntryCheckout;
    await t
      .withIdentity(organizerIdentity)
      .mutation(api.personalInvitations.send, {
        tournamentId,
        email: identity.email,
      });
    const [invite] = await t.run((ctx) =>
      ctx.db.query("personalInvitations").take(1),
    );
    const personalInvitation = invite.reference!;
    await player.action(checkout, {
      tournamentId,
      personalInvitation,
      answers: { publisherId: "SYN-FIRST" },
    });
    const entry = async () =>
      (await player.query(registrations.getMyRegistration, { tournamentId }))!;
    const first = await entry();
    expect(first.admissionRevision).toBeTruthy();
    const original = await latestOrderFor(t, tournamentId, 1);
    await player.mutation(registrations.cancelMyRegistration, {
      tournamentId,
      expectedRevision: first.admissionRevision,
    });
    const cancelled = await entry();
    expect(cancelled.admissionRevision).not.toBe(first.admissionRevision);
    const app = {
      tournamentId,
      expectedSubject: identity.subject,
      returnTo: "app" as const,
      expectedRevision: cancelled.admissionRevision,
      previousOrderId: original._id,
      expectedCancelledFiling: cancelled.cancelledFiling,
    };
    // No expiry job has run. The old link cannot authorize a new filing.
    vi.setSystemTime(invite.expiresAt);
    const answers = { publisherId: "SYN-SECOND" };
    await expect(
      player.action(checkout, { ...app, personalInvitation, answers }),
    ).rejects.toThrow("invitation is unavailable");
    await expect(
      player.action(checkout, {
        ...app,
        expectedRevision: first.admissionRevision,
        answers,
      }),
    ).rejects.toThrow("Registration changed");
    await expect(
      player.action(checkout, { ...app, expectedOrderId: original._id }),
    ).rejects.toThrow("order changed");
    await expect(player.action(checkout, app)).rejects.toThrow("publisher ID");
    expect(await entry()).toEqual(cancelled);
    expect(gatewayState.sessions).toHaveLength(1);

    // The reviewed entry independently allows a fresh filing without the link.
    const result = await player.action(checkout, { ...app, answers });
    const pending = await entry();
    expect(pending._id).toBe(first._id);
    expect(pending.admissionRevision).not.toBe(cancelled.admissionRevision);
    const order = await latestOrderFor(t, tournamentId, 1);
    expect(order._id).not.toBe(original._id);
    expect(result).toMatchObject({ kind: "checkout", appOrderId: order._id });
    const target = { registrationId: pending._id };
    const mine = () => player.query(registrationFields.mine, target);
    const filed = (await mine())!;
    expect(filed).toMatchObject({ answers, shared: false });
    await player.mutation(registrationFields.decide, {
      ...target,
      answerId: filed.answerId,
      revision: filed.revision,
      decision: "delete",
    });
    const retry = {
      ...app,
      expectedOrderId: order._id,
      expectedRevision: pending.admissionRevision,
    };
    await player.action(checkout, { ...retry, answers });
    expect(await mine()).toBeNull();
    expect((await latestOrderFor(t, tournamentId, 1))._id).toBe(order._id);
    expect(gatewayState.sessions).toHaveLength(3);
    const sessions = JSON.stringify(gatewayState.sessions);
    expect(sessions).not.toMatch(/SYN-|publisherId/);
    for (const value of [
      personalInvitation,
      cancelled.admissionRevision!,
      pending.admissionRevision!,
    ])
      expect(sessions).not.toContain(value);
  } finally {
    vi.useRealTimers();
  }
});

test("the app checkout action cannot claim or charge a registration-only staff enrollment", async () => {
  vi.stubEnv("NATIVE_ENTRY_CHECKOUT", "sandbox");
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const { lifecycle, registrations } = api.tournaments;
  const owner = t.withIdentity(organizerIdentity);
  const tournamentId = await owner.mutation(lifecycle.createRegistrationEvent, {
    organizationId,
    name: "Roster",
    startDate: START_DATE,
    playerCapacity: 12,
  });
  await owner.mutation(lifecycle.publishTournament, { tournamentId });
  const identity = { ...playerIdentity(1), emailVerified: true };
  const player = t.withIdentity(identity);
  const registrationId = await owner.mutation(registrations.enrollPlayer, {
    tournamentId,
    email: identity.email,
  });
  const before = await registrationRows(t, tournamentId);
  const start = () =>
    player.action(api.payments.checkout.createEntryCheckout, {
      tournamentId,
      expectedSubject: identity.subject,
      returnTo: "app",
    });
  const { publicCode } = await tournamentDoc(t, tournamentId);
  const view = () =>
    player.query(api.payments.queries.getMyEntryPayment, {
      publicCode,
      expectedSubject: identity.subject,
    });
  expect(await view()).toBeNull();
  await expect(start()).rejects.toThrow("no entry fee");
  expect(await registrationRows(t, tournamentId)).toEqual(before);
  expect(
    await player.mutation(registrations.registerSelf, {
      tournamentId,
      claimOnly: true,
      personalInvitation: "expired",
    }),
  ).toBe(registrationId);
  await expect(start()).rejects.toThrow("no entry fee");
  expect(await view()).toBeNull();
  expect(await registrationRows(t, tournamentId)).toHaveLength(1);
  expect(await orderCount(t)).toBe(0);
  expect(gatewayState.sessions).toEqual([]);
});

test("a delayed web checkout cannot restore erased answers or reopen a withdrawn order", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await seedPaidTournament(t, organizationId, {
    collect: true,
  });
  const player = t.withIdentity(playerIdentity(1));
  const checkout = api.payments.checkout.createEntryCheckout;
  const initial = { tournamentId, answers: { publisherId: "SYN-FIRST" } };
  await player.action(checkout, initial);
  await cancelRegistrationAsPlayer(player, tournamentId);
  await expect(player.action(checkout, initial)).rejects.toThrow(
    "Registration changed",
  );
  expect(await orderCount(t)).toBe(1);
  expect(gatewayState.sessions).toHaveLength(1);
  expect(
    await t.run((ctx) => ctx.db.query("registrationAnswers").first()),
  ).toBeNull();
  const cancelled = await player.query(
    api.tournaments.registrations.getMyRegistration,
    { tournamentId },
  );
  await player.action(checkout, {
    ...initial,
    expectedRevision: cancelled!.admissionRevision,
    answers: { publisherId: "SYN-NEW" },
  });
  expect(await orderCount(t)).toBe(2);
});
