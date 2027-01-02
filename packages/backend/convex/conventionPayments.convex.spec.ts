/// <reference types="vite/client" />
import Stripe from "stripe";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  cancelBadgeAsPlayer,
  organizerIdentity,
  paymentReturnForPlayer,
  playerIdentity,
  rawSeed,
  refundFeesFirst,
  registrationOf,
  seedOrganizer,
  orderNow,
} from "./specHelpers";
import * as seats from "./model/seats";
import { createConvexTest, lastSeatRowFirst } from "./specHelpers.runtime";
import type { TestConvex } from "convex-test";
import type schema from "./schema";
import { seatsTaken } from "./model/seats";

// The badge money path end to end through the shared payment engine:
// checkout begin/attach, webhook fulfillment with the capacity re-check,
// player-cancel refunds with the repeat rule, the convention cancellation
// sweep, the completion payout, and the fee freeze. The Stripe gateway is
// mocked; every state change under test is a Convex mutation.

const gatewayState = vi.hoisted(() => ({
  sessions: [] as Array<Record<string, unknown>>,
  expired: [] as Array<string>,
  refunds: [] as Array<{ chargeId: string; amountCents: number }>,
  transfers: [] as Array<{ amountCents: number; sourceChargeId: string }>,
  nextSessionNumber: 1,
  completedSession: "",
  capabilityStatus: "active",
  refusedCharge: "",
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
    createCheckoutSession: async (args: Record<string, unknown>) => {
      gatewayState.sessions.push(args);
      const sessionId = `cs_test_${gatewayState.nextSessionNumber++}`;
      return { sessionId, url: `https://checkout.stripe.test/${sessionId}` };
    },
    expireCheckoutSession: async (args: { sessionId: string }) => {
      if (args.sessionId === gatewayState.completedSession)
        throw new Error("Already complete");
      gatewayState.expired.push(args.sessionId);
    },
    retrieveCheckoutSessionStatus: async ({
      sessionId,
    }: {
      sessionId: string;
    }) =>
      sessionId === gatewayState.completedSession ? "complete" : "expired",
    createRefund: async (args: { chargeId: string; amountCents: number }) => {
      gatewayState.refunds.push(args);
      return {
        stripeRefundId: `re_test_${gatewayState.refunds.length}`,
        status: "succeeded" as const,
      };
    },
    findRefundForRow: async () => null,
    retrieveTransfersCapabilityStatus: async () =>
      gatewayState.capabilityStatus,
    createTransfer: async (args: {
      amountCents: number;
      sourceChargeId: string;
    }) => {
      if (args.sourceChargeId === gatewayState.refusedCharge) {
        throw new Stripe.errors.StripeInvalidRequestError({
          type: "invalid_request_error",
          message: "Transfer refused",
        });
      }
      gatewayState.transfers.push(args);
      return { stripeTransferId: `tr_test_${gatewayState.transfers.length}` };
    },
  }),
}));

