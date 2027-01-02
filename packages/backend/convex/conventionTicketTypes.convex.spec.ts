/// <reference types="vite/client" />
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  organizerIdentity,
  playerIdentity,
  rawSeed,
  seedOrganizer,
  orderNow,
} from "./specHelpers";
import { createConvexTest, lastSeatRowFirst } from "./specHelpers.runtime";
import type { TestConvex } from "convex-test";
import type schema from "./schema";
import { seatsTaken, takeSeats } from "./model/seats";

// The composable-ticketing rules (ADR 0004): sale windows with the
// admission-end default, per-type capacity, the ticket-type switch during a
// live checkout, the day-scoped badge gate, and the delete guard.

const gatewayState = vi.hoisted(() => ({
  expired: [] as Array<string>,
  refunds: [] as Array<{ chargeId: string; amountCents: number }>,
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
    retrieveCheckoutSessionStatus: async () => "expired" as const,
    createRefund: async (args: { chargeId: string; amountCents: number }) => {
      gatewayState.refunds.push(args);
      return {
        stripeRefundId: `re_test_${gatewayState.refunds.length}`,
        status: "succeeded" as const,
      };
    },
    retrieveTransfersCapabilityStatus: async () => "active" as const,
    createTransfer: async () => ({ stripeTransferId: "tr_test" }),
  }),
}));

