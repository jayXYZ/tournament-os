/// <reference types="vite/client" />
import type { TestConvex } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type schema from "./schema";
import {
  approveOrganization,
  organizerIdentity,
  playerIdentity,
  seedOrganizer,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";
import { seatsTaken } from "./model/seats";

// "Add guest" for a convention (CONTEXT.md "Enrollment"): an organizer gives
// a named Guest a confirmed badge on one ticket type. It keeps the ticket's
// own rules and both seat counters, and never bills anyone.

const transfers = vi.hoisted(() => vi.fn());
vi.mock("./stripe/config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./stripe/config")>()),
  requireStripeSecretKey: () => "rk_test_fake",
}));
vi.mock("./stripe/client", () => ({
  getStripeGateway: () => ({
    retrieveTransfersCapabilityStatus: async () => "active" as const,
    createTransfer: transfers,
  }),
}));

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2027, 7, 1, 16);
const START = NOW + 5 * DAY;
const END = START + 2 * DAY;

beforeEach(() => {
  transfers.mockClear();
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

type T = TestConvex<typeof schema>;

async function seed(
  t: T,
  options: {
    playerCapacity?: number;
    priceCents?: number;
    capacity?: number;
    saleStartDate?: number;
    saleEndDate?: number;
    publish?: boolean;
  } = {},
) {
  const { organizationId, userId } = await seedOrganizer(t);
  const organizer = t.withIdentity(organizerIdentity);
  await t.run(async (ctx) => {
    await ctx.db.insert("organizationStripeAccounts", {
      organizationId,
      stripeAccountId: "acct_test_ready",
      country: "us",
      transfersCapabilityStatus: "active",
      payoutsReady: true,
      lastSyncedAt: Date.now(),
      createdBy: userId,
      updatedAt: Date.now(),
    });
  });
  const conventionId: Id<"conventions"> = await organizer.mutation(
    api.conventions.lifecycle.createConvention,
    {
      organizationId,
      name: "Winter Gathering",
      startDate: START,
      endDate: END,
      playerCapacity: options.playerCapacity ?? 100,
    },
  );
  const [ticket] = await organizer.query(
    api.conventions.ticketTypes.listTicketTypesForOrganizer,
    { conventionId, now: Date.now() },
  );
  const ticketTypeId = ticket!._id;
  await organizer.mutation(api.conventions.ticketTypes.updateTicketType, {
    ticketTypeId,
    name: "Weekend badge",
    priceCents: options.priceCents ?? 0,
    capacity: options.capacity,
    saleStartDate: options.saleStartDate,
    saleEndDate: options.saleEndDate,
  });
  if (options.publish !== false) {
    await organizer.mutation(api.conventions.lifecycle.publishConvention, {
      conventionId,
    });
  }
  const add = (
    displayName: string,
    expectedFeeCents = options.priceCents ?? 0,
  ) =>
    organizer.mutation(api.conventions.registrations.addGuestBadge, {
      conventionId,
      ticketTypeId,
      displayName,
      expectedFeeCents,
    });
  return { organizationId, conventionId, ticketTypeId, organizer, add };
}

async function state(t: T, conventionId: Id<"conventions">) {
  return await t.run(async (ctx) => {
    const badges = await ctx.db
      .query("conventionRegistrations")
      .withIndex("by_conventionId_and_createdAt", (q) =>
        q.eq("conventionId", conventionId),
      )
      .take(20);
    return {
      confirmed: await seatsTaken(ctx, conventionId),
      typeConfirmed: await seatsTaken(
        ctx,
        (await ctx.db
          .query("conventionTicketTypes")
          .withIndex("by_conventionId_and_sortOrder", (q) =>
            q.eq("conventionId", conventionId),
          )
          .first())!._id,
      ),
      badges,
      guests: (await ctx.db.query("participants").take(20)).filter(
        (participant) => participant.userId === undefined,
      ),
      orders: await ctx.db.query("paymentOrders").take(5),
      refunds: await ctx.db.query("paymentRefunds").take(5),
      audit: (
        await ctx.db
          .query("conventionAuditEvents")
          .withIndex("by_conventionId", (q) =>
            q.eq("conventionId", conventionId),
          )
          .take(20)
      ).filter((row) => row.event.type.startsWith("badge_")),
    };
  });
}

test("a guest badge refuses an email address as the name", async () => {
  const t = createConvexTest();
  const { conventionId, add } = await seed(t);
  await expect(add("jordan@example.test")).rejects.toThrow(
    "Use a player name instead of an email address.",
  );
  expect(await state(t, conventionId)).toMatchObject({
    confirmed: 0,
    badges: [],
    guests: [],
  });
});

test("a named guest gets a confirmed, counted and journaled badge with no account or order", async () => {
  const t = createConvexTest();
  const { conventionId, ticketTypeId, organizer, add } = await seed(t);
  const usersBefore = await t.run((ctx) => ctx.db.query("users").take(10));

  const badgeId = await add("  Jordan Lee ");

  const after = await state(t, conventionId);
  expect(after).toMatchObject({
    confirmed: 1,
    typeConfirmed: 1,
    orders: [],
    badges: [
      {
        _id: badgeId,
        ticketTypeId,
        entryStatus: "confirmed",
        playerName: "Jordan Lee",
        organizerLabel: "Jordan Lee",
      },
    ],
    audit: [
      {
        actorRole: "organizer",
        event: {
          type: "badge_enrolled",
          player: { registrationId: badgeId, playerName: "Jordan Lee" },
          ticketTypeName: "Weekend badge",
        },
      },
    ],
  });
  expect(after.badges[0]).not.toHaveProperty("organizerSettledFeeCents");
  expect(after.audit[0]!.event).not.toHaveProperty("organizerSettledFeeCents");
  // Name only: nothing to claim, and no login created.
  expect(after.guests).toHaveLength(1);
  expect(after.guests[0]).toMatchObject({ displayName: "Jordan Lee" });
  expect(after.guests[0]).not.toHaveProperty("contactEmail");
  expect(await t.run((ctx) => ctx.db.query("users").take(10))).toEqual(
    usersBefore,
  );

  const { page } = await organizer.query(
    api.conventions.registrations.listBadgePage,
    { conventionId, paginationOpts: { cursor: null, numItems: 10 } },
  );
  expect(page).toMatchObject([
    {
      registration: { _id: badgeId },
      playerName: "Jordan Lee",
      isGuest: true,
      ticketTypeName: "Weekend badge",
      paymentStatus: null,
    },
  ]);
  expect(
    await organizer.query(api.conventions.registrations.searchBadges, {
      conventionId,
      search: "Jordan",
    }),
  ).toEqual(page);
});

test("repeating a name adds another guest, one badge each, and never touches an account's badge", async () => {
  const t = createConvexTest();
  const { conventionId, ticketTypeId, organizer, add } = await seed(t);
  const player = t.withIdentity(playerIdentity(1));
  const own = await player.mutation(
    api.conventions.registrations.registerSelfForConvention,
    { conventionId, ticketTypeId },
  );

  await add("Player 1");
  await add("Player 1");

  const after = await state(t, conventionId);
  expect(after).toMatchObject({ confirmed: 3, typeConfirmed: 3 });
  expect(new Set(after.badges.map((badge) => badge.participantId)).size).toBe(
    3,
  );
  expect(after.guests).toHaveLength(2);
  // Only the guest mark tells the organizer which badge is whose.
  const { page } = await organizer.query(
    api.conventions.registrations.listBadgePage,
    { conventionId, paginationOpts: { cursor: null, numItems: 10 } },
  );
  expect(
    page.filter((row) => !row.isGuest).map((row) => row.registration._id),
  ).toEqual([own]);
  // Signing in again claims neither guest: a name is no proof of identity.
  await player.mutation(api.users.upsertMe, {});
  expect(await state(t, conventionId)).toEqual(after);
  expect(
    await player.query(api.conventions.registrations.getMyBadge, {
      conventionId,
    }),
  ).toMatchObject({ _id: own });
});

test.each([
  ["the ticket's", { capacity: 1 }, /Weekend badge is sold out/],
  ["the convention's", { playerCapacity: 1 }, /badges are sold out/],
])(
  "two submissions for %s last seat admit one guest",
  async (_label, options, refusal) => {
    const t = createConvexTest();
    const { conventionId, organizer, add } = await seed(t, options);
    const results = await Promise.allSettled([
      add("Jordan Lee"),
      add("Jordan Lee"),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual([
      "fulfilled",
      "rejected",
    ]);
    await expect(add("Riley Park")).rejects.toThrow(refusal);
    const full = await state(t, conventionId);
    expect(full).toMatchObject({ confirmed: 1, typeConfirmed: 1 });
    expect(full.badges).toHaveLength(1);
    expect(full.guests).toHaveLength(1);
    expect(full.audit).toHaveLength(1);

    // Removing the guest gives back both seats, once.
    const registrationId = full.badges[0]!._id;
    await organizer.mutation(api.conventions.registrations.removeBadge, {
      registrationId,
    });
    await expect(
      organizer.mutation(api.conventions.registrations.removeBadge, {
        registrationId,
      }),
    ).rejects.toThrow("No active convention registration");
    expect(await state(t, conventionId)).toMatchObject({
      confirmed: 0,
      typeConfirmed: 0,
    });
    await add("Riley Park");
    expect(await state(t, conventionId)).toMatchObject({
      confirmed: 1,
      typeConfirmed: 1,
    });
  },
);

test("only the convention's organizing team can add a guest", async () => {
  const t = createConvexTest();
  const { organizationId, conventionId, ticketTypeId } = await seed(t);
  const args = {
    conventionId,
    ticketTypeId,
    displayName: "Jordan Lee",
    expectedFeeCents: 0,
  };
  const outsider = t.withIdentity(playerIdentity(1));
  // Even one who holds a badge, or organizes somewhere else.
  await outsider.mutation(
    api.conventions.registrations.registerSelfForConvention,
    { conventionId, ticketTypeId },
  );
  const { organizationId: otherOrganizationId } = await outsider.mutation(
    api.organizations.createOrganizerOrganization,
    { name: "Other Org" },
  );
  await approveOrganization(t, otherOrganizationId);
  const before = await state(t, conventionId);
  const { addGuestBadge } = api.conventions.registrations;
  await expect(t.mutation(addGuestBadge, args)).rejects.toThrow();
  await expect(outsider.mutation(addGuestBadge, args)).rejects.toThrow();

  // Nor can their own convention be used to reach this one's ticket.
  const foreignId = await outsider.mutation(
    api.conventions.lifecycle.createConvention,
    {
      organizationId: otherOrganizationId,
      name: "Elsewhere",
      startDate: START,
      endDate: END,
      playerCapacity: 10,
    },
  );
  await outsider.mutation(api.conventions.lifecycle.publishConvention, {
    conventionId: foreignId,
  });
  await expect(
    outsider.mutation(addGuestBadge, { ...args, conventionId: foreignId }),
  ).rejects.toThrow("different convention");
  expect(await state(t, conventionId)).toEqual(before);
  expect((await state(t, foreignId)).badges).toEqual([]);

  // Ordinary staff may, until their membership ends.
  const membershipId = await t.run(async (ctx) => {
    const user = (await ctx.db
      .query("users")
      .withIndex("by_tokenIdentifier", (q) =>
        q.eq("tokenIdentifier", playerIdentity(1).tokenIdentifier),
      )
      .unique())!;
    return await ctx.db.insert("organizationMemberships", {
      organizationId,
      userId: user._id,
      role: "staff",
      status: "active",
      updatedAt: Date.now(),
    });
  });
  await outsider.mutation(addGuestBadge, args);
  await t.run((ctx) => ctx.db.delete("organizationMemberships", membershipId));
  await expect(outsider.mutation(addGuestBadge, args)).rejects.toThrow();
  expect((await state(t, conventionId)).confirmed).toBe(before.confirmed + 1);
});

test.each([
  ["before publication", { publish: false }, "registration is not open"],
  ["before sales open", { saleStartDate: NOW + DAY }, "is not on sale"],
  ["after sales close", { saleEndDate: NOW - DAY }, "is not on sale"],
])("a guest cannot be added %s", async (_label, options, refusal) => {
  const t = createConvexTest();
  const { conventionId, add } = await seed(t, options);
  await expect(add("Jordan Lee")).rejects.toThrow(refusal);
  expect(await state(t, conventionId)).toMatchObject({
    confirmed: 0,
    typeConfirmed: 0,
    badges: [],
    guests: [],
    audit: [],
  });
});

test.each(["completeConvention", "cancelConvention"] as const)(
  "%s ends guest enrollment and removal, and keeps the badge on file",
  async (end) => {
    const t = createConvexTest();
    const { conventionId, organizer, add } = await seed(t);
    const registrationId = await add("Jordan Lee");
    await organizer.mutation(api.conventions.lifecycle[end], { conventionId });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    await expect(add("Riley Park")).rejects.toThrow("registration is not open");
    await expect(
      organizer.mutation(api.conventions.registrations.removeBadge, {
        registrationId,
      }),
    ).rejects.toThrow("already over");
    await expect(
      organizer.mutation(api.conventions.lifecycle.deleteConvention, {
        conventionId,
      }),
    ).rejects.toThrow("badge history");
    expect(await state(t, conventionId)).toMatchObject({
      confirmed: 1,
      badges: [{ _id: registrationId, entryStatus: "confirmed" }],
    });
  },
);

test("a guest needs a usable name", async () => {
  const t = createConvexTest();
  const { conventionId, add } = await seed(t);
  await expect(add("   ")).rejects.toThrow("Enter the player's name");
  await expect(add("x".repeat(81))).rejects.toThrow("80 characters or fewer");
  expect((await state(t, conventionId)).guests).toEqual([]);
});

test("a paid ticket's fee is reviewed, recorded and left to the organizer through removal", async () => {
  const t = createConvexTest();
  const { conventionId, ticketTypeId, organizer, add } = await seed(t, {
    priceCents: 2000,
  });
  // The price the organizer saw has to be the price they answer for.
  for (const stale of [0, 1500]) {
    await expect(add("Jordan Lee", stale)).rejects.toThrow("price of Weekend");
  }
  expect((await state(t, conventionId)).guests).toEqual([]);

  const badgeId = await add("Jordan Lee");
  // No order references the ticket, so its price stays editable; the
  // guest's record keeps the fee as it stood.
  await organizer.mutation(api.conventions.ticketTypes.updateTicketType, {
    ticketTypeId,
    name: "Weekend pass",
    priceCents: 3000,
  });
  const { page } = await organizer.query(
    api.conventions.registrations.listBadgePage,
    { conventionId, paginationOpts: { cursor: null, numItems: 10 } },
  );
  expect(page).toMatchObject([
    {
      registration: { _id: badgeId, organizerSettledFeeCents: 2000 },
      paymentStatus: null,
    },
  ]);

  await organizer.mutation(api.conventions.registrations.removeBadge, {
    registrationId: badgeId,
  });
  await organizer.mutation(api.conventions.lifecycle.completeConvention, {
    conventionId,
  });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(await state(t, conventionId)).toMatchObject({
    confirmed: 0,
    typeConfirmed: 0,
    orders: [],
    refunds: [],
    badges: [{ entryStatus: "cancelled", organizerSettledFeeCents: 2000 }],
    audit: [
      {
        event: {
          type: "badge_enrolled",
          ticketTypeName: "Weekend badge",
          organizerSettledFeeCents: 2000,
        },
      },
      { actorRole: "organizer", event: { type: "badge_removed" } },
    ],
  });
  // Completion pays out nothing for it.
  expect(
    await t.run((ctx) => ctx.db.query("eventPayouts").take(5)),
  ).toMatchObject([{ totalEntryCents: 0, netCents: 0 }]);
  expect(transfers).not.toHaveBeenCalled();
});

test("a convention that approves badges confirms a guest, who is removed rather than reviewed", async () => {
  const t = createConvexTest();
  const { conventionId, organizer, add } = await seed(t, { priceCents: 2000 });
  await organizer.mutation(api.conventions.lifecycle.updateConventionSetup, {
    conventionId,
    registrationRequiresApproval: true,
  });
  const registrationId = await add("Gail Guest");
  const roster = async () =>
    (
      await organizer.query(api.conventions.registrations.listBadgePage, {
        conventionId,
        paginationOpts: { numItems: 10, cursor: null },
      })
    ).page[0]!;
  const noReview = {
    approveEffect: null,
    approveSoldOut: false,
    rejectEffect: null,
    waitlistEffect: null,
  };
  const reject = async () =>
    organizer.mutation(api.conventions.badgeReview.rejectBadge, {
      registrationId,
      expectedRevision: (await roster()).registration.admissionRevision,
    });
  expect(await roster()).toMatchObject({
    ...noReview,
    isGuest: true,
    registration: { entryStatus: "confirmed" },
  });
  await expect(reject()).rejects.toThrow("cannot be rejected");
  expect(await state(t, conventionId)).toMatchObject({
    confirmed: 1,
    typeConfirmed: 1,
  });

  await organizer.mutation(api.conventions.registrations.removeBadge, {
    registrationId,
    expectedRevision: (await roster()).registration.admissionRevision,
  });
  expect(await roster()).toMatchObject({
    ...noReview,
    registration: { entryStatus: "cancelled" },
  });
  await expect(reject()).rejects.toThrow("cannot be rejected");
  expect(await state(t, conventionId)).toMatchObject({
    confirmed: 0,
    typeConfirmed: 0,
    orders: [],
  });
});

test("a private convention admits a guest without exposing them or entering a child event", async () => {
  const t = createConvexTest();
  const { conventionId, organizer, add } = await seed(t);
  await organizer.mutation(
    api.conventions.lifecycle.updateConventionVisibility,
    { conventionId, visibility: "private" },
  );
  const tournamentId = await organizer.mutation(
    api.conventions.events.createTournamentForConvention,
    {
      conventionId,
      name: "Main Event",
      startDate: START,
      playerCapacity: 8,
      format: "modern",
      phases: [{ phaseOrder: 1, phaseRoundMode: "dynamic" }],
    },
  );
  await add("Jordan Lee");

  expect(
    await t.run((ctx) =>
      ctx.db
        .query("tournamentRegistrations")
        .withIndex("by_tournamentId_and_participantId", (q) =>
          q.eq("tournamentId", tournamentId),
        )
        .take(5),
    ),
  ).toEqual([]);
  const { publicCode } = (await t.run((ctx) =>
    ctx.db.get("conventions", conventionId),
  ))!;
  const outsider = t.withIdentity(playerIdentity(1));
  for (const viewer of [t, outsider]) {
    expect(
      await viewer.query(api.conventions.lifecycle.getPublicConvention, {
        publicCode,
      }),
    ).toBeNull();
    await expect(
      viewer.query(api.conventions.registrations.listBadgePage, {
        conventionId,
        paginationOpts: { cursor: null, numItems: 10 },
      }),
    ).rejects.toThrow();
  }
  await organizer.mutation(
    api.conventions.lifecycle.updateConventionVisibility,
    { conventionId, visibility: "public" },
  );
  const page = await t.query(api.conventions.lifecycle.getPublicConvention, {
    publicCode,
  });
  expect(page).toMatchObject({ registeredCount: 1 });
  expect(JSON.stringify(page)).not.toContain("Jordan");
});

test("deleting a test convention takes its guests' names with it and keeps account participants", async () => {
  const t = createConvexTest();
  const { conventionId, ticketTypeId, organizer, add } = await seed(t);
  await t
    .withIdentity(playerIdentity(1))
    .mutation(api.conventions.registrations.registerSelfForConvention, {
      conventionId,
      ticketTypeId,
    });
  await add("Jordan Lee");
  await organizer.mutation(api.conventions.registrations.removeBadge, {
    registrationId: await add("Riley Park"),
  });
  await organizer.mutation(api.conventions.lifecycle.updateConventionDetails, {
    conventionId,
    detailsMarkdown: "Doors at ten.",
  });
  await t.run((ctx) =>
    ctx.db.patch("conventions", conventionId, { isTestEvent: true }),
  );
  await organizer.mutation(api.conventions.lifecycle.deleteConvention, {
    conventionId,
  });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  await t.run(async (ctx) => {
    expect(await ctx.db.get("conventions", conventionId)).toBeNull();
    for (const table of [
      "conventionRegistrations",
      "conventionTicketTypes",
      "seatCounts",
      "eventDetails",
    ] as const)
      expect(await ctx.db.query(table).take(5)).toEqual([]);
    const participants = await ctx.db.query("participants").take(5);
    expect(participants).toHaveLength(1);
    expect(participants[0]!.userId).toBeDefined();
  });
});