beforeEach(() => {
  gatewayState.sessions = [];
  gatewayState.expired = [];
  gatewayState.refunds = [];
  gatewayState.transfers = [];
  gatewayState.completedSession = "";
  gatewayState.nextSessionNumber = 1;
  gatewayState.capabilityStatus = "active";
  gatewayState.refusedCharge = "";
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

const START = Date.UTC(2027, 7, 6, 16, 0, 0);
const END = Date.UTC(2027, 7, 8, 23, 0, 0);
const BADGE_FEE_CENTS = 2000;

async function seedPaidConvention(
  t: TestConvex<typeof schema>,
  organizationId: Id<"organizations">,
  overrides?: { playerCapacity?: number; priceCents?: number },
) {
  const organizer = t.withIdentity(organizerIdentity);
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
  const conventionId: Id<"conventions"> = await organizer.mutation(
    api.conventions.lifecycle.createConvention,
    {
      organizationId,
      name: "Paid Gathering",
      startDate: START,
      endDate: END,
      playerCapacity: overrides?.playerCapacity ?? 50,
    },
  );
  // Price the seeded default pass (ADR 0004: fees live on ticket types).
  const ticketTypes = await organizer.query(
    api.conventions.ticketTypes.listTicketTypesForOrganizer,
    { conventionId, now: Date.now() },
  );
  const ticketTypeId = ticketTypes[0]!._id;
  await organizer.mutation(api.conventions.ticketTypes.updateTicketType, {
    ticketTypeId,
    name: "Weekend badge",
    priceCents: overrides?.priceCents ?? BADGE_FEE_CENTS,
  });
  await organizer.mutation(api.conventions.lifecycle.publishConvention, {
    conventionId,
  });
  return { conventionId, ticketTypeId };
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

async function latestBadgeOrder(
  t: TestConvex<typeof schema>,
  conventionId: Id<"conventions">,
  n: number,
) {
  const badge = await t
    .withIdentity(playerIdentity(n))
    .query(api.conventions.registrations.getMyBadge, { conventionId });
  const order = await t.run(async (ctx) =>
    (
      await ctx.db
        .query("paymentOrders")
        .withIndex("by_registrationId", (q) =>
          q.eq("registrationId", badge!._id),
        )
        .order("desc")
        .take(1)
    ).at(0),
  );
  if (!order) {
    throw new Error("No badge order found in test");
  }
  return order;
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

async function buyBadge(
  t: TestConvex<typeof schema>,
  conventionId: Id<"conventions">,
  ticketTypeId: Id<"conventionTicketTypes">,
  n: number,
  eventSuffix: string,
) {
  await insertPlayerUser(t, n);
  await t
    .withIdentity(playerIdentity(n))
    .action(api.payments.checkout.createBadgeCheckout, {
      conventionId,
      ticketTypeId,
    });
  const order = await latestBadgeOrder(t, conventionId, n);
  await completePayment(t, order, eventSuffix);
  return order;
}

async function drainScheduler(t: TestConvex<typeof schema>) {
  await t.finishAllScheduledFunctions(vi.runAllTimers);
}

test("players paying for badges together use different rows of seats", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const { conventionId, ticketTypeId } = await seedPaidConvention(
    t,
    organizationId,
  );
  await insertPlayerUser(t, 1);
  const random = lastSeatRowFirst();
  const spread = vi.spyOn(seats, "spreadSeats");
  try {
    await t
      .withIdentity(playerIdentity(1))
      .action(api.payments.checkout.createBadgeCheckout, {
        conventionId,
        ticketTypeId,
      });
    expect(spread).toHaveBeenCalledTimes(1);
    await completePayment(t, await latestBadgeOrder(t, conventionId, 1), "one");
  } finally {
    random.mockRestore();
    spread.mockRestore();
  }
  const rows = await t.run((ctx) => ctx.db.query("seatCounts").collect());
  expect(rows.map(({ shard, taken }) => [shard, taken]).sort()).toEqual([
    [15, 1],
    [3, 1],
  ]);
});

test.each(["failure", "success"])(
  "a completed badge checkout blocks retries until async %s",
  async (outcome) => {
    const t = createConvexTest();
    const { organizationId } = await seedOrganizer(t);
    const args = await seedPaidConvention(t, organizationId);
    await insertPlayerUser(t, 1);
    const player = t.withIdentity(playerIdentity(1));
    const start = () =>
      player.action(api.payments.checkout.createBadgeCheckout, args);
    const read = () => latestBadgeOrder(t, args.conventionId, 1);
    await start();
    const original = await read();
    gatewayState.completedSession = original.stripeCheckoutSessionId!;
    const failure = {
      stripeEventId: "evt_failed",
      orderId: original._id,
      sessionId: gatewayState.completedSession,
    };
    const fail = internal.payments.webhooks.handleAsyncPaymentFailed;
    await expect(start()).rejects.toThrow("still being processed");
    await expect(start()).rejects.toThrow("still being processed");
    expect(await read()).toMatchObject({
      status: "requires_payment",
      supersededSessionId: failure.sessionId,
    });
    expect(gatewayState.sessions).toHaveLength(1);
    if (outcome === "success") {
      await completePayment(t, original, "delayed");
      await t.mutation(fail, failure);
      await expect(start()).rejects.toThrow(
        "Already registered for this convention",
      );
      expect(gatewayState.sessions).toHaveLength(1);
    } else {
      await t.mutation(fail, failure);
      await start();
      const replacement = await read();
      expect(replacement._id).not.toBe(original._id);
      expect(replacement.stripeCheckoutSessionId).toBe("cs_test_2");
      expect(
        (await t.run((ctx) => ctx.db.get("paymentOrders", original._id)))
          ?.status,
      ).toBe("failed");
      await t.mutation(fail, failure);
      await t.mutation(fail, { ...failure, stripeEventId: "evt_stale" });
      expect(await read()).toEqual(replacement);
      await completePayment(t, replacement, "retry");
    }
    expect((await read()).status).toBe("paid");
    expect((await registrationOf(t, original)).entryStatus).toBe("confirmed");
  },
);

test("badge checkout files a pending badge and the webhook confirms it, owning the order by conventionId", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const { conventionId, ticketTypeId } = await seedPaidConvention(
    t,
    organizationId,
  );
  await insertPlayerUser(t, 1);
  const player = t.withIdentity(playerIdentity(1));

  // The free-registration path refuses a paid ticket.
  await expect(
    player.mutation(api.conventions.registrations.registerSelfForConvention, {
      conventionId,
      ticketTypeId,
    }),
  ).rejects.toThrow(/payment checkout/);

  await player.action(api.payments.checkout.createBadgeCheckout, {
    conventionId,
    ticketTypeId,
  });
  const code = await t.run(
    async (ctx) => (await ctx.db.get("conventions", conventionId))!.publicCode,
  );
  const eventUrl = `https://app.test/conventions/${code}`;
  expect(gatewayState.sessions[0]).toMatchObject({
    successUrl: `${eventUrl}/payment?session_id={CHECKOUT_SESSION_ID}`,
    cancelUrl: eventUrl,
  });
  let badge = await player.query(api.conventions.registrations.getMyBadge, {
    conventionId,
  });
  expect(badge?.entryStatus).toBe("pending");
  let order = await latestBadgeOrder(t, conventionId, 1);
  expect(await paymentReturnForPlayer(player, { conventionId })).toMatchObject({
    entry: { entryStatus: "pending" },
    order: { orderId: order._id, status: "awaiting_payment" },
  });
  expect(order).toMatchObject({
    conventionId,
    status: "awaiting_payment",
  });
  // Exactly one owner: a badge order never carries a tournamentId.
  expect(order.tournamentId).toBeUndefined();

  await completePayment(t, order, "one");
  badge = await player.query(api.conventions.registrations.getMyBadge, {
    conventionId,
  });
  expect(badge?.entryStatus).toBe("confirmed");
  order = await latestBadgeOrder(t, conventionId, 1);
  expect(await paymentReturnForPlayer(player, { conventionId })).toMatchObject({
    entry: { entryStatus: "confirmed" },
    order: { orderId: order._id, status: "paid" },
  });
  expect(order.status).toBe("paid");
  expect(await t.run((ctx) => seatsTaken(ctx, conventionId))).toBe(1);
});

test("an invite link admits a first-time payer to a private convention, and revoking it mid-checkout strands nobody", async () => {
  // Before the convention, whose end is the default ticket-sale deadline.
  vi.setSystemTime(START - 30 * 24 * 3600 * 1000);
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const args = await seedPaidConvention(t, organizationId);
  const { conventionId } = args;
  const organizer = t.withIdentity(organizerIdentity);
  await organizer.mutation(
    api.conventions.lifecycle.updateConventionVisibility,
    { conventionId, visibility: "private" },
  );
  const inviteCode = await organizer.mutation(
    api.conventions.invites.createInviteLink,
    { conventionId },
  );
  await insertPlayerUser(t, 1);
  await insertPlayerUser(t, 2);
  const buyer = t.withIdentity(playerIdentity(1));
  const late = t.withIdentity(playerIdentity(2));
  const checkout = (player: typeof buyer, code?: string) =>
    player.action(api.payments.checkout.createBadgeCheckout, {
      ...args,
      inviteCode: code,
    });

  // A refused checkout files no badge, no order and no Stripe session, so it
  // cannot leave the row that would re-admit the player later.
  for (const bad of [undefined, "0000000000"]) {
    await expect(checkout(buyer, bad)).rejects.toThrow(/not open/);
  }
  expect(
    await t.run(async (ctx) => [
      ...(await ctx.db.query("conventionRegistrations").collect()),
      ...(await ctx.db.query("paymentOrders").collect()),
    ]),
  ).toEqual([]);
  expect(gatewayState.sessions).toEqual([]);

  // The free path refuses in the same words, not by describing the ticket.
  await expect(
    buyer.mutation(
      api.conventions.registrations.registerSelfForConvention,
      args,
    ),
  ).rejects.toThrow("Convention registration is not open");

  // The invite is not a fee waiver.
  await expect(
    buyer.mutation(api.conventions.registrations.registerSelfForConvention, {
      ...args,
      inviteCode,
    }),
  ).rejects.toThrow(/payment checkout/);

  await checkout(buyer, inviteCode);
  // The code is a secret: Stripe's return URLs never carry it.
  expect(JSON.stringify(gatewayState.sessions)).not.toContain(inviteCode);
  const order = await latestBadgeOrder(t, conventionId, 1);
  expect(order).toMatchObject({ conventionId, status: "awaiting_payment" });
  expect(order.amountBreakdown.totalCents).toBeGreaterThan(BADGE_FEE_CENTS);

  await organizer.mutation(api.conventions.invites.disableInviteLink, {
    conventionId,
  });
  await expect(checkout(late, inviteCode)).rejects.toThrow(/not open/);
  // The pending badge re-admits its buyer: the page still opens, a retry
  // reuses the order, and the payment confirms exactly one seat.
  const { publicCode } = (await t.run((ctx) =>
    ctx.db.get("conventions", conventionId),
  ))!;
  expect(
    await buyer.query(api.conventions.lifecycle.getPublicConvention, {
      publicCode,
    }),
  ).toMatchObject({ invited: false });
  await checkout(buyer);
  const retried = await latestBadgeOrder(t, conventionId, 1);
  expect(retried._id).toBe(order._id);
  await completePayment(t, retried, "invited");
  expect(await paymentReturnForPlayer(buyer, { conventionId })).toMatchObject({
    entry: { entryStatus: "confirmed" },
    order: { orderId: order._id, status: "paid" },
  });
  expect(await t.run((ctx) => seatsTaken(ctx, conventionId))).toBe(1);
});

test.each(["attached", "detached"])(
  "a sold-out badge refunds payment on the %s session",
  async (session) => {
    const t = createConvexTest();
    const { organizationId } = await seedOrganizer(t);
    const { conventionId, ticketTypeId } = await seedPaidConvention(
      t,
      organizationId,
      { playerCapacity: 1 },
    );
    await insertPlayerUser(t, 1);
    await insertPlayerUser(t, 2);

    // Both begin checkout while a badge is still available.
    await t
      .withIdentity(playerIdentity(1))
      .action(api.payments.checkout.createBadgeCheckout, {
        conventionId,
        ticketTypeId,
      });
    await t
      .withIdentity(playerIdentity(2))
      .action(api.payments.checkout.createBadgeCheckout, {
        conventionId,
        ticketTypeId,
      });

    const player = t.withIdentity(playerIdentity(2));
    const losingOrder = await latestBadgeOrder(t, conventionId, 2);
    if (session === "detached") {
      gatewayState.completedSession = losingOrder.stripeCheckoutSessionId!;
      await expect(
        player.action(api.payments.checkout.createBadgeCheckout, {
          conventionId,
          ticketTypeId,
        }),
      ).rejects.toThrow("still being processed");
    }
    await completePayment(t, await latestBadgeOrder(t, conventionId, 1), "won");
    await completePayment(t, losingOrder, "lost");
    expect(
      await paymentReturnForPlayer(player, { conventionId }),
    ).toMatchObject({
      entry: { entryStatus: "cancelled" },
      order: { orderId: losingOrder._id, status: "paid", cancelOutcome: null },
    });

    expect(
      (
        await t
          .withIdentity(playerIdentity(2))
          .query(api.conventions.registrations.getMyBadge, { conventionId })
      )?.entryStatus,
    ).toBe("cancelled");
    await drainScheduler(t);
    expect(gatewayState.refunds).toHaveLength(1);
    const loserOrder = await latestBadgeOrder(t, conventionId, 2);
    expect(loserOrder.status).toBe("refunded");
    expect(
      await paymentReturnForPlayer(player, { conventionId }),
    ).toMatchObject({
      entry: { entryStatus: "cancelled" },
      order: {
        orderId: losingOrder._id,
        status: "refunded",
        cancelOutcome: null,
      },
    });
    const refund = await t.run(async (ctx) =>
      ctx.db
        .query("paymentRefunds")
        .withIndex("by_orderId", (q) => q.eq("orderId", loserOrder._id))
        .unique(),
    );
    expect(refund).toMatchObject({
      reason: "seat_unavailable",
      kind: "full",
      status: "succeeded",
      amountCents: loserOrder.amountBreakdown.totalCents,
      conventionId,
    });
    expect(
      await player.query(api.payments.queries.getMyBadgeRefundFlag, {
        conventionId,
      }),
    ).toEqual({ repeatDropFeesKept: false });
    expect(await t.run((ctx) => seatsTaken(ctx, conventionId))).toBe(1);
  },
);

test("the badge warning starts before the player refund settles and remains after settlement", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const { conventionId, ticketTypeId } = await seedPaidConvention(
    t,
    organizationId,
  );
  const order = await buyBadge(t, conventionId, ticketTypeId, 1, "badge");
  const player = t.withIdentity(playerIdentity(1));
  const flag = () =>
    player.query(api.payments.queries.getMyBadgeRefundFlag, { conventionId });

  expect(await flag()).toEqual({ repeatDropFeesKept: false });
  await cancelBadgeAsPlayer(player, conventionId);
  const refund = await t.run((ctx) =>
    ctx.db
      .query("paymentRefunds")
      .withIndex("by_orderId", (q) => q.eq("orderId", order._id))
      .unique(),
  );
  expect(refund).toMatchObject({
    reason: "player_cancel",
    kind: "full",
    status: "pending",
  });
  expect(gatewayState.refunds).toHaveLength(0);
  expect(await flag()).toEqual({ repeatDropFeesKept: true });

  await drainScheduler(t);
  expect((await latestBadgeOrder(t, conventionId, 1)).status).toBe("refunded");
  expect(await flag()).toEqual({ repeatDropFeesKept: true });
});

async function queueRepeatBadgeCancellation() {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const { conventionId, ticketTypeId } = await seedPaidConvention(
    t,
    organizationId,
  );
  await buyBadge(t, conventionId, ticketTypeId, 1, "first");
  const player = t.withIdentity(playerIdentity(1));

  await cancelBadgeAsPlayer(player, conventionId);
  await drainScheduler(t);
  const firstOrder = await latestBadgeOrder(t, conventionId, 1);
  expect(firstOrder.status).toBe("refunded");
  expect(gatewayState.refunds).toHaveLength(1);
  expect(gatewayState.refunds[0]!.amountCents).toBe(
    firstOrder.amountBreakdown.totalCents,
  );

  // Pay again, cancel again: the repeat-drop rule keeps the fees.
  await player.action(api.payments.checkout.createBadgeCheckout, {
    conventionId,
    ticketTypeId,
  });
  await completePayment(
    t,
    await latestBadgeOrder(t, conventionId, 1),
    "second",
  );
  await cancelBadgeAsPlayer(player, conventionId);
  return { t, organizationId, conventionId, ticketTypeId, player };
}

test("a convention fee refund can settle before the badge cost", async () => {
  const { t, conventionId, player } = await queueRepeatBadgeCancellation();
  const order = await latestBadgeOrder(t, conventionId, 1);
  await refundFeesFirst(t, { conventionId }, order._id);
  const total = order.amountBreakdown.totalCents;
  expect(gatewayState.refunds.map((r) => r.amountCents)).toEqual([
    total,
    total - BADGE_FEE_CENTS,
  ]);
  expect(await paymentReturnForPlayer(player, { conventionId })).toMatchObject({
    entry: { entryStatus: "cancelled" },
    order: { orderId: order._id, status: "partially_refunded" },
  });
  await drainScheduler(t);
  expect((await latestBadgeOrder(t, conventionId, 1)).status).toBe("refunded");
});

async function repeatBadgeCancellation() {
  const { t, organizationId, conventionId, ticketTypeId, player } =
    await queueRepeatBadgeCancellation();
  await drainScheduler(t);
  const secondOrder = await latestBadgeOrder(t, conventionId, 1);
  expect(secondOrder.status).toBe("partially_refunded");
  expect(await paymentReturnForPlayer(player, { conventionId })).toMatchObject({
    entry: { entryStatus: "cancelled" },
    order: {
      orderId: secondOrder._id,
      status: "partially_refunded",
      cancelOutcome: null,
    },
  });
  expect(gatewayState.refunds).toHaveLength(2);
  expect(gatewayState.refunds[1]!.amountCents).toBe(BADGE_FEE_CENTS);

  return { t, organizationId, conventionId, ticketTypeId, secondOrder };
}

test("cancelling a paid badge refunds in full, and only the badge cost on a repeat", async () => {
  const { t, organizationId, conventionId } = await repeatBadgeCancellation();
  const owner = t.withIdentity(organizerIdentity);
  await expect(
    owner.mutation(api.conventions.lifecycle.deleteConvention, {
      conventionId,
    }),
  ).rejects.toThrow("badge history");
  await owner.mutation(api.conventions.lifecycle.cancelConvention, {
    conventionId,
  });
  await expect(
    owner.mutation(api.conventions.lifecycle.deleteConvention, {
      conventionId,
    }),
  ).rejects.toThrow("badge history");
  await drainScheduler(t);
  await expect(
    owner.mutation(api.conventions.lifecycle.deleteConvention, {
      conventionId,
    }),
  ).rejects.toThrow("badge history");
  await owner.mutation(api.organizations.archiveOrganization, {
    organizationId,
    confirmationName: "Test Org",
  });
});

test("the badge refund default anchors to the convention start: the panel promises what cancelling does", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const { conventionId, ticketTypeId } = await seedPaidConvention(
    t,
    organizationId,
  );
  await buyBadge(t, conventionId, ticketTypeId, 1, "first");
  const player = t.withIdentity(playerIdentity(1));

  // Before the start, the window (refundDeadline ?? startDate) is open.
  expect((await orderNow(player, { conventionId }))!.cancelOutcome).toBe(
    "full_refund",
  );

  // Mid-con, the panel and the cancel mutation agree: no refund.
  const purchase = await latestBadgeOrder(t, conventionId, 1);
  vi.setSystemTime(START + 60 * 60 * 1000);
  expect((await orderNow(player, { conventionId }))!.cancelOutcome).toBe(
    "no_refund",
  );
  await cancelBadgeAsPlayer(player, conventionId);
  await drainScheduler(t);
  expect(gatewayState.refunds).toHaveLength(0);
  expect((await latestBadgeOrder(t, conventionId, 1)).status).toBe("paid");
  expect(await paymentReturnForPlayer(player, { conventionId })).toMatchObject({
    entry: { entryStatus: "cancelled" },
    order: { orderId: purchase._id, status: "paid", cancelOutcome: null },
  });
});