beforeEach(() => {
  gatewayState.expired = [];
  gatewayState.refunds = [];
  gatewayState.nextSessionNumber = 1;
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

const DAY = 24 * 60 * 60 * 1000;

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

async function makePayoutsReady(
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

async function createTicketType(
  t: TestConvex<typeof schema>,
  args: {
    conventionId: Id<"conventions">;
    name: string;
    priceCents: number;
    capacity?: number;
    admissionStartDate?: number;
    admissionEndDate?: number;
    saleStartDate?: number;
    saleEndDate?: number;
  },
): Promise<Id<"conventionTicketTypes">> {
  return await t
    .withIdentity(organizerIdentity)
    .mutation(api.conventions.ticketTypes.createTicketType, args);
}

// A convention an hour from its start. New ticket types are only mintable
// pre-start (ADR 0004), so a test creates them here and then moves the clock
// forward to liveAt, when the convention started yesterday and ends the day
// after tomorrow.
async function seedUpcomingConvention(
  t: TestConvex<typeof schema>,
  organizationId: Id<"organizations">,
) {
  const organizer = t.withIdentity(organizerIdentity);
  const startDate = Date.now() + 60 * 60 * 1000;
  const liveAt = startDate + DAY;
  const endDate = liveAt + 2 * DAY;
  const conventionId: Id<"conventions"> = await organizer.mutation(
    api.conventions.lifecycle.createConvention,
    {
      organizationId,
      name: "Live Gathering",
      startDate,
      endDate,
      playerCapacity: 50,
    },
  );
  await organizer.mutation(api.conventions.lifecycle.publishConvention, {
    conventionId,
  });
  const ticketTypes = await organizer.query(
    api.conventions.ticketTypes.listTicketTypesForOrganizer,
    { conventionId, now: Date.now() },
  );
  return {
    conventionId,
    startDate,
    liveAt,
    endDate,
    defaultTicketTypeId: ticketTypes[0]!._id,
  };
}

test("sale windows: door sales stay open, a pass for a finished day is not purchasable, and the sale-end bound holds", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const { conventionId, startDate, liveAt, endDate, defaultTicketTypeId } =
    await seedUpcomingConvention(t, organizationId);
  const organizer = t.withIdentity(organizerIdentity);

  // A day pass whose admitted day already ended: never buyable now — its
  // effective sale end defaulted to the admission end.
  const yesterdayPassId = await createTicketType(t, {
    conventionId,
    name: "Yesterday pass",
    priceCents: 0,
    admissionStartDate: startDate,
    admissionEndDate: liveAt - 60_000,
  });
  // A pass whose sale has not started yet.
  const laterPassId = await createTicketType(t, {
    conventionId,
    name: "Late-drop pass",
    priceCents: 0,
    saleStartDate: liveAt + DAY,
  });
  // An explicit sale end past the admission end is refused outright.
  await expect(
    createTicketType(t, {
      conventionId,
      name: "Overlong sale",
      priceCents: 0,
      admissionStartDate: startDate,
      admissionEndDate: liveAt + 60_000,
      saleEndDate: liveAt + DAY,
    }),
  ).rejects.toThrow(/sales must end/i);

  vi.setSystemTime(liveAt);

  // Minting a NEW type once the convention is underway is refused (ADR
  // 0004); editing existing ones stays open for the whole run.
  await expect(
    organizer.mutation(api.conventions.ticketTypes.createTicketType, {
      conventionId,
      name: "Door special",
      priceCents: 0,
    }),
  ).rejects.toThrow(/cannot be added once the convention has started/);

  await insertPlayerUser(t, 1);
  const player = t.withIdentity(playerIdentity(1));
  await expect(
    player.mutation(api.conventions.registrations.registerSelfForConvention, {
      conventionId,
      ticketTypeId: yesterdayPassId,
    }),
  ).rejects.toThrow(/not on sale/);
  await expect(
    player.mutation(api.conventions.registrations.registerSelfForConvention, {
      conventionId,
      ticketTypeId: laterPassId,
    }),
  ).rejects.toThrow(/not on sale/);

  // The full-convention pass sells mid-con: no start transition closed it.
  await player.mutation(
    api.conventions.registrations.registerSelfForConvention,
    { conventionId, ticketTypeId: defaultTicketTypeId },
  );

  const publicTypes = await t.query(
    api.conventions.ticketTypes.listPublicTicketTypes,
    { conventionId, now: Date.now() },
  );
  expect(
    Object.fromEntries(publicTypes.map((row) => [row.name, row.onSale])),
  ).toEqual({
    "General admission": true,
    "Yesterday pass": false,
    "Late-drop pass": false,
  });

  // The verdict follows the client's clock: the same rows read with a time
  // past the late pass's sale start (and past the convention's end) flip,
  // with no write in between.
  const afterSaleStart = await t.query(
    api.conventions.ticketTypes.listPublicTicketTypes,
    { conventionId, now: Date.now() + DAY + 60_000 },
  );
  expect(
    Object.fromEntries(afterSaleStart.map((row) => [row.name, row.onSale])),
  ).toEqual({
    "General admission": true,
    "Yesterday pass": false,
    "Late-drop pass": true,
  });
  const afterEnd = await t.query(
    api.conventions.ticketTypes.listPublicTicketTypes,
    { conventionId, now: endDate + 60_000 },
  );
  expect(afterEnd.every((row) => !row.onSale)).toBe(true);
});

test("per-type capacity: a full pass refuses registration and releases its seat on cancel", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const { conventionId, liveAt } = await seedUpcomingConvention(
    t,
    organizationId,
  );
  const vipId = await createTicketType(t, {
    conventionId,
    name: "VIP",
    priceCents: 0,
    capacity: 1,
  });
  vi.setSystemTime(liveAt);
  await insertPlayerUser(t, 1);
  await insertPlayerUser(t, 2);

  await t
    .withIdentity(playerIdentity(1))
    .mutation(api.conventions.registrations.registerSelfForConvention, {
      conventionId,
      ticketTypeId: vipId,
    });
  await expect(
    t
      .withIdentity(playerIdentity(2))
      .mutation(api.conventions.registrations.registerSelfForConvention, {
        conventionId,
        ticketTypeId: vipId,
      }),
  ).rejects.toThrow(/VIP is sold out/);

  // Cancelling releases the per-type seat alongside the convention's.
  await t
    .withIdentity(playerIdentity(1))
    .mutation(api.conventions.registrations.cancelMyBadge, { conventionId });
  expect(await t.run((ctx) => seatsTaken(ctx, vipId))).toBe(0);
  await t
    .withIdentity(playerIdentity(2))
    .mutation(api.conventions.registrations.registerSelfForConvention, {
      conventionId,
      ticketTypeId: vipId,
    });
});

// Each limit splits over its own number of rows, and 30 seats lie differently
// in each, so a change that left them in place would sell a 31st.
test("changing a convention's or a pass's capacity moves its limit", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const { conventionId, liveAt } = await seedUpcomingConvention(
    t,
    organizationId,
  );
  const organizer = t.withIdentity(organizerIdentity);
  const pass = { name: "VIP", priceCents: 0 };
  const ticketTypeId = await createTicketType(t, { conventionId, ...pass });
  const resize = (playerCapacity: number) =>
    organizer.mutation(api.conventions.lifecycle.updateConventionSetup, {
      conventionId,
      playerCapacity,
    });
  const limit = (capacity?: number) =>
    organizer.mutation(api.conventions.ticketTypes.updateTicketType, {
      ticketTypeId,
      ...pass,
      capacity,
    });
  const join = (n: number) =>
    t
      .withIdentity(playerIdentity(n))
      .mutation(api.conventions.registrations.registerSelfForConvention, {
        conventionId,
        ticketTypeId,
      });
  await resize(200);
  await rawSeed(t, "30 badges are 30 sign-ins", async (ctx) => {
    await takeSeats(ctx, { _id: conventionId, playerCapacity: 200 }, 30);
    await takeSeats(ctx, { _id: ticketTypeId, capacity: undefined }, 30);
  });
  vi.setSystemTime(liveAt);

  await expect(resize(29)).rejects.toThrow("cannot be lower");
  await resize(30);
  await expect(join(1)).rejects.toThrow("badges are sold out");
  await resize(31);
  await join(1);
  await expect(join(2)).rejects.toThrow("badges are sold out");
  await resize(200);

  await expect(limit(30)).rejects.toThrow("cannot be lower");
  await limit(31);
  await expect(join(2)).rejects.toThrow("VIP is sold out");
  await limit(32);
  await join(2);
  await expect(join(3)).rejects.toThrow("VIP is sold out");
  await limit();
  await join(3);
  await t.run(async (ctx) => {
    expect(await seatsTaken(ctx, conventionId)).toBe(33);
    expect(await seatsTaken(ctx, ticketTypeId)).toBe(33);
  });
});

