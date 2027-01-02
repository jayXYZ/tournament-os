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
  orderNow,
  wholeDay,
  tournamentState,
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
const today = wholeDay(dayEnd - 1);
const tomorrow = wholeDay(dayEnd);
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

async function setup(
  options: {
    onDemand?: boolean;
    draft?: boolean;
    playerCapacity?: number;
    repeats?: boolean;
    // Off unless given, so a session starts as soon as it is created.
    checkIn?: boolean;
  } = {},
) {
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
      ...((options.onDemand ?? true)
        ? { onDemand: today, repeats: options.repeats }
        : { startDate: Date.now() }),
      playerCapacity: options.playerCapacity ?? 2,
      format: options.draft ? "draft" : "standard",
      phases: [{ phaseOrder: 1, phaseRoundMode: "dynamic" }],
    },
  );
  const event = { tournamentId };
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    entryFeeCents: 2000,
  });
  if (!options.checkIn && (options.onDemand ?? true))
    await owner.mutation(registrations.setCheckInEnabled, {
      ...event,
      enabled: false,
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
    (await t.run((ctx) => tournamentState(ctx, tournamentId)))!;
  // The sessions the line has created, oldest first.
  const sessions = async () =>
    await t.run(async (ctx) => {
      const rows = await ctx.db.query("tournaments").take(20);
      return await Promise.all(
        rows
          .filter((row) => row._id !== tournamentId)
          .map(async (row) => (await tournamentState(ctx, row._id))!),
      );
    });
  const checkIn = async (id: Id<"tournaments">, ...players: number[]) => {
    for (const n of players)
      await t
        .withIdentity(playerIdentity(n))
        .mutation(api.tournaments.player.checkInSelf, { tournamentId: id });
    await settle();
  };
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
    sessions,
    checkIn,
    auditTypes,
  };
}