test("cancelling the convention makes every badge holder whole", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const { conventionId, ticketTypeId } = await seedPaidConvention(
    t,
    organizationId,
  );
  await buyBadge(t, conventionId, ticketTypeId, 1, "a");
  await buyBadge(t, conventionId, ticketTypeId, 2, "b");
  // Player 3 opens a checkout but never pays.
  await insertPlayerUser(t, 3);
  await t
    .withIdentity(playerIdentity(3))
    .action(api.payments.checkout.createBadgeCheckout, {
      conventionId,
      ticketTypeId,
    });
  const openOrder = await latestBadgeOrder(t, conventionId, 3);

  await t
    .withIdentity(organizerIdentity)
    .mutation(api.conventions.lifecycle.cancelConvention, { conventionId });
  await drainScheduler(t);

  // The open checkout closed and the pending badge behind it is withdrawn
  // rather than stranded "pending" on a cancelled convention; the paid
  // badges keep their seats until their refunds settle.
  expect(
    (await t.run(async (ctx) => ctx.db.get("paymentOrders", openOrder._id)))
      ?.status,
  ).toBe("canceled");
  expect((await registrationOf(t, openOrder)).entryStatus).toBe("cancelled");

  expect(gatewayState.refunds).toHaveLength(2);
  const refunds = await t.run(async (ctx) =>
    ctx.db
      .query("paymentRefunds")
      .withIndex("by_conventionId_and_status", (q) =>
        q.eq("conventionId", conventionId).eq("status", "succeeded"),
      )
      .take(8),
  );
  expect(refunds).toHaveLength(2);
  for (const refund of refunds) {
    expect(refund.reason).toBe("convention_cancelled");
  }
});