test("players taking and returning badges together use different rows", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const { conventionId, liveAt, defaultTicketTypeId } =
    await seedUpcomingConvention(t, organizationId);
  vi.setSystemTime(liveAt);
  const player = t.withIdentity(playerIdentity(1));
  const shares = (ownerId: typeof conventionId | typeof defaultTicketTypeId) =>
    t.run(async (ctx) =>
      (
        await ctx.db
          .query("seatCounts")
          .withIndex("by_ownerId_and_shard", (q) => q.eq("ownerId", ownerId))
          .collect()
      ).map(({ shard, taken }) => [shard, taken]),
    );
  await rawSeed(t, "a badge staff gave out sits in the first row", (ctx) =>
    takeSeats(ctx, { _id: conventionId, playerCapacity: 50 }, 1),
  );
  const random = lastSeatRowFirst();
  try {
    await player.mutation(
      api.conventions.registrations.registerSelfForConvention,
      { conventionId, ticketTypeId: defaultTicketTypeId },
    );
    expect(await shares(conventionId)).toEqual([
      [0, 1],
      [3, 1],
    ]);
    expect(await shares(defaultTicketTypeId)).toEqual([[15, 1]]);
    await player.mutation(api.conventions.registrations.cancelMyBadge, {
      conventionId,
    });
    expect(await shares(conventionId)).toEqual([
      [0, 1],
      [3, 0],
    ]);
  } finally {
    random.mockRestore();
  }
});

test("switching ticket types mid-checkout closes the old order and mints one for the new pass", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  await makePayoutsReady(t, organizationId);
  const { conventionId, liveAt } = await seedUpcomingConvention(
    t,
    organizationId,
  );
  const dayPassId = await createTicketType(t, {
    conventionId,
    name: "Day pass",
    priceCents: 1500,
  });
  const weekendPassId = await createTicketType(t, {
    conventionId,
    name: "Weekend pass",
    priceCents: 4000,
  });
  vi.setSystemTime(liveAt);
  await insertPlayerUser(t, 1);
  const player = t.withIdentity(playerIdentity(1));

  await player.action(api.payments.checkout.createBadgeCheckout, {
    conventionId,
    ticketTypeId: dayPassId,
  });
  const badge = (await player.query(api.conventions.registrations.getMyBadge, {
    conventionId,
  }))!;
  expect(badge.ticketTypeId).toBe(dayPassId);

  await player.action(api.payments.checkout.createBadgeCheckout, {
    conventionId,
    ticketTypeId: weekendPassId,
  });
  await t.finishAllScheduledFunctions(vi.runAllTimers);

  const orders = await t.run(async (ctx) =>
    ctx.db
      .query("paymentOrders")
      .withIndex("by_registrationId", (q) => q.eq("registrationId", badge._id))
      .take(8),
  );
  expect(orders).toHaveLength(2);
  const dayOrder = orders.find((order) => order.ticketTypeId === dayPassId)!;
  const weekendOrder = orders.find(
    (order) => order.ticketTypeId === weekendPassId,
  )!;
  // The old pass's order is closed (never repriced) and its session expired.
  expect(dayOrder.status).toBe("canceled");
  expect(gatewayState.expired).toContain(dayOrder.stripeCheckoutSessionId!);
  expect(weekendOrder.status).toBe("awaiting_payment");
  expect(weekendOrder.amountBreakdown.entryFeeCents).toBe(4000);
  expect(
    (await player.query(api.conventions.registrations.getMyBadge, {
      conventionId,
    }))!.ticketTypeId,
  ).toBe(weekendPassId);
});

