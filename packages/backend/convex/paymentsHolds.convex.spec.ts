/// <reference types="vite/client" />
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { createEntryOrder, patchOrder } from "./model/payments";
import {
  cancelRegistrationAsPlayer,
  organizerDrop,
  organizerIdentity,
  playerIdentity,
  rawSeed,
  seedOrganizer,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

// Card holds for on-demand events (payments/holds.ts), driven through the
// signed webhook route. The mocked gateway keeps each PaymentIntent's state,
// so a test asserts what Stripe would be left holding as well as our rows.

type Hold = "held" | "captured" | "released";
const stripe = vi.hoisted(() => ({
  sessions: [] as Array<{ orderId: string; holdDay?: number }>,
  intents: {} as Record<string, "held" | "captured" | "released">,
  refunds: [] as string[],
  expired: [] as string[],
  // Run once, during the next call that reads a hold or opens a checkout.
  duringRead: undefined as (() => Promise<unknown>) | undefined,
  duringCheckout: undefined as (() => Promise<unknown>) | undefined,
  // Calls to fail before Stripe answers again.
  outage: 0,
}));

vi.mock("./stripe/config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./stripe/config")>()),
  requireStripeSecretKey: () => "rk_test_fake",
  requireStripeWebhookSecret: () => "whsec_test",
  requireWebAppOrigin: () => "https://app.test",
  isStripeConfigured: () => true,
}));

vi.mock("./stripe/client", () => {
  const settle = (to: Hold) => (args: { paymentIntentId: string }) => {
    const id = args.paymentIntentId;
    if (stripe.outage > 0) {
      stripe.outage -= 1;
      throw new Error("Stripe is unreachable");
    }
    if (stripe.intents[id] === "held") stripe.intents[id] = to;
    return Promise.resolve({
      state: stripe.intents[id],
      chargeId: `ch_${id}`,
    });
  };
  return {
    getStripeGateway: () => ({
      createCheckoutSession: async (args: {
        orderId: string;
        holdDay?: number;
      }) => {
        const during = stripe.duringCheckout;
        stripe.duringCheckout = undefined;
        await during?.();
        stripe.sessions.push(args);
        const sessionId = `cs_${stripe.sessions.length}`;
        return { sessionId, url: `https://pay/${sessionId}` };
      },
      expireCheckoutSession: ({ sessionId }: { sessionId: string }) => {
        stripe.expired.push(sessionId);
        return Promise.resolve();
      },
      retrieveHold: async ({
        paymentIntentId,
      }: {
        paymentIntentId: string;
      }) => {
        const state = stripe.intents[paymentIntentId];
        const during = stripe.duringRead;
        stripe.duringRead = undefined;
        await during?.();
        return { state, chargeId: `ch_${paymentIntentId}` };
      },
      retrievePaymentIntentCharge: ({
        paymentIntentId,
      }: {
        paymentIntentId: string;
      }) => Promise.resolve({ chargeId: `ch_${paymentIntentId}` }),
      captureHold: async (args: { paymentIntentId: string }) =>
        await settle("captured")(args),
      releaseHold: async (args: { paymentIntentId: string }) =>
        await settle("released")(args),
      createRefund: ({ chargeId }: { chargeId: string }) => {
        stripe.refunds.push(chargeId);
        return Promise.resolve({
          stripeRefundId: `re_${chargeId}`,
          status: "succeeded",
        });
      },
      constructWebhookEvent: ({ payload }: { payload: string }) =>
        Promise.resolve(JSON.parse(payload)),
    }),
  };
});

const dayEnd = Date.parse("2027-03-08T00:00Z");
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.parse("2027-03-07T15:30Z"));
  stripe.sessions = [];
  stripe.intents = {};
  stripe.refunds = [];
  stripe.expired = [];
  stripe.duringRead = undefined;
  stripe.duringCheckout = undefined;
  stripe.outage = 0;
});
afterEach(() => {
  vi.useRealTimers();
});

const { lifecycle, registrations, rounds } = api.tournaments;