test("completing a paid convention pays the badge fees out to the organization", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const { conventionId, ticketTypeId } = await seedPaidConvention(
    t,
    organizationId,
  );
  await buyBadge(t, conventionId, ticketTypeId, 1, "a");
  await buyBadge(t, conventionId, ticketTypeId, 2, "b");

  const organizer = t.withIdentity(organizerIdentity);
  const archive = () =>
    organizer.mutation(api.organizations.archiveOrganization, {
      organizationId,
      confirmationName: "Test Org",
    });
  await organizer.mutation(api.conventions.lifecycle.completeConvention, {
    conventionId,
  });
  await expect(archive()).rejects.toThrow("Payments for “Paid Gathering”");
  await drainScheduler(t);

  const payout = await t.run(async (ctx) =>
    ctx.db
      .query("eventPayouts")
      .withIndex("by_conventionId", (q) => q.eq("conventionId", conventionId))
      .unique(),
  );
  expect(payout).toMatchObject({
    status: "completed",
    conventionId,
    totalEntryCents: BADGE_FEE_CENTS * 2,
    netCents: BADGE_FEE_CENTS * 2,
  });
  expect(gatewayState.transfers).toHaveLength(2);
  for (const transfer of gatewayState.transfers) {
    expect(transfer.amountCents).toBe(BADGE_FEE_CENTS);
  }
  const summary = await t
    .withIdentity(organizerIdentity)
    .query(api.payments.payouts.getConventionPayout, { conventionId });
  expect(summary?.status).toBe("completed");
  await expect(
    organizer.mutation(api.conventions.lifecycle.deleteConvention, {
      conventionId,
    }),
  ).rejects.toThrow("badge history");
  const journal = await organizer.query(
    api.conventions.auditLog.listAuditEvents,
    {
      conventionId,
      paginationOpts: { cursor: null, numItems: 20 },
    },
  );
  expect(journal.page.map((row) => row.event.type)).toContain(
    "convention_completed",
  );
  expect((await latestBadgeOrder(t, conventionId, 1)).status).toBe("paid");
  await archive();
});

test("the ticket price freezes once any order exists", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const { conventionId, ticketTypeId } = await seedPaidConvention(
    t,
    organizationId,
  );
  await insertPlayerUser(t, 1);
  await t
    .withIdentity(playerIdentity(1))
    .action(api.payments.checkout.createBadgeCheckout, {
      conventionId,
      ticketTypeId,
    });

  await expect(
    t
      .withIdentity(organizerIdentity)
      .mutation(api.conventions.ticketTypes.updateTicketType, {
        ticketTypeId,
        name: "Weekend badge",
        priceCents: 2500,
      }),
  ).rejects.toThrow(/locked once a payment exists/);
});