test("a badge admits its holder to a paid child event but never covers the fee", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  await makePayoutsReady(t, organizationId);
  const { conventionId, liveAt, defaultTicketTypeId } =
    await seedUpcomingConvention(t, organizationId);
  const organizer = t.withIdentity(organizerIdentity);
  await organizer.mutation(api.conventions.lifecycle.updateConventionSetup, {
    conventionId,
    badgeRequiredForChildEvents: true,
  });
  const tournamentId: Id<"tournaments"> = await organizer.mutation(
    api.conventions.events.createTournamentForConvention,
    {
      conventionId,
      name: "Paid Main Event",
      startDate: liveAt + DAY,
      playerCapacity: 8,
      format: "modern",
      phases: [{ phaseOrder: 1, phaseRoundMode: "dynamic" }],
    },
  );
  await organizer.mutation(api.tournaments.lifecycle.updateTournamentSetup, {
    tournamentId,
    entryFeeCents: 2500,
  });
  await organizer.mutation(api.tournaments.lifecycle.publishTournament, {
    tournamentId,
  });
  await insertPlayerUser(t, 1);
  const player = t.withIdentity(playerIdentity(1));
  await player.mutation(
    api.conventions.registrations.registerSelfForConvention,
    { conventionId, ticketTypeId: defaultTicketTypeId },
  );
  await expect(
    player.mutation(api.tournaments.registrations.registerSelf, {
      tournamentId,
    }),
  ).rejects.toThrow(/entry fee/);
  await player.action(api.payments.checkout.createEntryCheckout, {
    tournamentId,
  });
  expect(await orderNow(player, { tournamentId })).toMatchObject({
    status: "awaiting_payment",
  });
});

test("a paid type stays editable when Stripe readiness regresses; a price change re-checks", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  await makePayoutsReady(t, organizationId);
  const { conventionId, liveAt } = await seedUpcomingConvention(
    t,
    organizationId,
  );
  const paidId = await createTicketType(t, {
    conventionId,
    name: "Weekend pass",
    priceCents: 4000,
  });
  vi.setSystemTime(liveAt);

  // Readiness regresses after the type went on sale.
  await t.run(async (ctx) => {
    const account = await ctx.db
      .query("organizationStripeAccounts")
      .withIndex("by_organizationId", (q) =>
        q.eq("organizationId", organizationId),
      )
      .first();
    await ctx.db.patch("organizationStripeAccounts", account!._id, {
      payoutsReady: false,
    });
  });

  const organizer = t.withIdentity(organizerIdentity);
  // Editing the frozen-price type — stopping its sale included — must still
  // work, or the organizer could not turn sales off.
  await organizer.mutation(api.conventions.ticketTypes.updateTicketType, {
    ticketTypeId: paidId,
    name: "Weekend pass",
    priceCents: 4000,
    saleEndDate: Date.now() - 60_000,
  });
  // Changing the price is a fresh decision to charge, so it re-checks.
  await expect(
    organizer.mutation(api.conventions.ticketTypes.updateTicketType, {
      ticketTypeId: paidId,
      name: "Weekend pass",
      priceCents: 5000,
    }),
  ).rejects.toThrow(/Stripe account/);
});

