/// <reference types="vite/client" />
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  organizerDrop,
  organizerIdentity,
  playerIdentity,
  seedOrganizer,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";
import type { TestConvex } from "convex-test";
import type schema from "./schema";

// The composable-ticketing rules (ADR 0004): sale windows with the
// admission-end default, per-type capacity, the ticket-type switch during a
// live checkout, comped child events, the day-scoped badge gate, and the
// delete guard.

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
    includedTournamentIds?: Array<Id<"tournaments">>;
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

// A convention already underway, for tests that need no extra ticket types:
// the door-sales shape the removed in_progress phase now allows.
async function seedLiveConvention(
  t: TestConvex<typeof schema>,
  organizationId: Id<"organizations">,
) {
  const convention = await seedUpcomingConvention(t, organizationId);
  vi.setSystemTime(convention.liveAt);
  return convention;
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
  expect(
    (await t.run(async (ctx) => ctx.db.get("conventionTicketTypes", vipId)))
      ?.confirmedCount,
  ).toBe(0);
  await t
    .withIdentity(playerIdentity(2))
    .mutation(api.conventions.registrations.registerSelfForConvention, {
      conventionId,
      ticketTypeId: vipId,
    });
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

test("a pass that comps a child event registers its holder free; other badges still pay", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  await makePayoutsReady(t, organizationId);
  const { conventionId, liveAt, defaultTicketTypeId } =
    await seedUpcomingConvention(t, organizationId);
  const organizer = t.withIdentity(organizerIdentity);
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
  const vipId = await createTicketType(t, {
    conventionId,
    name: "VIP",
    priceCents: 0,
    includedTournamentIds: [tournamentId],
  });
  vi.setSystemTime(liveAt);

  // The VIP holder registers for the paid child event with no order.
  await insertPlayerUser(t, 1);
  const vip = t.withIdentity(playerIdentity(1));
  await vip.mutation(api.conventions.registrations.registerSelfForConvention, {
    conventionId,
    ticketTypeId: vipId,
  });
  const registrationId: Id<"tournamentRegistrations"> = await vip.mutation(
    api.tournaments.registrations.registerSelf,
    { tournamentId },
  );
  const registration = await t.run(async (ctx) =>
    ctx.db.get("tournamentRegistrations", registrationId),
  );
  expect(registration?.entryStatus).toBe("confirmed");
  expect(
    await t.run(async (ctx) =>
      ctx.db
        .query("paymentOrders")
        .withIndex("by_registrationId", (q) =>
          q.eq("registrationId", registrationId),
        )
        .first(),
    ),
  ).toBeNull();

  // The free admission is audited as a comped entry (ADR 0004).
  const auditEvents = await t.run(async (ctx) =>
    ctx.db
      .query("tournamentAuditEvents")
      .withIndex("by_tournamentId", (q) => q.eq("tournamentId", tournamentId))
      .take(16),
  );
  expect(auditEvents.map((row) => row.event)).toContainEqual(
    expect.objectContaining({ type: "player_registered", compedByBadge: true }),
  );

  // The public page's flag routes the holder to free direct registration
  // instead of Checkout.
  const publicCode = (await t.run(async (ctx) =>
    ctx.db.get("tournaments", tournamentId),
  ))!.publicCode;
  expect(
    (await vip.query(api.tournaments.lifecycle.getPublicTournament, {
      publicCode,
    }))!.convention!.myBadgeCompsThisEvent,
  ).toBe(true);

  // A general-admission badge holder is not comped.
  await insertPlayerUser(t, 2);
  const general = t.withIdentity(playerIdentity(2));
  await general.mutation(
    api.conventions.registrations.registerSelfForConvention,
    { conventionId, ticketTypeId: defaultTicketTypeId },
  );
  await expect(
    general.mutation(api.tournaments.registrations.registerSelf, {
      tournamentId,
    }),
  ).rejects.toThrow(/entry fee/);
  expect(
    (await general.query(api.tournaments.lifecycle.getPublicTournament, {
      publicCode,
    }))!.convention!.myBadgeCompsThisEvent,
  ).toBe(false);
});