test("joining the line holds the card, and the session starting charges it", async () => {
  const { pay, order, sessions, settle, auditTypes } = await setup();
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
  expect(await sessions()).toMatchObject([{ lifecycle: "in_progress" }]);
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
  const { pay, order, sessions, settle } = await setup({ draft: true });
  const first = await pay(1);
  stripe.intents[first.paymentIntent] = "released";
  const second = await pay(2);
  await settle();
  expect(await sessions()).toMatchObject([
    { lifecycle: "in_progress", confirmedRegistrationCount: 2 },
  ]);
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
    const quote = await orderNow(player, { ...event });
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
    await owner.query(registrations.getDropReview, {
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

test("an event that never fills releases every card, and settles", async () => {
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

test("a card still waiting when the line closes is released", async () => {
  const { checkout, order, read, settle } = await setup();
  const paid = [await checkout(1), await checkout(2), await checkout(3)];
  for (const session of paid) await session.complete();
  await settle();
  // The line doesn't keep running, so its session starting closed it.
  expect((await read()).lifecycle).toBe("cancelled");
  expect(await order(paid[2].orderId)).toMatchObject({
    status: "canceled",
    hold: "settled",
  });
  expect(stripe.intents).toEqual({
    pi_1: "captured",
    pi_2: "captured",
    pi_3: "released",
  });
  expect(stripe.refunds).toEqual([]);
});

test("everyone who pays at once gets a session", async () => {
  const { checkout, order, read, sessions, settle } = await setup({
    playerCapacity: 8,
    repeats: true,
  });
  const paid: Awaited<ReturnType<typeof checkout>>[] = [];
  for (let n = 1; n <= 25; n++) paid.push(await checkout(n));
  await Promise.all(paid.map((session) => session.complete()));
  await settle();
  const made = await sessions();
  expect(made.map((row) => row.confirmedRegistrationCount)).toEqual([8, 8, 8]);
  expect(made.every((row) => row.lifecycle === "in_progress")).toBe(true);
  expect(await read()).toMatchObject({
    lifecycle: "upcoming",
    confirmedRegistrationCount: 1,
  });
  const orders = await Promise.all(paid.map(({ orderId }) => order(orderId)));
  // Each order went with its player.
  for (const session of made)
    expect(
      orders.filter((row) => row.tournamentId === session._id),
    ).toHaveLength(8);
  expect(orders.filter((row) => row.status === "paid")).toHaveLength(24);
  expect(orders.filter((row) => row.status === "authorized")).toHaveLength(1);
  const states = Object.values(stripe.intents);
  expect(states.filter((state) => state === "captured")).toHaveLength(24);
  expect(states.filter((state) => state === "held")).toHaveLength(1);
  expect(stripe.refunds).toEqual([]);
});

test("a player who misses check-in is never charged, and can pay to rejoin", async () => {
  const { t, event, pay, order, sessions, checkIn, settle } = await setup({
    checkIn: true,
    repeats: true,
  });
  const first = await pay(1);
  const gone = await pay(2);
  const next = await pay(3);
  await settle();
  const [{ _id }] = await sessions();
  await checkIn(_id, 1);
  expect(Object.values(stripe.intents)).toEqual(["held", "held", "held"]);
  await settle(5 * 60_000);
  expect(await order(gone.orderId)).toMatchObject({
    status: "canceled",
    hold: "settled",
    entryStatus: "cancelled",
    // Back with the line, where the player can rejoin.
    tournamentId: event.tournamentId,
  });
  await checkIn(_id, 3);
  expect(stripe.intents).toEqual({
    [first.paymentIntent]: "captured",
    [gone.paymentIntent]: "released",
    [next.paymentIntent]: "captured",
  });
  const again = await pay(2);
  await settle();
  expect(again.orderId).not.toBe(gone.orderId);
  expect(await order(again.orderId)).toMatchObject({
    status: "authorized",
    entryStatus: "confirmed",
  });
  expect(
    await orderNow(t.withIdentity(playerIdentity(2)), { ...event }),
  ).toMatchObject({ status: "authorized" });
  expect(stripe.refunds).toEqual([]);
});

test("a fee can't change while a session still takes players from its line", async () => {
  const { t, owner, event, pay, sessions, checkIn, settle } = await setup({
    checkIn: true,
    repeats: true,
  });
  const fee = (tournamentId: Id<"tournaments">, entryFeeCents: number) =>
    owner.mutation(lifecycle.updateTournamentSetup, {
      tournamentId,
      entryFeeCents,
    });
  await pay(1);
  await pay(2);
  await settle();
  // Both orders left the line with their players.
  const [{ _id }] = await sessions();
  for (const tournamentId of [event.tournamentId, _id])
    await expect(fee(tournamentId, 0)).rejects.toThrow("locked");
  await checkIn(_id, 1, 2);
  await fee(event.tournamentId, 0);
  // Nor can a free session be sent players who paid.
  for (const n of [3, 4])
    await t
      .withIdentity(playerIdentity(n))
      .mutation(registrations.registerSelf, event);
  await settle();
  await expect(fee(event.tournamentId, 2000)).rejects.toThrow(
    "while a session is waiting to start",
  );
  await expect(fee((await sessions())[1]._id, 2000)).rejects.toThrow(
    "while a session is waiting to start",
  );
});

test("a session takes no payment before it starts, even once its line has closed", async () => {
  const { owner, event, pay, order, sessions, settle } = await setup({
    checkIn: true,
  });
  await pay(1);
  const gone = await pay(2);
  await settle();
  const [{ _id }] = await sessions();
  await owner.mutation(lifecycle.cancelTournament, event);
  await settle(5 * 60_000);
  // With no line to go back to, their entry stays in the session.
  const { registrationId, ...rest } = await order(gone.orderId);
  expect(rest).toMatchObject({ tournamentId: _id, entryStatus: "cancelled" });
  await expect(
    owner.mutation(registrations.reinstateRegistration, {
      registrationId: registrationId as Id<"tournamentRegistrations">,
    }),
  ).rejects.toThrow("can't take a payment before it starts");
});

test("the line's link follows a held card into its session, and leaving there frees it", async () => {
  const { t, event, pay, order, sessions, settle } = await setup({
    checkIn: true,
  });
  const { orderId, paymentIntent } = await pay(1);
  await pay(2);
  await settle();
  const [{ _id }] = await sessions();
  const player = t.withIdentity(playerIdentity(1));
  expect((await order(orderId)).tournamentId).toBe(_id);
  for (const tournamentId of [event.tournamentId, _id])
    expect(await orderNow(player, { tournamentId })).toMatchObject({
      status: "authorized",
      cancelOutcome: "hold_released",
    });
  await cancelRegistrationAsPlayer(player, _id);
  await settle();
  expect(await order(orderId)).toMatchObject({
    status: "canceled",
    hold: "settled",
    entryStatus: "cancelled",
  });
  expect(stripe.intents[paymentIntent]).toBe("released");
});

test("a webhook repeated after the player got a seat changes nothing", async () => {
  const { pay, order, sessions, checkIn, settle } = await setup({
    checkIn: true,
  });
  const first = await pay(1);
  await pay(2);
  await settle();
  await first.complete();
  await settle();
  const [{ _id }] = await sessions();
  expect(await order(first.orderId)).toMatchObject({
    tournamentId: _id,
    status: "authorized",
    hold: "held",
    entryStatus: "confirmed",
  });
  expect(stripe.intents[first.paymentIntent]).toBe("held");
  await checkIn(_id, 1, 2);
  expect(stripe.intents[first.paymentIntent]).toBe("captured");
});

test("closing the line frees only the cards still waiting in it", async () => {
  const { pay, order, read, sessions, checkIn, settle } = await setup({
    checkIn: true,
  });
  vi.setSystemTime(today.closesAt - 60_000);
  const seated = [await pay(1), await pay(2)];
  const waiting = await pay(3);
  await settle();
  const [{ _id }] = await sessions();
  await settle(2 * 60_000);
  // Player 3 may still be needed.
  expect((await read()).lifecycle).toBe("upcoming");
  await checkIn(_id, 1, 2);
  expect((await read()).lifecycle).toBe("cancelled");
  for (const { orderId } of seated)
    expect((await order(orderId)).status).toBe("paid");
  expect(await order(waiting.orderId)).toMatchObject({
    status: "canceled",
    hold: "settled",
  });
  expect(stripe.intents[waiting.paymentIntent]).toBe("released");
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
  const { t, pay, order, sessions, settle } = await setup();
  const { orderId } = await pay(1);
  await pay(2);
  stripe.outage = 2;
  await settle();
  expect(await order(orderId)).toMatchObject({
    status: "authorized",
    hold: "held",
  });
  const event = { tournamentId: (await sessions())[0]._id };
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
  const { t, event, deliver, pay, order, sessions, checkIn, settle } =
    await setup({ checkIn: true });
  const { orderId, paymentIntent } = await pay(1);
  await pay(2);
  await settle();
  await checkIn((await sessions())[0]._id, 1);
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
    tournamentId: event.tournamentId,
  });
  expect((await sessions())[0].confirmedRegistrationCount).toBe(1);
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
  const { t, pay, order, sessions, settle, auditTypes } = await setup();
  const { orderId, paymentIntent } = await pay(1);
  stripe.intents[paymentIntent] = "released";
  const second = await pay(2);
  await settle();
  expect(await sessions()).toMatchObject([{ lifecycle: "in_progress" }]);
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
  const { t, owner, pay, order, sessions, settle } = await setup();
  const { orderId, paymentIntent } = await pay(1);
  await pay(2);
  stripe.outage = 2;
  await settle();
  await owner.mutation(lifecycle.cancelTournament, {
    tournamentId: (await sessions())[0]._id,
  });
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
  const { t, owner, pay, order, sessions, settle } = await setup();
  const { orderId } = await pay(1);
  await pay(2);
  stripe.outage = 2;
  await settle();
  const event = { tournamentId: (await sessions())[0]._id };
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
  const { t, owner, pay, order, sessions, settle } = await setup({
    draft: true,
  });
  const { orderId } = await pay(1);
  await pay(2);
  stripe.outage = 2;
  await settle();
  const event = { tournamentId: (await sessions())[0]._id };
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
  expect((await sessions())[0].confirmedRegistrationCount).toBe(1);
});

test("a card that fails after the draft is undone keeps its seat too", async () => {
  const { owner, pay, order, sessions, settle } = await setup({
    draft: true,
  });
  const { orderId, paymentIntent } = await pay(1);
  await pay(2);
  stripe.outage = 2;
  await settle();
  const event = { tournamentId: (await sessions())[0]._id };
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
  expect((await sessions())[0].confirmedRegistrationCount).toBe(2);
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
  await start(today.opensAt);
  // A later or earlier last start changes nothing the player agreed to.
  const closesAt = today.closesAt - 60 * 60 * 1000;
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    onDemand: { ...today, closesAt },
  });
  await start(today.opensAt);
  const opensAt = today.opensAt + 60 * 60 * 1000;
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    onDemand: { opensAt, closesAt },
  });
  await expect(start(today.opensAt)).rejects.toThrow(
    "This event's start changed",
  );
  expect(stripe.sessions).toHaveLength(2);
  await start(opensAt);
  expect(stripe.sessions).toHaveLength(3);
});