async function setup(options: { onDemand?: boolean; draft?: boolean } = {}) {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const owner = t.withIdentity(organizerIdentity);
  await rawSeed(t, "a fee needs a connected account", async (ctx) => {
    const member = (await ctx.db.query("organizationMemberships").first())!;
    await ctx.db.insert("organizationStripeAccounts", {
      organizationId,
      stripeAccountId: "acct_test",
      country: "us",
      transfersCapabilityStatus: "active",
      payoutsReady: true,
      lastSyncedAt: Date.now(),
      createdBy: member.userId,
      updatedAt: Date.now(),
    });
  });
  const tournamentId = await owner.mutation(
    lifecycle.createTournamentWithPhases,
    {
      organizationId,
      name: "Draft",
      startDate: Date.now(),
      onDemand: options.onDemand ?? true,
      playerCapacity: 2,
      format: options.draft ? "draft" : "standard",
      phases: [{ phaseOrder: 1, phaseRoundMode: "dynamic" }],
    },
  );
  const event = { tournamentId };
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    entryFeeCents: 2000,
  });
  await owner.mutation(lifecycle.publishTournament, event);

  // Runs the work due now, then again after each requested wait.
  const settle = async (waitMs = 0) => {
    vi.advanceTimersByTime(waitMs);
    for (let i = 0; i < 30; i++) {
      await t.finishInProgressScheduledFunctions();
      vi.advanceTimersByTime(1);
    }
    await t.finishInProgressScheduledFunctions();
  };
  let events = 0;
  const deliver = async (type: string, object: Record<string, unknown>) => {
    const response = await t.fetch("/stripe/events", {
      method: "POST",
      headers: { "stripe-signature": "valid" },
      body: JSON.stringify({ id: `evt_${++events}`, type, data: { object } }),
    });
    expect(response.status).toBe(200);
  };
  const checkout = async (n: number) => {
    await t
      .withIdentity(playerIdentity(n))
      .action(api.payments.checkout.createEntryCheckout, event);
    const session = stripe.sessions.length;
    const { orderId, holdDay } = stripe.sessions[session - 1];
    const hold = holdDay !== undefined;
    const paymentIntent = `pi_${session}`;
    const complete = async (state: Hold = "held") => {
      if (hold) stripe.intents[paymentIntent] = state;
      await deliver("checkout.session.completed", {
        id: `cs_${session}`,
        payment_status: hold ? "unpaid" : "paid",
        payment_intent: paymentIntent,
        metadata: { orderId, ...(hold && { holdDay: String(holdDay) }) },
      });
    };
    return { orderId: orderId as Id<"paymentOrders">, paymentIntent, complete };
  };
  const pay = async (n: number) => {
    const session = await checkout(n);
    await session.complete();
    return session;
  };
  const order = async (orderId: Id<"paymentOrders">) => {
    const row = (await t.run((ctx) => ctx.db.get("paymentOrders", orderId)))!;
    const entry = (await t.run((ctx) =>
      ctx.db.get(
        "tournamentRegistrations",
        row.registrationId as Id<"tournamentRegistrations">,
      ),
    ))!;
    return { ...row, entryStatus: entry.entryStatus };
  };
  const read = async () =>
    (await t.run((ctx) => ctx.db.get("tournaments", tournamentId)))!;
  const auditTypes = async () =>
    (await t.run((ctx) => ctx.db.query("tournamentAuditEvents").take(50))).map(
      (row) => row.event.type,
    );
  return {
    t,
    owner,
    event,
    settle,
    deliver,
    checkout,
    pay,
    order,
    read,
    auditTypes,
  };
}

test("signing up holds the card, and the event starting charges it", async () => {
  const { pay, order, read, settle, auditTypes } = await setup();
  const first = await pay(1);
  await settle();
  const waiting = await order(first.orderId);
  expect(waiting).toMatchObject({
    status: "authorized",
    hold: "held",
    entryStatus: "confirmed",
  });
  expect(waiting.paidAt).toBeUndefined();
  expect(waiting.stripeChargeId).toBeUndefined();
  expect(stripe.intents).toEqual({ pi_1: "held" });

  const second = await pay(2);
  await settle();
  expect((await read()).lifecycle).toBe("in_progress");
  expect(stripe.intents).toEqual({ pi_1: "captured", pi_2: "captured" });
  for (const { orderId, paymentIntent } of [first, second])
    expect(await order(orderId)).toMatchObject({
      status: "paid",
      hold: "settled",
      stripeChargeId: `ch_${paymentIntent}`,
      paidAt: expect.any(Number),
    });
  const types = await auditTypes();
  expect(types.filter((type) => type === "payment_authorized")).toHaveLength(2);
  expect(types.filter((type) => type === "payment_completed")).toHaveLength(2);
});

test("seating an on-demand draft charges its cards, and one that fails keeps the seat", async () => {
  const { pay, order, read, settle } = await setup({ draft: true });
  const first = await pay(1);
  stripe.intents[first.paymentIntent] = "released";
  const second = await pay(2);
  await settle();
  expect(await read()).toMatchObject({
    lifecycle: "registration",
    draftStarted: true,
    confirmedRegistrationCount: 2,
  });
  expect(await order(second.orderId)).toMatchObject({
    status: "paid",
    entryStatus: "confirmed",
  });
  expect(await order(first.orderId)).toMatchObject({
    status: "failed",
    entryStatus: "confirmed",
  });
});