test("approval and restore seat a comped participant free and audit the comp", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  await makePayoutsReady(t, organizationId);
  const { conventionId, liveAt } = await seedUpcomingConvention(
    t,
    organizationId,
  );
  const organizer = t.withIdentity(organizerIdentity);
  const tournamentId: Id<"tournaments"> = await organizer.mutation(
    api.conventions.events.createTournamentForConvention,
    {
      conventionId,
      name: "Paid Invitational",
      startDate: liveAt + DAY,
      playerCapacity: 8,
      format: "modern",
      phases: [{ phaseOrder: 1, phaseRoundMode: "dynamic" }],
    },
  );
  await organizer.mutation(api.tournaments.lifecycle.updateTournamentSetup, {
    tournamentId,
    entryFeeCents: 2500,
    registrationRequiresApproval: true,
  });
  await organizer.mutation(api.tournaments.lifecycle.publishTournament, {
    tournamentId,
  });
  const vipId = await createTicketType(t, {
    conventionId,
    name: "VIP",
    priceCents: 0,
    includedTournamentIds: [tournamentId],
  });
  vi.setSystemTime(liveAt);

  await insertPlayerUser(t, 1);
  const vip = t.withIdentity(playerIdentity(1));
  await vip.mutation(api.conventions.registrations.registerSelfForConvention, {
    conventionId,
    ticketTypeId: vipId,
  });
  const registrationId: Id<"tournamentRegistrations"> = await vip.mutation(
    api.tournaments.registrations.registerSelf,
    { tournamentId },
  );

  const noOrders = async () =>
    await t.run(async (ctx) =>
      ctx.db
        .query("paymentOrders")
        .withIndex("by_registrationId", (q) =>
          q.eq("registrationId", registrationId),
        )
        .first(),
    );
  const entryStatus = async () =>
    (
      await t.run(async (ctx) =>
        ctx.db.get("tournamentRegistrations", registrationId),
      )
    )?.entryStatus;

  // Approval seats the comped applicant directly — no payment request.
  await organizer.mutation(api.tournaments.registrations.approveRegistration, {
    registrationId,
  });
  expect(await entryStatus()).toBe("confirmed");
  expect(await noOrders()).toBeNull();

  // A cancel-then-reinstate reseats the comped entry free the same way.
  await organizerDrop(organizer, registrationId);
  await organizer.mutation(
    api.tournaments.registrations.reinstateRegistration,
    {
      registrationId,
    },
  );
  expect(await entryStatus()).toBe("confirmed");
  expect(await noOrders()).toBeNull();

  const auditEvents = await t.run(async (ctx) =>
    ctx.db
      .query("tournamentAuditEvents")
      .withIndex("by_tournamentId", (q) => q.eq("tournamentId", tournamentId))
      .take(32),
  );
  expect(auditEvents.map((row) => row.event)).toContainEqual(
    expect.objectContaining({
      type: "registration_approved",
      compedByBadge: true,
    }),
  );
  expect(auditEvents.map((row) => row.event)).toContainEqual(
    expect.objectContaining({
      type: "player_reinstated",
      compedByBadge: true,
    }),
  );
});