test("held cards pin the opening time, and the last start can still move", async () => {
  const { t, owner, event, pay, order, settle } = await setup();
  const { orderId } = await pay(1);
  for (const onDemand of [
    tomorrow,
    { ...today, opensAt: today.opensAt + 60_000 },
  ])
    await expect(
      owner.mutation(lifecycle.updateTournamentSetup, { ...event, onDemand }),
    ).rejects.toThrow("cards are on hold");
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    name: "Evening draft",
    onDemand: { ...today, closesAt: today.closesAt - 60 * 60 * 1000 },
  });
  await settle();
  expect(await order(orderId)).toMatchObject({
    status: "authorized",
    hold: "held",
  });
  await cancelRegistrationAsPlayer(
    t.withIdentity(playerIdentity(1)),
    event.tournamentId,
  );
  await settle();
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    onDemand: tomorrow,
  });
  await expect(
    t
      .withIdentity(playerIdentity(1))
      .action(api.payments.checkout.createEntryCheckout, event),
  ).rejects.toThrow("Registration opens on Monday, March 8 at 12:00 AM UTC.");
});

test("a hold finishing after the event moved is released", async () => {
  const { owner, event, checkout, order, settle } = await setup();
  const { orderId, paymentIntent, complete } = await checkout(1);
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    onDemand: tomorrow,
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
    lifecycle: "upcoming",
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

test("a checkout belongs to the opening time it was made for", async () => {
  const { owner, event, checkout, order, settle } = await setup();
  const open = await checkout(1);
  // Player two's session is still being created when the event moves.
  stripe.duringCheckout = () =>
    owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      onDemand: tomorrow,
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

test("every open checkout closes when the event moves, and newer ones stay", async () => {
  const { t, owner, event, checkout, settle } = await setup();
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
      await seed({
        stripeCheckoutSessionId: `cs_old_${n}`,
        holdDay: today.opensAt,
      });
    await seed({
      stripeCheckoutSessionId: "cs_new",
      holdDay: tomorrow.opensAt,
    });
  });
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    onDemand: tomorrow,
  });
  await settle();
  expect(new Set(stripe.expired).size).toBe(150);
  expect(stripe.expired).not.toContain("cs_new");
});