test("an event with a start time still charges at signup", async () => {
  const { checkout, order } = await setup({ onDemand: false });
  const { orderId } = await checkout(1);
  expect(stripe.sessions[0].holdDay).toBeUndefined();
  expect((await order(orderId)).hold).toBeUndefined();
});

test("a player who leaves before the start is never charged, however often", async () => {
  const { t, event, pay, order, read, settle } = await setup();
  const player = t.withIdentity(playerIdentity(1));
  for (const attempt of [1, 2]) {
    const { orderId, paymentIntent } = await pay(1);
    const quote = await player.query(api.payments.queries.getMyEntryOrder, {
      ...event,
      now: Date.now(),
    });
    expect(quote).toMatchObject({
      status: "authorized",
      cancelOutcome: "hold_released",
    });
    await cancelRegistrationAsPlayer(player, event.tournamentId);
    await settle();
    expect(await order(orderId)).toMatchObject({
      status: "canceled",
      hold: "settled",
      entryStatus: "cancelled",
    });
    expect(stripe.intents[paymentIntent]).toBe("released");
    expect(stripe.sessions).toHaveLength(attempt);
  }
  expect(stripe.refunds).toEqual([]);
  expect((await read()).confirmedRegistrationCount).toBe(0);
  expect(
    await player.query(api.payments.queries.getMyRefundFlag, event),
  ).toEqual({ repeatDropFeesKept: false });
});

test("an organizer's removal releases the hold the review described", async () => {
  const { owner, event, pay, order, settle } = await setup();
  const { orderId, paymentIntent } = await pay(1);
  const { registrationId } = await order(orderId);
  const id = registrationId as Id<"tournamentRegistrations">;
  const roster = await owner.query(registrations.listRegistrationPage, {
    ...event,
    paginationOpts: { cursor: null, numItems: 10 },
  });
  expect(
    await owner.query(registrations.getDropCancellationReview, {
      registrationId: id,
      expectedDropToken: roster.page[0].dropToken!,
    }),
  ).toMatchObject({ cardHeld: true });
  await organizerDrop(owner, id);
  await settle();
  expect(await order(orderId)).toMatchObject({
    status: "canceled",
    entryStatus: "cancelled",
  });
  expect(stripe.intents[paymentIntent]).toBe("released");
  expect(stripe.refunds).toEqual([]);
});

test("a day that ends unfilled releases every card, and settles the event", async () => {
  const { t, pay, order, read, settle } = await setup();
  const { orderId, paymentIntent } = await pay(1);
  stripe.outage = 1;
  await settle(dayEnd - Date.now() + 1);
  expect((await read()).lifecycle).toBe("cancelled");
  // Stripe did not answer, so the card still counts as held.
  expect(await order(orderId)).toMatchObject({
    status: "canceled",
    hold: "held",
  });
  const holds = () =>
    t.run((ctx) => ctx.db.query("organizationPaymentHolds").take(5));
  expect(await holds()).toHaveLength(1);
  await settle(60_000);
  expect(stripe.intents[paymentIntent]).toBe("released");
  expect((await order(orderId)).hold).toBe("settled");
  expect(await holds()).toEqual([]);
});

test("a hold that cannot take a seat is released", async () => {
  const { checkout, order, read, settle } = await setup();
  const sessions = [await checkout(1), await checkout(2), await checkout(3)];
  for (const session of sessions) await session.complete();
  await settle();
  expect((await read()).lifecycle).toBe("in_progress");
  expect(await order(sessions[2].orderId)).toMatchObject({
    status: "canceled",
    hold: "settled",
    entryStatus: "cancelled",
  });
  expect(stripe.intents).toEqual({
    pi_1: "captured",
    pi_2: "captured",
    pi_3: "released",
  });
  expect(stripe.refunds).toEqual([]);
});