test("the badge gate requires the pass's admission window to cover the child event's date", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const { conventionId, startDate, liveAt, endDate, defaultTicketTypeId } =
    await seedUpcomingConvention(t, organizationId);
  const organizer = t.withIdentity(organizerIdentity);
  await organizer.mutation(api.conventions.lifecycle.updateConventionSetup, {
    conventionId,
    badgeRequiredForChildEvents: true,
  });
  // A free event tomorrow; the day pass only admits today.
  const tournamentId: Id<"tournaments"> = await organizer.mutation(
    api.conventions.events.createTournamentForConvention,
    {
      conventionId,
      name: "Tomorrow Event",
      startDate: endDate - 60_000,
      playerCapacity: 8,
      format: "modern",
      phases: [{ phaseOrder: 1, phaseRoundMode: "dynamic" }],
    },
  );
  await organizer.mutation(api.tournaments.lifecycle.publishTournament, {
    tournamentId,
  });
  const todayPassId = await createTicketType(t, {
    conventionId,
    name: "Today pass",
    priceCents: 0,
    admissionStartDate: startDate,
    admissionEndDate: liveAt + DAY / 2,
  });
  vi.setSystemTime(liveAt);

  await insertPlayerUser(t, 1);
  const player = t.withIdentity(playerIdentity(1));
  await player.mutation(
    api.conventions.registrations.registerSelfForConvention,
    { conventionId, ticketTypeId: todayPassId },
  );
  await expect(
    player.mutation(api.tournaments.registrations.registerSelf, {
      tournamentId,
    }),
  ).rejects.toThrow(
    "Your Live Gathering badge (Today pass) does not cover this event's date. Review the convention or contact the organizer.",
  );

  // The public page's flag warns the wrong-day pass holder before they
  // click Register; an unrestricted pass covers the event, and no badge at
  // all reads as missing.
  const publicCode = (await t.run(async (ctx) =>
    ctx.db.get("tournaments", tournamentId),
  ))!.publicCode;
  expect(
    (await player.query(api.tournaments.lifecycle.getPublicTournament, {
      publicCode,
    }))!.badgeGate,
  ).toBe("wrong_day");
  expect(
    (await t.query(api.tournaments.lifecycle.getPublicTournament, {
      publicCode,
    }))!.badgeGate,
  ).toBe("missing");

  await insertPlayerUser(t, 2);
  const weekender = t.withIdentity(playerIdentity(2));
  await weekender.mutation(
    api.conventions.registrations.registerSelfForConvention,
    { conventionId, ticketTypeId: defaultTicketTypeId },
  );
  expect(
    (await weekender.query(api.tournaments.lifecycle.getPublicTournament, {
      publicCode,
    }))!.badgeGate,
  ).toBeNull();

  // Once the player may not open the convention, the refusal keeps the
  // pass name out too: it can identify the convention.
  await t.run(async (ctx) => {
    await ctx.db.patch("conventions", conventionId, { lifecycle: "setup" });
  });
  const hidden = await player.query(
    api.tournaments.lifecycle.getPublicTournament,
    { publicCode },
  );
  expect(hidden).toMatchObject({ convention: null, badgeGate: "wrong_day" });
  const refusal = await player
    .mutation(api.tournaments.registrations.registerSelf, { tournamentId })
    .then(
      () => null,
      (error: Error) => error.message,
    );
  expect(refusal).toContain(
    "Your convention badge does not cover this event's date. Contact the organizer for help.",
  );
  expect(refusal).not.toMatch(/Live Gathering|Today pass/);
});