test("a child event's entry payout and the parent's badge payout settle independently", async () => {
  const ENTRY_FEE_CENTS = 1500;
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const { conventionId, ticketTypeId } = await seedPaidConvention(
    t,
    organizationId,
  );
  const organizer = t.withIdentity(organizerIdentity);

  // A paid tournament attached as a child of the convention.
  const tournamentId = await organizer.mutation(
    api.conventions.events.createTournamentForConvention,
    {
      conventionId,
      name: "Side Event Cup",
      startDate: START,
      playerCapacity: 16,
      format: "modern",
      phases: [{ phaseOrder: 1, phaseRoundMode: "dynamic" }],
    },
  );
  await organizer.mutation(api.tournaments.lifecycle.updateTournamentSetup, {
    tournamentId,
    entryFeeCents: ENTRY_FEE_CENTS,
  });
  await organizer.mutation(api.tournaments.lifecycle.publishTournament, {
    tournamentId,
  });

  // Player 1 buys a badge; player 2 pays entry into the child event. The
  // entry order is owned by the tournament alone even though the
  // tournament belongs to the convention (exactly-one-of owner pair).
  await buyBadge(t, conventionId, ticketTypeId, 1, "badge");
  await insertPlayerUser(t, 2);
  await t
    .withIdentity(playerIdentity(2))
    .action(api.payments.checkout.createEntryCheckout, { tournamentId });
  const entryOrder = await t.run(async (ctx) =>
    (
      await ctx.db
        .query("paymentOrders")
        .withIndex("by_tournamentId_and_status_and_offerGeneration", (q) =>
          q.eq("tournamentId", tournamentId).eq("status", "awaiting_payment"),
        )
        .take(1)
    ).at(0),
  );
  expect(entryOrder?.conventionId).toBeUndefined();
  await completePayment(t, entryOrder!, "entry");

  // The tournament settles from its own completion sweep first...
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

  // ...then the convention from completeConvention, independently.
  await organizer.mutation(api.conventions.lifecycle.completeConvention, {
    conventionId,
  });
  await drainScheduler(t);

  // Two payout rows, one per owner, each covering only its own orders.
  const tournamentPayout = await t.run(async (ctx) =>
    ctx.db
      .query("eventPayouts")
      .withIndex("by_tournamentId", (q) => q.eq("tournamentId", tournamentId))
      .unique(),
  );
  expect(tournamentPayout).toMatchObject({
    status: "completed",
    totalEntryCents: ENTRY_FEE_CENTS,
    netCents: ENTRY_FEE_CENTS,
  });
  expect(tournamentPayout?.conventionId).toBeUndefined();
  const conventionPayout = await t.run(async (ctx) =>
    ctx.db
      .query("eventPayouts")
      .withIndex("by_conventionId", (q) => q.eq("conventionId", conventionId))
      .unique(),
  );
  expect(conventionPayout).toMatchObject({
    status: "completed",
    totalEntryCents: BADGE_FEE_CENTS,
    netCents: BADGE_FEE_CENTS,
  });
  expect(conventionPayout?.tournamentId).toBeUndefined();

  // Each sweep transferred exactly its own charge — neither picked up the
  // other owner's order.
  expect(gatewayState.transfers).toHaveLength(2);
  expect(gatewayState.transfers[0]).toMatchObject({
    amountCents: ENTRY_FEE_CENTS,
    sourceChargeId: "ch_entry",
  });
  expect(gatewayState.transfers[1]).toMatchObject({
    amountCents: BADGE_FEE_CENTS,
    sourceChargeId: "ch_badge",
  });

  // A late dispute on each charge stays visible even after both payouts.
  for (const charge of ["entry", "badge"]) {
    await t.mutation(internal.payments.webhooks.handleDisputeCreated, {
      stripeEventId: "evt_dispute_" + charge,
      stripeChargeId: "ch_" + charge,
    });
  }
  const disputes = (cursor: string | null) =>
    organizer.query(api.payments.queries.listPaymentExceptions, {
      organizationId,
      section: "disputed",
      paginationOpts: { numItems: 1, cursor },
    });
  const first = await disputes(null);
  expect(first.page).toMatchObject([
    { event: { conventionId }, details: { transferStatus: "sent" } },
  ]);
  expect(first.isDone).toBe(false);
  expect((await disputes(first.continueCursor)).page).toMatchObject([
    {
      event: { tournamentId },
      details: { orderId: entryOrder!._id, transferStatus: "sent" },
    },
  ]);
});

test("completing straight from registration lapses open checkouts before the payout", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const { conventionId, ticketTypeId } = await seedPaidConvention(
    t,
    organizationId,
  );
  await buyBadge(t, conventionId, ticketTypeId, 1, "a");
  // Player 2 opens a checkout but never pays.
  await insertPlayerUser(t, 2);
  await t
    .withIdentity(playerIdentity(2))
    .action(api.payments.checkout.createBadgeCheckout, {
      conventionId,
      ticketTypeId,
    });
  const openOrder = await latestBadgeOrder(t, conventionId, 2);
  expect(openOrder.status).toBe("awaiting_payment");

  // Sales run until completion (there is no start transition, ADR 0004),
  // so the completion itself must close the live checkouts.
  await t
    .withIdentity(organizerIdentity)
    .mutation(api.conventions.lifecycle.completeConvention, { conventionId });
  await drainScheduler(t);

  const closed = await t.run(async (ctx) =>
    ctx.db.get("paymentOrders", openOrder._id),
  );
  expect(closed?.status).toBe("canceled");
  expect(gatewayState.expired).toContain(openOrder.stripeCheckoutSessionId);
  // The pending badge behind it lapses with the order (the webhook's expiry
  // would have withdrawn it the same way), with the audit line to match;
  // the paid badge is untouched.
  const lapsedBadge = await t
    .withIdentity(playerIdentity(2))
    .query(api.conventions.registrations.getMyBadge, { conventionId });
  expect(lapsedBadge?.entryStatus).toBe("cancelled");
  const paidBadge = await t
    .withIdentity(playerIdentity(1))
    .query(api.conventions.registrations.getMyBadge, { conventionId });
  expect(paidBadge?.entryStatus).toBe("confirmed");
  const auditTypes = await t.run(async (ctx) =>
    (
      await ctx.db
        .query("conventionAuditEvents")
        .withIndex("by_conventionId", (q) => q.eq("conventionId", conventionId))
        .take(64)
    )
      .map((row) => row.event)
      .filter(
        (event) =>
          "player" in event && event.player.registrationId === lapsedBadge?._id,
      )
      .map((event) => event.type),
  );
  expect(auditTypes).toContain("payment_expired");

  // The payout covers only the paid badge, and nothing is left to block
  // deletion once it lands.
  const payout = await t.run(async (ctx) =>
    ctx.db
      .query("eventPayouts")
      .withIndex("by_conventionId", (q) => q.eq("conventionId", conventionId))
      .unique(),
  );
  expect(payout).toMatchObject({
    status: "completed",
    totalEntryCents: BADGE_FEE_CENTS,
  });
  expect(gatewayState.transfers).toHaveLength(1);
});

test("archive waits for a pending badge to close and reopens for a late payment without seating the buyer", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const { conventionId, ticketTypeId } = await seedPaidConvention(
    t,
    organizationId,
  );
  const owner = t.withIdentity(organizerIdentity);
  const archive = () =>
    owner.mutation(api.organizations.archiveOrganization, {
      organizationId,
      confirmationName: "Test Org",
    });
  await insertPlayerUser(t, 1);
  const player = t.withIdentity(playerIdentity(1));
  await expect(archive()).rejects.toThrow("Finish or cancel the convention");
  await player.action(api.payments.checkout.createBadgeCheckout, {
    conventionId,
    ticketTypeId,
  });
  const order = await latestBadgeOrder(t, conventionId, 1);
  await owner.mutation(api.conventions.lifecycle.cancelConvention, {
    conventionId,
  });
  await expect(archive()).rejects.toThrow("Payments for “Paid Gathering”");
  await drainScheduler(t);
  await archive();
  await completePayment(t, order, "late");
  const blocker = await owner.query(api.organizations.getArchiveBlocker, {
    organizationId,
  });
  expect(blocker).toMatchObject({ kind: "convention", name: "Paid Gathering" });
  expect(
    await owner.query(api.conventions.lifecycle.getManagedConvention, {
      publicCode: blocker!.publicCode,
    }),
  ).toMatchObject({ convention: { _id: conventionId } });
  await expect(archive()).rejects.toThrow("must settle");
  await drainScheduler(t);
  expect(
    await player.query(api.conventions.registrations.getMyBadge, {
      conventionId,
    }),
  ).toMatchObject({ entryStatus: "cancelled" });
  expect(gatewayState.refunds).toHaveLength(1);
  await archive();
});