test("a checkout finishing after its order closed or was replaced frees the card", async () => {
  const { t, event, checkout, order, settle } = await setup();
  const player = t.withIdentity(playerIdentity(1));
  const withdrawn = await checkout(1);
  await cancelRegistrationAsPlayer(player, event.tournamentId);
  await withdrawn.complete();
  await settle();
  expect(await order(withdrawn.orderId)).toMatchObject({
    status: "canceled",
    hold: "settled",
    entryStatus: "cancelled",
  });
  expect(stripe.intents[withdrawn.paymentIntent]).toBe("released");

  const replaced = await checkout(1);
  const current = await checkout(1);
  expect(current.orderId).toBe(replaced.orderId);
  await current.complete();
  await replaced.complete();
  await settle();
  expect(stripe.intents[replaced.paymentIntent]).toBe("released");
  expect(stripe.intents[current.paymentIntent]).toBe("held");
  expect(await order(current.orderId)).toMatchObject({
    status: "authorized",
    entryStatus: "confirmed",
  });
});

test("a capture is retried until Stripe answers, and a payout waits for it", async () => {
  const { t, event, pay, order, settle } = await setup();
  const { orderId } = await pay(1);
  await pay(2);
  stripe.outage = 2;
  await settle();
  expect(await order(orderId)).toMatchObject({
    status: "authorized",
    hold: "held",
  });
  const payouts = () => t.run((ctx) => ctx.db.query("eventPayouts").take(5));
  await rawSeed(t, "finish the event before the retry", async (ctx) => {
    await ctx.db.patch("tournaments", event.tournamentId, {
      lifecycle: "completed",
    });
  });
  await t.mutation(internal.payments.payouts.startPayoutSweep, event);
  expect(await payouts()).toEqual([]);
  await settle(60_000);
  expect((await order(orderId)).status).toBe("paid");
  await settle(5 * 60_000);
  expect(await payouts()).toMatchObject([{ totalEntryCents: 4000 }]);
});

test("a hold that lapses before play gives up its seat", async () => {
  const { t, owner, event, deliver, pay, order, read, settle } = await setup();
  const { orderId, paymentIntent } = await pay(1);
  await owner.mutation(registrations.setCheckInEnabled, {
    ...event,
    enabled: true,
  });
  await owner.mutation(registrations.setAttendance, {
    ...event,
    registrationId: (await order(orderId))
      .registrationId as Id<"tournamentRegistrations">,
    expectedRevision: 0,
    decision: { kind: "checked_in" },
  });
  stripe.intents[paymentIntent] = "released";
  await deliver("payment_intent.canceled", {
    id: paymentIntent,
    capture_method: "manual",
  });
  await settle();
  expect(await order(orderId)).toMatchObject({
    status: "expired",
    hold: "settled",
    entryStatus: "cancelled",
  });
  expect((await read()).confirmedRegistrationCount).toBe(0);
  const journal = await t.run((ctx) =>
    ctx.db.query("tournamentAuditEvents").take(50),
  );
  expect(
    journal.find((row) => row.event.type === "registration_cancelled"),
  ).toMatchObject({
    actorRole: "system",
    event: { voidedAttendance: "checked_in" },
  });
});

test("a card that can't be charged at the start keeps its seat and reads failed", async () => {
  const { t, pay, order, read, settle, auditTypes } = await setup();
  const { orderId, paymentIntent } = await pay(1);
  stripe.intents[paymentIntent] = "released";
  const second = await pay(2);
  await settle();
  expect((await read()).lifecycle).toBe("in_progress");
  expect(await order(orderId)).toMatchObject({
    status: "failed",
    entryStatus: "confirmed",
  });
  const { registrationId } = await order(orderId);
  // The roster says so too.
  expect(
    await t.run((ctx) =>
      ctx.db.get(
        "tournamentRegistrations",
        registrationId as Id<"tournamentRegistrations">,
      ),
    ),
  ).toMatchObject({ paymentStatus: "failed" });
  expect((await order(second.orderId)).status).toBe("paid");
  expect(await auditTypes()).toContain("payment_failed");
});

test("cancelling just after the start refunds a charge already on its way", async () => {
  const { t, owner, event, pay, order, settle } = await setup();
  const { orderId, paymentIntent } = await pay(1);
  await pay(2);
  stripe.outage = 2;
  await settle();
  await owner.mutation(lifecycle.cancelTournament, event);
  // The first capture reached Stripe although its answer was lost.
  stripe.intents[paymentIntent] = "captured";
  await settle();
  await settle(60_000);
  expect(await order(orderId)).toMatchObject({
    status: "refunded",
    hold: "settled",
  });
  expect(stripe.refunds).toEqual([`ch_${paymentIntent}`]);
  expect(stripe.intents.pi_2).toBe("released");
  expect(
    await t.run((ctx) => ctx.db.query("organizationPaymentHolds").take(5)),
  ).toEqual([]);
});