// A pass can start comping an event after the player already owes for it:
// the organizer adds the event to the player's ticket type between the
// approval (or the player's own checkout) and the payment. Checkout refuses
// a comped viewer, so registerSelf is the way in: it seats the entry free
// and closes the order nobody will pay.
test.each([
  ["an approved application", true],
  ["an unfinished direct checkout", false],
] as const)(
  "a pass that starts comping %s seats it free through registerSelf",
  async (_name, approval) => {
    const t = createConvexTest();
    const { organizationId } = await seedOrganizer(t);
    await makePayoutsReady(t, organizationId);
    const { conventionId, defaultTicketTypeId } = await seedLiveConvention(
      t,
      organizationId,
    );
    const organizer = t.withIdentity(organizerIdentity);
    const tournamentId: Id<"tournaments"> = await organizer.mutation(
      api.conventions.events.createTournamentForConvention,
      {
        conventionId,
        name: "Paid Side Event",
        startDate: Date.now() + DAY,
        playerCapacity: 8,
        format: "modern",
        phases: [{ phaseOrder: 1, phaseRoundMode: "dynamic" }],
      },
    );
    await organizer.mutation(api.tournaments.lifecycle.updateTournamentSetup, {
      tournamentId,
      entryFeeCents: 2500,
      registrationRequiresApproval: approval,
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
    if (approval) {
      const applicationId: Id<"tournamentRegistrations"> =
        await player.mutation(api.tournaments.registrations.registerSelf, {
          tournamentId,
        });
      await organizer.mutation(
        api.tournaments.registrations.approveRegistration,
        { registrationId: applicationId },
      );
    }
    // The player opens Checkout and leaves it unpaid.
    await player.action(api.payments.checkout.createEntryCheckout, {
      tournamentId,
    });
    const registrationId = (await player.query(
      api.tournaments.registrations.getMyRegistration,
      { tournamentId },
    ))!._id;
    const orderBefore = (await t.run(async (ctx) =>
      ctx.db
        .query("paymentOrders")
        .withIndex("by_registrationId", (q) =>
          q.eq("registrationId", registrationId),
        )
        .first(),
    ))!;
    expect(orderBefore.status).toBe("awaiting_payment");
    expect(orderBefore.purpose).toBe(
      approval ? "post_approval" : "registration",
    );

    // The organizer adds the event to the general-admission pass.
    await organizer.mutation(api.conventions.ticketTypes.updateTicketType, {
      ticketTypeId: defaultTicketTypeId,
      name: "General admission",
      priceCents: 0,
      includedTournamentIds: [tournamentId],
    });

    await expect(
      player.action(api.payments.checkout.createEntryCheckout, {
        tournamentId,
      }),
    ).rejects.toThrow(/register directly instead of paying/);
    await player.mutation(api.tournaments.registrations.registerSelf, {
      tournamentId,
    });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    const registration = await t.run(async (ctx) =>
      ctx.db.get("tournamentRegistrations", registrationId),
    );
    expect(registration).toMatchObject({
      entryStatus: "confirmed",
      participationStatus: "active",
    });
    expect(
      (await t.run(async (ctx) => ctx.db.get("tournaments", tournamentId)))
        ?.confirmedRegistrationCount,
    ).toBe(1);
    const orderAfter = await t.run(async (ctx) =>
      ctx.db.get("paymentOrders", orderBefore._id),
    );
    expect(orderAfter?.status).toBe("canceled");
    expect(gatewayState.expired).toContain(
      orderBefore.stripeCheckoutSessionId!,
    );
    // The roster reads the comped seat like any entry with no order — not
    // "Unpaid" for the order it never owed (model/payments.ts
    // syncRegistrationPaymentStatus).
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
    const auditEvents = await t.run(async (ctx) =>
      ctx.db
        .query("tournamentAuditEvents")
        .withIndex("by_tournamentId", (q) => q.eq("tournamentId", tournamentId))
        .take(32),
    );
    expect(auditEvents.map((row) => row.event)).toContainEqual(
      expect.objectContaining({
        type: "player_registered",
        compedByBadge: true,
      }),
    );
  },
);

// The comp arm takes a seat like any other, so it checks capacity first: a
// pending entry owing payment whose badge now comps the event stays pending,
// with its order still payable, when the event filled meanwhile.
test("a pass that starts comping a pending entry does not seat it past capacity", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  await makePayoutsReady(t, organizationId);
  const { conventionId, defaultTicketTypeId } = await seedLiveConvention(
    t,
    organizationId,
  );
  const organizer = t.withIdentity(organizerIdentity);
  const tournamentId: Id<"tournaments"> = await organizer.mutation(
    api.conventions.events.createTournamentForConvention,
    {
      conventionId,
      name: "Two Seat Side Event",
      startDate: Date.now() + DAY,
      playerCapacity: 2,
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

  // Player 1 holds a badge and an unfinished checkout for a seat.
  await insertPlayerUser(t, 1);
  const player1 = t.withIdentity(playerIdentity(1));
  await player1.mutation(
    api.conventions.registrations.registerSelfForConvention,
    { conventionId, ticketTypeId: defaultTicketTypeId },
  );
  await player1.action(api.payments.checkout.createEntryCheckout, {
    tournamentId,
  });
  const registrationId = (await player1.query(
    api.tournaments.registrations.getMyRegistration,
    { tournamentId },
  ))!._id;

  // The pass starts comping the event; two other badges take both seats.
  await organizer.mutation(api.conventions.ticketTypes.updateTicketType, {
    ticketTypeId: defaultTicketTypeId,
    name: "General admission",
    priceCents: 0,
    includedTournamentIds: [tournamentId],
  });
  for (const n of [2, 3]) {
    await insertPlayerUser(t, n);
    const player = t.withIdentity(playerIdentity(n));
    await player.mutation(
      api.conventions.registrations.registerSelfForConvention,
      { conventionId, ticketTypeId: defaultTicketTypeId },
    );
    await player.mutation(api.tournaments.registrations.registerSelf, {
      tournamentId,
    });
  }
  expect(
    (await t.run(async (ctx) => ctx.db.get("tournaments", tournamentId)))
      ?.confirmedRegistrationCount,
  ).toBe(2);

  await expect(
    player1.mutation(api.tournaments.registrations.registerSelf, {
      tournamentId,
    }),
  ).rejects.toThrow("Tournament is at capacity");
  const registration = await t.run(async (ctx) =>
    ctx.db.get("tournamentRegistrations", registrationId),
  );
  expect(registration).toMatchObject({ entryStatus: "pending" });
  const order = await t.run(async (ctx) =>
    ctx.db
      .query("paymentOrders")
      .withIndex("by_registrationId", (q) =>
        q.eq("registrationId", registrationId),
      )
      .first(),
  );
  expect(order?.status).toBe("awaiting_payment");
  expect(
    (await t.run(async (ctx) => ctx.db.get("tournaments", tournamentId)))
      ?.confirmedRegistrationCount,
  ).toBe(2);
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

test("the public pass listing keeps unpublished and detached child ids private", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const { conventionId, liveAt } = await seedUpcomingConvention(
    t,
    organizationId,
  );
  const organizer = t.withIdentity(organizerIdentity);
  const tournamentId = await organizer.mutation(
    api.conventions.events.createTournamentForConvention,
    {
      conventionId,
      name: "Unpublished side event",
      startDate: liveAt + DAY,
      playerCapacity: 8,
      format: "modern",
      phases: [{ phaseOrder: 1, phaseRoundMode: "dynamic" }],
    },
  );
  const ticketTypeId = await createTicketType(t, {
    conventionId,
    name: "VIP",
    priceCents: 0,
    includedTournamentIds: [tournamentId],
  });
  vi.setSystemTime(liveAt);
  const args = { conventionId, now: Date.now() };
  const checkListings = async () => {
    const managed = await organizer.query(
      api.conventions.ticketTypes.listTicketTypesForOrganizer,
      args,
    );
    expect(
      managed.find((row) => row._id === ticketTypeId)?.includedTournamentIds,
    ).toEqual([tournamentId]);
    const listing = await t.query(
      api.conventions.ticketTypes.listPublicTicketTypes,
      args,
    );
    const pass = listing.find((row) => row.ticketTypeId === ticketTypeId);
    expect(pass?.name).toBe("VIP");
    expect(pass).not.toHaveProperty("includedTournamentIds");
  };
  await checkListings();
  await organizer.mutation(api.conventions.events.detachTournament, {
    conventionId,
    tournamentId,
  });
  await checkListings();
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