test.each(["before", "after"] as const)(
  "a dispute %s the refund result still blocks archive",
  async (ordering) => {
    const t = createConvexTest();
    const { organizationId } = await seedOrganizer(t);
    const { conventionId, ticketTypeId } = await seedPaidConvention(
      t,
      organizationId,
    );
    const order = await buyBadge(t, conventionId, ticketTypeId, 1, "disputed");
    const owner = t.withIdentity(organizerIdentity);
    await owner.mutation(api.conventions.lifecycle.cancelConvention, {
      conventionId,
    });
    // Run only the queueing stage so the dispute can land while the refund is in flight.
    await t.mutation(internal.payments.refunds.cancelEventPaymentsSweep, {
      conventionId,
    });
    if (ordering === "after") await drainScheduler(t);
    await t.mutation(internal.payments.webhooks.handleDisputeCreated, {
      stripeEventId: "evt_dispute",
      stripeChargeId: "ch_disputed",
    });
    await drainScheduler(t);
    expect(gatewayState.refunds).toHaveLength(1);
    expect(
      await t.run((ctx) => ctx.db.get("paymentOrders", order._id)),
    ).toMatchObject({
      status: "disputed",
    });
    await expect(
      owner.mutation(api.organizations.archiveOrganization, {
        organizationId,
        confirmationName: "Test Org",
      }),
    ).rejects.toThrow("must settle");
  },
);

test("a late dispute remains recoverable after a refused deletion and stale continuation", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const { conventionId, ticketTypeId } = await seedPaidConvention(
    t,
    organizationId,
  );
  const order = await buyBadge(t, conventionId, ticketTypeId, 1, "old");
  const owner = t.withIdentity(organizerIdentity);
  await owner.mutation(api.conventions.lifecycle.cancelConvention, {
    conventionId,
  });
  await drainScheduler(t);
  await expect(
    owner.mutation(api.conventions.lifecycle.deleteConvention, {
      conventionId,
    }),
  ).rejects.toThrow("badge history");
  await t.mutation(internal.conventions.lifecycle.continueDeleteConvention, {
    conventionId,
  });
  expect(
    await t.run((ctx) => ctx.db.get("paymentOrders", order._id)),
  ).not.toBeNull();
  await t.mutation(internal.payments.webhooks.handleDisputeCreated, {
    stripeEventId: "evt_after_delete",
    stripeChargeId: "ch_old",
  });
  await drainScheduler(t);
  expect(
    await t.run((ctx) => ctx.db.get("paymentOrders", order._id)),
  ).toMatchObject({
    status: "disputed",
  });
  expect(
    await t.run((ctx) => ctx.db.get("conventions", conventionId)),
  ).not.toBeNull();
  await expect(
    owner.mutation(api.organizations.archiveOrganization, {
      organizationId,
      confirmationName: "Test Org",
    }),
  ).rejects.toThrow("must settle");
});

test.each(["completed", "cancelled"] as const)(
  "a failed late refund on a %s convention needs reconciliation before archive",
  async (lifecycle) => {
    const t = createConvexTest();
    const { organizationId } = await seedOrganizer(t);
    const { conventionId, ticketTypeId } = await seedPaidConvention(
      t,
      organizationId,
    );
    const owner = t.withIdentity(organizerIdentity);
    const archive = () =>
      owner.mutation(api.organizations.archiveOrganization, {
        organizationId,
        confirmationName: "Test Org",
      });
    await insertPlayerUser(t, 1);
    await t
      .withIdentity(playerIdentity(1))
      .action(api.payments.checkout.createBadgeCheckout, {
        conventionId,
        ticketTypeId,
      });
    const order = await latestBadgeOrder(t, conventionId, 1);
    await owner.mutation(
      lifecycle === "completed"
        ? api.conventions.lifecycle.completeConvention
        : api.conventions.lifecycle.cancelConvention,
      { conventionId },
    );
    await drainScheduler(t);
    await archive();
    await completePayment(t, order, "late");
    const refund = await t.run((ctx) =>
      ctx.db
        .query("paymentRefunds")
        .withIndex("by_orderId", (q) => q.eq("orderId", order._id))
        .unique(),
    );
    const event = {
      refundRowId: refund!._id,
      stripeRefundId: "re_late",
      stripeChargeId: "ch_late",
      amountCents: refund!.amountCents,
    };
    await t.mutation(internal.payments.refunds.handleRefundEvent, {
      ...event,
      eventType: "refund.failed",
      stripeEventId: "evt_failed",
      refundStatus: "failed",
    });
    await drainScheduler(t);
    await expect(archive()).rejects.toThrow("must settle");
    await t.mutation(internal.payments.refunds.handleRefundEvent, {
      ...event,
      eventType: "refund.updated",
      stripeEventId: "evt_recovered",
      refundStatus: "succeeded",
    });
    await archive();
  },
);

test.each([
  { transfer: "queued", priceCents: BADGE_FEE_CENTS },
  { transfer: "skipped", priceCents: 50 },
  { transfer: "failed", priceCents: BADGE_FEE_CENTS },
])(
  "retry after a refund settles a $transfer transfer with transfers inactive",
  async ({ transfer, priceCents }) => {
    const t = createConvexTest();
    const { organizationId } = await seedOrganizer(t);
    const { conventionId, ticketTypeId } = await seedPaidConvention(
      t,
      organizationId,
      { priceCents },
    );
    const owner = t.withIdentity(organizerIdentity);
    if (transfer === "skipped") {
      // Two absorbed processing fees cover the entire remaining badge.
      for (const n of [2, 3]) {
        await buyBadge(t, conventionId, ticketTypeId, n, `prior_${n}`);
        await cancelBadgeAsPlayer(
          t.withIdentity(playerIdentity(n)),
          conventionId,
        );
      }
      await drainScheduler(t);
    }
    if (transfer === "failed") {
      // The keeper's transfer succeeds before the other exhausts retries.
      await buyBadge(t, conventionId, ticketTypeId, 2, "keeper");
      gatewayState.refusedCharge = "ch_badge";
    }
    const order = await buyBadge(t, conventionId, ticketTypeId, 1, "badge");
    await cancelBadgeAsPlayer(t.withIdentity(playerIdentity(1)), conventionId);
    const refund = await t.run((ctx) =>
      ctx.db
        .query("paymentRefunds")
        .withIndex("by_orderId", (q) => q.eq("orderId", order._id))
        .unique(),
    );
    const event = {
      refundRowId: refund!._id,
      stripeRefundId: "re_badge",
      stripeChargeId: "ch_badge",
      amountCents: refund!.amountCents,
    };
    await t.mutation(internal.payments.refunds.handleRefundEvent, {
      ...event,
      stripeEventId: "evt_failed",
      eventType: "refund.failed",
      refundStatus: "failed",
    });
    if (transfer !== "failed") gatewayState.capabilityStatus = "inactive";
    await owner.mutation(api.conventions.lifecycle.completeConvention, {
      conventionId,
    });
    await drainScheduler(t);
    const exceptions = () =>
      owner.query(api.payments.queries.listPaymentExceptions, {
        organizationId,
        section: "failedTransfer",
        paginationOpts: { numItems: 2, cursor: null },
      });
    if (transfer === "failed") {
      expect((await exceptions()).page).toMatchObject([
        {
          event: { conventionId },
          details: { orderId: order._id, outcomeUnknown: false },
        },
      ]);
    } else {
      expect((await exceptions()).page).toEqual([]);
    }
    const payout = () =>
      owner.query(api.payments.payouts.getConventionPayout, { conventionId });
    expect(await payout()).toMatchObject({
      status: transfer === "failed" ? "failed" : "blocked",
      totalEntryCents: transfer === "failed" ? priceCents * 2 : priceCents,
    });
    expect(
      await t.run((ctx) =>
        ctx.db
          .query("payoutTransfers")
          .withIndex("by_orderId", (q) => q.eq("orderId", order._id))
          .unique(),
      ),
    ).toMatchObject({ status: transfer });
    const archive = () =>
      owner.mutation(api.organizations.archiveOrganization, {
        organizationId,
        confirmationName: "Test Org",
      });
    await expect(archive()).rejects.toThrow("must settle");
    await t.mutation(internal.payments.refunds.handleRefundEvent, {
      ...event,
      stripeEventId: "evt_recovered",
      eventType: "refund.updated",
      refundStatus: "succeeded",
    });
    await expect(archive()).rejects.toThrow("must settle");
    gatewayState.capabilityStatus = "inactive";
    await owner.action(api.payments.payouts.retryPayout, { conventionId });
    await drainScheduler(t);
    expect((await exceptions()).page).toEqual([]);
    expect(await payout()).toMatchObject({
      status: "completed",
      netCents: transfer === "failed" ? priceCents : 0,
    });
    await archive();
    expect(gatewayState.transfers.map((row) => row.sourceChargeId)).toEqual(
      transfer === "failed" ? ["ch_keeper"] : [],
    );
  },
);