test("undoing the start keeps the charge, and leaving then refunds it", async () => {
  const { t, owner, event, pay, order, settle } = await setup();
  const { orderId } = await pay(1);
  await pay(2);
  stripe.outage = 2;
  await settle();
  // Rewound before the retry: the event ran, so the charge still goes through.
  await owner.mutation(rounds.rewindLatestRound, event);
  await settle(60_000);
  expect((await order(orderId)).status).toBe("paid");
  await cancelRegistrationAsPlayer(
    t.withIdentity(playerIdentity(1)),
    event.tournamentId,
  );
  await settle();
  expect((await order(orderId)).status).toBe("refunded");
});

test("undoing a seated draft keeps the charge, and leaving then refunds it", async () => {
  const { t, owner, event, pay, order, read, settle } = await setup({
    draft: true,
  });
  const { orderId } = await pay(1);
  await pay(2);
  stripe.outage = 2;
  await settle();
  // Undone before the retry: the draft was seated, so the charge goes through.
  const board = await owner.query(rounds.getPairingsBoard, event);
  await owner.mutation(api.tournaments.draft.undoDraft, {
    phaseId: board.phases[0].phase._id,
    expectedRevision: board.tournament.progressionRevision ?? 0,
  });
  expect((await order(orderId)).status).toBe("authorized");
  await settle(60_000);
  expect((await order(orderId)).status).toBe("paid");
  await cancelRegistrationAsPlayer(
    t.withIdentity(playerIdentity(1)),
    event.tournamentId,
  );
  await settle();
  expect((await order(orderId)).status).toBe("refunded");
  expect((await read()).confirmedRegistrationCount).toBe(1);
});

test("a card that fails after the draft is undone keeps its seat too", async () => {
  const { owner, event, pay, order, read, settle } = await setup({
    draft: true,
  });
  const { orderId, paymentIntent } = await pay(1);
  await pay(2);
  stripe.outage = 2;
  await settle();
  const board = await owner.query(rounds.getPairingsBoard, event);
  await owner.mutation(api.tournaments.draft.undoDraft, {
    phaseId: board.phases[0].phase._id,
    expectedRevision: board.tournament.progressionRevision ?? 0,
  });
  stripe.intents[paymentIntent] = "released";
  await settle(60_000);
  expect(await order(orderId)).toMatchObject({
    status: "failed",
    entryStatus: "confirmed",
  });
  expect((await read()).confirmedRegistrationCount).toBe(2);
});

test("a checkout keeps to the terms its player saw", async () => {
  const { t, owner, event } = await setup();
  const start = (expectedHoldDay: number | null) =>
    t
      .withIdentity(playerIdentity(1))
      .action(api.payments.checkout.createEntryCheckout, {
        ...event,
        expectedHoldDay,
      });
  await expect(start(null)).rejects.toThrow("This event's start changed");
  await start(dayEnd - 1);
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    onDemand: false,
    startDate: dayEnd + 60 * 60 * 1000,
  });
  await expect(start(dayEnd - 1)).rejects.toThrow("This event's start changed");
  expect(stripe.sessions).toHaveLength(1);
  await start(null);
  expect(stripe.sessions).toHaveLength(2);
});

test("a kept-fees warning waits until the event charges at signup again", async () => {
  const { t, owner, event, pay, settle } = await setup();
  await pay(1);
  await pay(2);
  await settle();
  await owner.mutation(rounds.rewindLatestRound, event);
  const player = t.withIdentity(playerIdentity(1));
  await cancelRegistrationAsPlayer(player, event.tournamentId);
  await settle();
  const warned = async () =>
    (await player.query(api.payments.queries.getMyRefundFlag, event))
      .repeatDropFeesKept;
  expect(await warned()).toBe(true);
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    onDemand: true,
    startDate: Date.now(),
  });
  expect(await warned()).toBe(false);
});

test("held cards pin the event to its day", async () => {
  const { t, owner, event, pay, settle } = await setup();
  await pay(1);
  for (const change of [
    { startDate: dayEnd + 1 },
    { onDemand: false, startDate: dayEnd + 1 },
    { timeZone: "America/New_York" },
  ])
    await expect(
      owner.mutation(lifecycle.updateTournamentSetup, { ...event, ...change }),
    ).rejects.toThrow("cards are on hold");
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    name: "Evening draft",
  });
  await cancelRegistrationAsPlayer(
    t.withIdentity(playerIdentity(1)),
    event.tournamentId,
  );
  await settle();
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    startDate: dayEnd + 1,
  });
  await expect(
    t
      .withIdentity(playerIdentity(1))
      .action(api.payments.checkout.createEntryCheckout, event),
  ).rejects.toThrow("Registration opens on Monday, March 8.");
});