test("the badge gate stops a paid checkout before it creates an entry or an order", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  await makePayoutsReady(t, organizationId);
  const { conventionId, startDate, liveAt, endDate, defaultTicketTypeId } =
    await seedUpcomingConvention(t, organizationId);
  const organizer = t.withIdentity(organizerIdentity);
  await organizer.mutation(api.conventions.lifecycle.updateConventionSetup, {
    conventionId,
    badgeRequiredForChildEvents: true,
  });
  const tournamentId: Id<"tournaments"> = await organizer.mutation(
    api.conventions.events.createTournamentForConvention,
    {
      conventionId,
      name: "Paid Tomorrow Event",
      startDate: endDate - 60_000,
      playerCapacity: 8,
      format: "modern",
      phases: [{ phaseOrder: 1, phaseRoundMode: "dynamic" }],
    },
  );
  await organizer.mutation(api.tournaments.lifecycle.updateTournamentSetup, {
    tournamentId,
    entryFeeCents: 2500,
  });
  await organizer.mutation(api.tournaments.lifecycle.publishTournament, {
    tournamentId,
  });
  const todayPassId = await createTicketType(t, {
    conventionId,
    name: "Today pass",
    priceCents: 0,
    admissionStartDate: startDate,
    admissionEndDate: liveAt + DAY / 2,
  });
  vi.setSystemTime(liveAt);

  const asPlayer = async (playerNumber: number) => {
    await insertPlayerUser(t, playerNumber);
    const player = t.withIdentity(playerIdentity(playerNumber));
    return {
      takeBadge: (ticketTypeId: Id<"conventionTicketTypes">) =>
        player.mutation(
          api.conventions.registrations.registerSelfForConvention,
          { conventionId, ticketTypeId },
        ),
      checkout: () =>
        player.action(api.payments.checkout.createEntryCheckout, {
          tournamentId,
        }),
    };
  };
  const filed = () =>
    t.run(async (ctx) => ({
      entries: await ctx.db.query("tournamentRegistrations").take(8),
      orders: await ctx.db.query("paymentOrders").take(8),
    }));

  const player = await asPlayer(1);
  await expect(player.checkout()).rejects.toThrow(
    "This event requires a Live Gathering badge — register for the convention first",
  );
  await player.takeBadge(todayPassId);
  await expect(player.checkout()).rejects.toThrow(
    "Your Live Gathering badge (Today pass) does not cover this event's date.",
  );
  expect(await filed()).toEqual({ entries: [], orders: [] });
  expect(gatewayState.nextSessionNumber).toBe(1);

  // A pass that covers the event's date reaches Stripe.
  const weekender = await asPlayer(2);
  await weekender.takeBadge(defaultTicketTypeId);
  await weekender.checkout();
  const { entries, orders } = await filed();
  expect(entries).toHaveLength(1);
  expect(orders).toMatchObject([{ status: "awaiting_payment" }]);
  expect(gatewayState.nextSessionNumber).toBe(2);
});

test("a ticket type with registrations cannot be deleted; an unused one can", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const { conventionId, liveAt, defaultTicketTypeId } =
    await seedUpcomingConvention(t, organizationId);
  const organizer = t.withIdentity(organizerIdentity);
  const unusedId = await createTicketType(t, {
    conventionId,
    name: "Unused",
    priceCents: 0,
  });
  vi.setSystemTime(liveAt);
  await insertPlayerUser(t, 1);
  await t
    .withIdentity(playerIdentity(1))
    .mutation(api.conventions.registrations.registerSelfForConvention, {
      conventionId,
      ticketTypeId: defaultTicketTypeId,
    });

  await expect(
    organizer.mutation(api.conventions.ticketTypes.deleteTicketType, {
      ticketTypeId: defaultTicketTypeId,
    }),
  ).rejects.toThrow(/end its sale/);

  await organizer.mutation(api.conventions.ticketTypes.deleteTicketType, {
    ticketTypeId: unusedId,
  });
  expect(
    await t.run(async (ctx) => ctx.db.get("conventionTicketTypes", unusedId)),
  ).toBeNull();
});

test("a pass without an admission end still covers a child beyond a shortened convention", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const { conventionId, startDate, liveAt, endDate } =
    await seedUpcomingConvention(t, organizationId);
  const organizer = t.withIdentity(organizerIdentity);
  const ticketTypeId = await createTicketType(t, {
    conventionId,
    name: "Open end",
    priceCents: 0,
    admissionStartDate: startDate,
  });
  vi.setSystemTime(liveAt);
  const tournamentId = await organizer.mutation(
    api.conventions.events.createTournamentForConvention,
    {
      conventionId,
      startDate: endDate,
      name: "Late event",
      format: "modern",
      playerCapacity: 8,
      phases: [{ phaseOrder: 1, phaseRoundMode: "dynamic" }],
    },
  );
  await organizer.mutation(api.tournaments.lifecycle.publishTournament, {
    tournamentId,
  });
  await organizer.mutation(api.conventions.lifecycle.updateConventionSetup, {
    conventionId,
    endDate: endDate - 60_000,
    badgeRequiredForChildEvents: true,
  });
  await insertPlayerUser(t, 1);
  const player = t.withIdentity(playerIdentity(1));
  await player.mutation(
    api.conventions.registrations.registerSelfForConvention,
    { conventionId, ticketTypeId },
  );
  await expect(
    player.mutation(api.tournaments.registrations.registerSelf, {
      tournamentId,
    }),
  ).resolves.toBeDefined();
});