test("an unused paid ticket type does not require payout recovery to archive", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const { conventionId } = await seedPaidConvention(t, organizationId);
  await rawSeed(
    t,
    "Simulate an account disappearing before payout",
    async (ctx) => {
      const account = await ctx.db
        .query("organizationStripeAccounts")
        .withIndex("by_organizationId", (q) =>
          q.eq("organizationId", organizationId),
        )
        .unique();
      await ctx.db.delete("organizationStripeAccounts", account!._id);
    },
  );
  const owner = t.withIdentity(organizerIdentity);
  await owner.mutation(api.conventions.lifecycle.completeConvention, {
    conventionId,
  });
  await drainScheduler(t);
  expect(
    await owner.query(api.payments.payouts.getConventionPayout, {
      conventionId,
    }),
  ).toMatchObject({ status: "blocked" });
  await owner.mutation(api.organizations.archiveOrganization, {
    organizationId,
    confirmationName: "Test Org",
  });
});

test("direct deletion of a live convention preserves a failed stray refund until recovery", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const { conventionId, ticketTypeId } = await seedPaidConvention(
    t,
    organizationId,
  );
  const order = await buyBadge(t, conventionId, ticketTypeId, 1, "original");
  await cancelBadgeAsPlayer(t.withIdentity(playerIdentity(1)), conventionId);
  await drainScheduler(t);
  expect((await latestBadgeOrder(t, conventionId, 1)).status).toBe("refunded");

  await completePayment(
    t,
    { ...order, stripeCheckoutSessionId: "cs_stray" },
    "stray",
  );
  const refund = await t.run((ctx) =>
    ctx.db
      .query("paymentRefunds")
      .withIndex("by_conventionId_and_status", (q) =>
        q.eq("conventionId", conventionId).eq("status", "pending"),
      )
      .unique(),
  );
  const event = {
    refundRowId: refund!._id,
    stripeRefundId: "re_stray",
    stripeChargeId: "ch_stray",
    amountCents: refund!.amountCents,
  };
  await t.mutation(internal.payments.refunds.handleRefundEvent, {
    ...event,
    eventType: "refund.failed",
    refundStatus: "failed",
    stripeEventId: "evt_failed",
  });
  await drainScheduler(t);
  const owner = t.withIdentity(organizerIdentity);
  const queue = () =>
    owner.query(api.payments.queries.listPaymentExceptions, {
      organizationId,
      section: "failedRefund",
      paginationOpts: { numItems: 2, cursor: null },
    });
  expect((await queue()).page).toMatchObject([
    {
      event: { conventionId },
      details: { refundId: refund!._id, canCheck: false },
    },
  ]);
  const remove = () =>
    owner.mutation(api.conventions.lifecycle.deleteConvention, {
      conventionId,
    });
  await expect(remove()).rejects.toThrow("badge history");
  await owner.mutation(api.conventions.lifecycle.cancelConvention, {
    conventionId,
  });
  await drainScheduler(t);
  await expect(
    owner.mutation(api.organizations.archiveOrganization, {
      organizationId,
      confirmationName: "Test Org",
    }),
  ).rejects.toThrow("must settle");
  await t.mutation(internal.payments.refunds.handleRefundEvent, {
    ...event,
    eventType: "refund.updated",
    refundStatus: "succeeded",
    stripeEventId: "evt_recovery",
  });
  expect((await queue()).page).toEqual([]);
  await expect(remove()).rejects.toThrow("badge history");
  await owner.mutation(api.organizations.archiveOrganization, {
    organizationId,
    confirmationName: "Test Org",
  });
});

test("a full refund on another attempt clears the failed primary refund obligation", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const { conventionId, ticketTypeId } = await seedPaidConvention(
    t,
    organizationId,
  );
  const owner = t.withIdentity(organizerIdentity);
  await insertPlayerUser(t, 1);
  const player = t.withIdentity(playerIdentity(1));
  const checkout = () =>
    player.action(api.payments.checkout.createBadgeCheckout, {
      conventionId,
      ticketTypeId,
    });
  await checkout();
  const order = await latestBadgeOrder(t, conventionId, 1);
  await cancelBadgeAsPlayer(player, conventionId);
  await completePayment(t, order, "late");
  const refund = await t.run((ctx) =>
    ctx.db
      .query("paymentRefunds")
      .withIndex("by_orderId", (q) => q.eq("orderId", order._id))
      .unique(),
  );
  await t.mutation(internal.payments.refunds.handleRefundEvent, {
    stripeEventId: "evt_failed",
    eventType: "refund.failed",
    stripeRefundId: "re_failed",
    stripeChargeId: "ch_late",
    refundRowId: refund!._id,
    refundStatus: "failed",
    amountCents: refund!.amountCents,
  });
  await drainScheduler(t);
  await checkout();
  const badge = await player.query(api.conventions.registrations.getMyBadge, {
    conventionId,
  });
  await owner.mutation(api.conventions.registrations.removeBadge, {
    registrationId: badge!._id,
  });
  await drainScheduler(t);
  expect(
    await t.run((ctx) => ctx.db.get("paymentOrders", order._id)),
  ).toMatchObject({
    status: "refunded",
  });
  expect(
    await t.run((ctx) => ctx.db.get("paymentRefunds", refund!._id)),
  ).toMatchObject({
    status: "failed",
  });
  await owner.mutation(api.conventions.lifecycle.completeConvention, {
    conventionId,
  });
  await drainScheduler(t);
  await owner.mutation(api.organizations.archiveOrganization, {
    organizationId,
    confirmationName: "Test Org",
  });
});

test("a late charge after refused deletion cannot turn completed convention fees into a cancellation debt", async () => {
  const { t, organizationId, conventionId, ticketTypeId, secondOrder } =
    await repeatBadgeCancellation();
  const owner = t.withIdentity(organizerIdentity);
  await insertPlayerUser(t, 2);
  const player = t.withIdentity(playerIdentity(2));
  await player.action(api.payments.checkout.createBadgeCheckout, {
    conventionId,
    ticketTypeId,
  });
  const order = await latestBadgeOrder(t, conventionId, 2);
  await t.mutation(internal.payments.webhooks.handleCheckoutExpired, {
    orderId: order._id,
    sessionId: order.stripeCheckoutSessionId!,
    stripeEventId: "evt_expired",
  });
  await rawSeed(
    t,
    "Simulate an account disappearing before the zero-money payout",
    async (ctx) => {
      const account = await ctx.db
        .query("organizationStripeAccounts")
        .withIndex("by_organizationId", (q) =>
          q.eq("organizationId", organizationId),
        )
        .unique();
      await ctx.db.delete("organizationStripeAccounts", account!._id);
    },
  );
  await owner.mutation(api.conventions.lifecycle.completeConvention, {
    conventionId,
  });
  await drainScheduler(t);
  const remove = () =>
    owner.mutation(api.conventions.lifecycle.deleteConvention, {
      conventionId,
    });
  await expect(remove()).rejects.toThrow("badge history");
  await completePayment(t, order, "late");
  await drainScheduler(t);
  expect(
    await t.run((ctx) => ctx.db.get("paymentOrders", order._id)),
  ).toMatchObject({
    status: "refunded",
  });
  expect(
    await t.run((ctx) => ctx.db.get("paymentOrders", secondOrder._id)),
  ).toMatchObject({
    status: "partially_refunded",
  });
  expect(
    await owner.query(api.organizations.getArchiveBlocker, { organizationId }),
  ).toBeNull();
  await expect(remove()).rejects.toThrow("badge history");
  await drainScheduler(t);
  await owner.mutation(api.organizations.archiveOrganization, {
    organizationId,
    confirmationName: "Test Org",
  });
});