test("switching to on demand holds the card of a player who had yet to pay", async () => {
  const { owner, event, checkout, order, settle } = await setup({
    onDemand: false,
  });
  const before = await checkout(1);
  expect(stripe.sessions[0].holdDay).toBeUndefined();
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    onDemand: true,
    startDate: Date.now(),
  });
  await settle();
  // The checkout still open would have charged at once.
  expect(stripe.expired).toEqual(["cs_1"]);
  const { orderId, complete } = await checkout(1);
  expect(orderId).toBe(before.orderId);
  expect(stripe.sessions[1].holdDay).toBe(dayEnd - 1);
  await complete();
  expect(await order(orderId)).toMatchObject({
    status: "authorized",
    hold: "held",
  });
});

test("a charge finishing after the switch to on demand is refunded", async () => {
  const { owner, event, checkout, order, read, settle } = await setup({
    onDemand: false,
  });
  const { orderId, paymentIntent, complete } = await checkout(1);
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    onDemand: true,
    startDate: Date.now(),
  });
  // Paid before the switch could close the checkout.
  await complete();
  expect((await read()).confirmedRegistrationCount).toBe(0);
  await settle();
  expect(await order(orderId)).toMatchObject({
    status: "refunded",
    entryStatus: "cancelled",
  });
  expect(stripe.refunds).toEqual([`ch_${paymentIntent}`]);
});

test("a player who paid before the switch to on demand still leaves for free", async () => {
  const { t, owner, event, pay, settle } = await setup({ onDemand: false });
  const player = t.withIdentity(playerIdentity(1));
  await pay(1);
  await cancelRegistrationAsPlayer(player, event.tournamentId);
  await settle();
  await pay(1);
  const outcome = async () =>
    (
      await player.query(api.payments.queries.getMyEntryOrder, {
        ...event,
        now: Date.now(),
      })
    )?.cancelOutcome;
  expect(await outcome()).toBe("entry_only_refund");
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    onDemand: true,
    startDate: Date.now(),
  });
  expect(await outcome()).toBe("full_refund");
  await cancelRegistrationAsPlayer(player, event.tournamentId);
  await settle();
  const refunds = await t.run((ctx) => ctx.db.query("paymentRefunds").take(5));
  expect(refunds.map((refund) => refund.kind)).toEqual(["full", "full"]);
});

test("a hold finishing after the event took a set start is released", async () => {
  const { owner, event, checkout, order, settle } = await setup();
  const { orderId, paymentIntent, complete } = await checkout(1);
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    onDemand: false,
    startDate: dayEnd + 1,
  });
  await complete();
  await settle();
  expect(await order(orderId)).toMatchObject({
    status: "failed",
    hold: "settled",
    entryStatus: "cancelled",
  });
  expect(stripe.intents[paymentIntent]).toBe("released");
  expect(stripe.refunds).toEqual([]);
});

test("a dispute that beats the capture's answer still marks the order", async () => {
  const { deliver, pay, order, settle } = await setup();
  const { orderId, paymentIntent } = await pay(1);
  await pay(2);
  stripe.outage = 2;
  await settle();
  // Captured, but the answer was lost, so no order has this charge yet.
  stripe.intents[paymentIntent] = "captured";
  await deliver("charge.dispute.created", {
    charge: `ch_${paymentIntent}`,
    payment_intent: paymentIntent,
  });
  await settle(60_000);
  expect(await order(orderId)).toMatchObject({
    status: "disputed",
    hold: "settled",
    stripeChargeId: `ch_${paymentIntent}`,
  });
});

test("a hold cancelled before its checkout is recorded takes no seat", async () => {
  const { checkout, deliver, order, pay, read, settle } = await setup();
  const gone = await checkout(1);
  await gone.complete("released");
  expect(await order(gone.orderId)).toMatchObject({
    status: "failed",
    entryStatus: "cancelled",
  });
  // The player can simply try again.
  const again = await checkout(1);
  expect(again.orderId).not.toBe(gone.orderId);
  // Stripe reports this one cancelled after it was read and before it is
  // recorded. It would fill the event.
  await pay(2);
  stripe.duringRead = async () => {
    stripe.intents[again.paymentIntent] = "released";
    await deliver("payment_intent.canceled", {
      id: again.paymentIntent,
      capture_method: "manual",
    });
  };
  await again.complete();
  await settle();
  expect(await order(again.orderId)).toMatchObject({
    status: "failed",
    entryStatus: "cancelled",
  });
  expect(await read()).toMatchObject({
    lifecycle: "registration",
    confirmedRegistrationCount: 1,
  });
});