test("a replaced hold takes no seat once the event has moved", async () => {
  const { owner, event, checkout, order, settle } = await setup();
  const { orderId, paymentIntent, complete } = await checkout(1);
  const opensAt = today.opensAt + 60_000;
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    onDemand: { ...today, opensAt },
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

test("a retry once the event has moved can't be paid with the old hold", async () => {
  const { owner, event, checkout, order, pay, read, settle } = await setup();
  const old = await checkout(1);
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    onDemand: tomorrow,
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
    onDemand: tomorrow,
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
    onDemand: tomorrow,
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

test("a moved event keeps trying to free a card it can no longer charge", async () => {
  const { t, owner, event, checkout, order, settle, auditTypes } =
    await setup();
  const { orderId, paymentIntent, complete } = await checkout(1);
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    onDemand: tomorrow,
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
  const opensAt = today.opensAt + 60_000;
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    onDemand: { ...today, opensAt },
  });
  // Fails before the closing job runs, once the order has the new terms.
  stripe.duringCheckout = () => Promise.reject(new Error("Stripe is down"));
  await expect(checkout(1)).rejects.toThrow();
  const parked = await order(orderId);
  expect(parked.supersededSessionId).toBe("cs_1");
  expect(parked.holdDay).toBe(opensAt);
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

  // This seat would have filled the event.
  await late.complete();
  await settle();
  expect(await order(late.orderId)).toMatchObject({
    status: "canceled",
    entryStatus: "cancelled",
  });
  expect(await read()).toMatchObject({ lifecycle: "upcoming" });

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