test.each([0, 1])(
  "at deadline + %i ms a delayed badge cancellation cannot forfeit the quoted refund",
  async (offset) => {
    const t = createConvexTest();
    const { organizationId } = await seedOrganizer(t);
    const { conventionId, ticketTypeId } = await seedPaidConvention(
      t,
      organizationId,
    );
    await buyBadge(t, conventionId, ticketTypeId, 1, "late");
    const player = t.withIdentity(playerIdentity(1));
    vi.setSystemTime(START - 1000);
    const quote = await orderNow(
      player,
      { conventionId },
      Math.ceil(Date.now() / 60000) * 60000,
    );
    expect(quote?.cancelOutcome).toBe("full_refund");
    vi.setSystemTime(START + offset);
    await expect(
      player.mutation(api.conventions.registrations.cancelMyBadge, {
        conventionId,
      }),
    ).rejects.toThrow("review");
    const expectedCancellation = {
      orderId: quote!.orderId,
      outcome: "full_refund" as const,
    };
    const cancel = () =>
      player.mutation(api.conventions.registrations.cancelMyBadge, {
        conventionId,
        expectedCancellation,
      });
    if (offset === 0) {
      await cancel();
      await expect(cancel()).rejects.toThrow();
      await drainScheduler(t);
      expect(gatewayState.refunds).toHaveLength(1);
      return;
    }
    await expect(cancel()).rejects.toMatchObject({
      data: { kind: "CancellationChanged", outcome: "no_refund" },
    });
    expect(
      (
        await player.query(api.conventions.registrations.getMyBadge, {
          conventionId,
        })
      )?.entryStatus,
    ).toBe("confirmed");
    await player.mutation(api.conventions.registrations.cancelMyBadge, {
      conventionId,
      expectedCancellation: { ...expectedCancellation, outcome: "no_refund" },
    });
    expect(
      (
        await player.query(api.conventions.registrations.getMyBadge, {
          conventionId,
        })
      )?.entryStatus,
    ).toBe("cancelled");
    await drainScheduler(t);
    expect(gatewayState.refunds).toHaveLength(0);
  },
);

test.each(["paid", "free"])(
  "a replacement %s pass never refunds a previous purchase after the deadline moves",
  async (replacement) => {
    const t = createConvexTest();
    const { organizationId } = await seedOrganizer(t);
    const { conventionId, ticketTypeId } = await seedPaidConvention(
      t,
      organizationId,
    );
    const owner = t.withIdentity(organizerIdentity);
    const player = t.withIdentity(playerIdentity(1));
    const update = (refundDeadline: number | null) =>
      owner.mutation(api.conventions.lifecycle.updateConventionSetup, {
        conventionId,
        refundDeadline,
      });
    await update(Date.now() - 1000);
    const first = await buyBadge(t, conventionId, ticketTypeId, 1, "old");
    await cancelBadgeAsPlayer(player, conventionId);
    if (replacement === "paid") {
      await player.action(api.payments.checkout.createBadgeCheckout, {
        conventionId,
        ticketTypeId,
      });
      await completePayment(
        t,
        await latestBadgeOrder(t, conventionId, 1),
        "new",
      );
    } else {
      const freeId = await owner.mutation(
        api.conventions.ticketTypes.createTicketType,
        { conventionId, name: "Free pass", priceCents: 0 },
      );
      await player.mutation(
        api.conventions.registrations.registerSelfForConvention,
        { conventionId, ticketTypeId: freeId },
      );
    }
    await update(null);
    const quote = await orderNow(player, { conventionId });
    if (replacement === "free") expect(quote).toBeNull();
    await cancelBadgeAsPlayer(player, conventionId);
    await drainScheduler(t);
    expect(
      (await t.run((ctx) => ctx.db.get("paymentOrders", first._id)))?.status,
    ).toBe("paid");
    expect(gatewayState.refunds).toHaveLength(replacement === "paid" ? 1 : 0);
  },
);

test("failed cancellation refunds stay visible for paid badges and repeat-drop remainders until the charge is fully refunded", async () => {
  const { t, organizationId, conventionId, ticketTypeId, secondOrder } =
    await repeatBadgeCancellation();
  await buyBadge(t, conventionId, ticketTypeId, 2, "paid");
  const paid = await latestBadgeOrder(t, conventionId, 2);
  const owner = t.withIdentity(organizerIdentity);
  const queue = async () =>
    (
      await owner.query(api.payments.queries.listPaymentExceptions, {
        organizationId,
        section: "failedRefund",
        paginationOpts: { numItems: 8, cursor: null },
      })
    ).page;
  await owner.mutation(api.conventions.lifecycle.cancelConvention, {
    conventionId,
  });
  // Deliver each failure before the scheduled executor runs.
  const events = [];
  for (const [stage, order] of [
    ["paid", paid],
    ["remainder", secondOrder],
  ] as const) {
    await t.mutation(internal.payments.refunds.cancelEventPaymentsSweep, {
      conventionId,
      stage,
    });
    const refund = await t.run((ctx) =>
      ctx.db
        .query("paymentRefunds")
        .withIndex("by_conventionId_and_status", (q) =>
          q.eq("conventionId", conventionId).eq("status", "pending"),
        )
        .unique(),
    );
    expect(refund?.orderId).toBe(order._id);
    expect(refund?.amountCents).toBe(
      order.amountBreakdown.totalCents -
        (stage === "remainder" ? BADGE_FEE_CENTS : 0),
    );
    const event = {
      refundRowId: refund!._id,
      stripeChargeId: order.stripeChargeId!,
      stripeRefundId: "re_cancel_" + stage,
      amountCents: refund!.amountCents,
    };
    events.push(event);
    await t.mutation(internal.payments.refunds.handleRefundEvent, {
      ...event,
      stripeEventId: "evt_failed_" + stage,
      eventType: "refund.failed",
      refundStatus: "failed",
    });
  }
  await drainScheduler(t);
  expect(await queue()).toMatchObject(
    events.map((event) => ({
      details: {
        refundId: event.refundRowId,
        amountCents: event.amountCents,
        canCheck: false,
      },
    })),
  );
  for (const event of events) {
    await t.mutation(internal.payments.refunds.handleRefundEvent, {
      ...event,
      stripeEventId: "evt_success_" + event.stripeRefundId,
      eventType: "refund.updated",
      refundStatus: "succeeded",
    });
  }
  expect(await queue()).toEqual([]);
  expect(gatewayState.refunds).toHaveLength(2);
});