test("a hold that lapses as the event is cancelled reads canceled", async () => {
  const { owner, event, deliver, pay, order } = await setup();
  const { orderId, paymentIntent } = await pay(1);
  await owner.mutation(lifecycle.cancelTournament, event);
  await deliver("payment_intent.canceled", {
    id: paymentIntent,
    capture_method: "manual",
  });
  expect(await order(orderId)).toMatchObject({
    status: "canceled",
    hold: "settled",
  });
});

test("a checkout belongs to the day it was opened for", async () => {
  const { owner, event, checkout, order, settle } = await setup();
  const open = await checkout(1);
  // Player two's session is still being created when the event moves.
  stripe.duringCheckout = () =>
    owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      startDate: dayEnd + 1,
    });
  await expect(checkout(2)).rejects.toThrow("try again");
  await settle();
  expect(stripe.expired.sort()).toEqual(["cs_1", "cs_2"]);
  // Even if the first finishes on the new day, it takes no seat.
  vi.setSystemTime(dayEnd + 60_000);
  await open.complete();
  await settle();
  expect(await order(open.orderId)).toMatchObject({
    status: "failed",
    hold: "settled",
    entryStatus: "cancelled",
  });
  expect(stripe.intents[open.paymentIntent]).toBe("released");
});

test("every open checkout closes when the event changes, and newer ones stay", async () => {
  const { t, owner, event, checkout, settle } = await setup({
    onDemand: false,
  });
  const { orderId } = await checkout(1);
  await rawSeed(t, "more open checkouts than one batch", async (ctx) => {
    const first = (await ctx.db.get("paymentOrders", orderId))!;
    const seed = async (patch: Parameters<typeof patchOrder>[2]) =>
      patchOrder(
        ctx,
        await createEntryOrder(ctx, {
          owner: {
            kind: "tournament",
            event: (await ctx.db.get("tournaments", event.tournamentId))!,
          },
          registration: (await ctx.db.get(
            "tournamentRegistrations",
            first.registrationId as Id<"tournamentRegistrations">,
          ))!,
          purpose: "registration",
        }),
        { status: "awaiting_payment", ...patch },
      );
    for (let n = 2; n <= 150; n++)
      await seed({ stripeCheckoutSessionId: `cs_old_${n}` });
    await seed({ stripeCheckoutSessionId: "cs_new", holdDay: dayEnd - 1 });
  });
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    onDemand: true,
    startDate: Date.now(),
  });
  await settle();
  expect(new Set(stripe.expired).size).toBe(150);
  expect(stripe.expired).not.toContain("cs_new");
});

test("a replaced hold takes no seat once the event has a set start", async () => {
  const { owner, event, checkout, order, settle } = await setup();
  const { orderId, paymentIntent, complete } = await checkout(1);
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    onDemand: false,
    startDate: dayEnd + 1,
  });
  // The player retries on the new terms while the first session completes.
  stripe.duringCheckout = complete;
  await expect(checkout(1)).rejects.toThrow("try again");
  await settle();
  expect(await order(orderId)).toMatchObject({
    status: "failed",
    hold: "settled",
    entryStatus: "cancelled",
  });
  expect(stripe.intents[paymentIntent]).toBe("released");
});

test("a retry on the event's new day can't be paid with the old day's hold", async () => {
  const { owner, event, checkout, order, pay, read, settle } = await setup();
  const old = await checkout(1);
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    startDate: dayEnd + 1,
  });
  vi.setSystemTime(dayEnd + 60_000);
  // The order now names the new day, but this hold was for the old one.
  stripe.duringCheckout = old.complete;
  await expect(checkout(1)).rejects.toThrow("try again");
  await settle();
  expect(await order(old.orderId)).toMatchObject({
    status: "failed",
    entryStatus: "cancelled",
  });
  expect(stripe.intents[old.paymentIntent]).toBe("released");
  expect((await read()).confirmedRegistrationCount).toBe(0);
  const { orderId } = await pay(1);
  expect(await order(orderId)).toMatchObject({
    status: "authorized",
    entryStatus: "confirmed",
  });
});

test("a moved event closes the session a failed retry left behind", async () => {
  const { owner, event, checkout, order, settle } = await setup();
  const { orderId } = await checkout(1);
  stripe.duringCheckout = () => Promise.reject(new Error("Stripe is down"));
  await expect(checkout(1)).rejects.toThrow();
  expect(await order(orderId)).toMatchObject({
    status: "requires_payment",
    supersededSessionId: "cs_1",
  });
  stripe.expired = [];
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    startDate: dayEnd + 1,
  });
  await settle();
  expect(stripe.expired).toEqual(["cs_1"]);
});

test("an approved player keeps their approval when a moved event drops their hold", async () => {
  const { t, owner, event, checkout, order, settle } = await setup();
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    registrationRequiresApproval: true,
  });
  const registrationId = await t
    .withIdentity(playerIdentity(1))
    .mutation(registrations.registerSelf, event);
  await owner.mutation(registrations.approveRegistration, { registrationId });
  const { orderId, paymentIntent, complete } = await checkout(1);
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    startDate: dayEnd + 1,
  });
  await complete();
  await settle();
  const after = await order(orderId);
  expect(after).toMatchObject({
    purpose: "post_approval",
    status: "requires_payment",
  });
  expect(after.entryStatus).not.toBe("cancelled");
  expect(stripe.intents[paymentIntent]).toBe("released");
});

test("a seat offer lapses with the event's day", async () => {
  const { t, owner, event, settle } = await setup();
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    automaticWaitlist: true,
  });
  await t
    .withIdentity(playerIdentity(1))
    .mutation(registrations.registerSelf, event);
  await settle();
  const [offer] = await t.run((ctx) => ctx.db.query("paymentOrders").take(2));
  expect(offer.offerExpiresAt).toBe(dayEnd - 1);
});

test("a moved event keeps trying to free a card it can no longer charge", async () => {
  const { t, owner, event, checkout, order, settle, auditTypes } =
    await setup();
  const { orderId, paymentIntent, complete } = await checkout(1);
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    startDate: dayEnd + 1,
  });
  stripe.outage = 1;
  await complete();
  await settle();
  expect(await order(orderId)).toMatchObject({
    status: "failed",
    hold: "held",
  });
  await settle(60_000);
  expect((await order(orderId)).hold).toBe("settled");
  expect(stripe.intents[paymentIntent]).toBe("released");
  // The organizer's change ended it, not the player's card.
  const types = await auditTypes();
  expect(types).toContain("hold_released");
  expect(types).not.toContain("payment_failed");
  // Staff seat the player on the new day, so that order says nothing about it.
  vi.setSystemTime(dayEnd + 60_000);
  await owner.mutation(registrations.enrollPlayer, {
    ...event,
    email: playerIdentity(1).email,
  });
  const { registrationId } = await order(orderId);
  const entry = await t.run((ctx) =>
    ctx.db.get(
      "tournamentRegistrations",
      registrationId as Id<"tournamentRegistrations">,
    ),
  );
  expect(entry).toMatchObject({ entryStatus: "confirmed" });
  expect(entry?.paymentStatus).toBeUndefined();
});

test("a retry already on the new terms still leaves no old session open", async () => {
  const { owner, event, checkout, order, settle } = await setup();
  const { orderId } = await checkout(1);
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    onDemand: false,
    startDate: dayEnd + 1,
  });
  // Fails before the closing job runs, once the order has the new terms.
  stripe.duringCheckout = () => Promise.reject(new Error("Stripe is down"));
  await expect(checkout(1)).rejects.toThrow();
  const parked = await order(orderId);
  expect(parked.supersededSessionId).toBe("cs_1");
  expect(parked.holdDay).toBeUndefined();
  stripe.expired = [];
  await settle();
  expect(stripe.expired).toEqual(["cs_1"]);
});

test("a suspension charges no held card, and lets players take theirs back", async () => {
  const { t, event, pay, checkout, order, read, settle } = await setup();
  const leaver = await pay(1);
  const late = await checkout(2);
  const { organizationId } = await read();
  const by = { organizationId, reviewer: "Operator" };
  await t.mutation(internal.organizationReviews.suspend, {
    ...by,
    reason: "Misuse",
  });
  await settle();

  // This seat would have filled the event.
  await late.complete();
  await settle();
  expect(await order(late.orderId)).toMatchObject({
    status: "canceled",
    entryStatus: "cancelled",
  });
  expect(await read()).toMatchObject({ lifecycle: "registration" });

  await cancelRegistrationAsPlayer(
    t.withIdentity(playerIdentity(1)),
    event.tournamentId,
  );
  await settle();
  expect(await order(leaver.orderId)).toMatchObject({
    status: "canceled",
    hold: "settled",
    entryStatus: "cancelled",
  });
  expect(stripe.intents).toEqual({ pi_1: "released", pi_2: "released" });
  expect(stripe.refunds).toEqual([]);
});
