/// <reference types="vite/client" />
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { TestConvex } from "convex-test";

import { api, internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import type schema from "./schema";
import {
  organizerIdentity,
  playerIdentity,
  rawSeed,
  seedOrganizer,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

// Badge approval and waitlisting (model/badgeReview.ts), free and paid:
// who may decide, what a decision does to capacity, entitlements and money,
// and which late or stale actions are refused. Stripe is mocked, and the
// webhook handlers run directly.

const stripe = vi.hoisted(() => ({
  sessions: 0,
  expired: [] as Array<string>,
  refunds: [] as Array<{ chargeId: string; amountCents: number }>,
}));

vi.mock("./stripe/config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./stripe/config")>()),
  requireStripeSecretKey: () => "rk_test_fake",
  requireWebAppOrigin: () => "https://app.test",
  isStripeConfigured: () => true,
}));

vi.mock("./stripe/client", () => ({
  getStripeGateway: () => ({
    createCheckoutSession: async () => {
      const sessionId = `cs_test_${++stripe.sessions}`;
      return { sessionId, url: `https://checkout.stripe.test/${sessionId}` };
    },
    expireCheckoutSession: async ({ sessionId }: { sessionId: string }) => {
      stripe.expired.push(sessionId);
    },
    retrieveCheckoutSessionStatus: async () => "expired",
    createRefund: async (args: { chargeId: string; amountCents: number }) => {
      stripe.refunds.push(args);
      return {
        stripeRefundId: `re_test_${stripe.refunds.length}`,
        status: "succeeded" as const,
      };
    },
    findRefundForRow: async () => null,
    retrieveTransfersCapabilityStatus: async () => "active",
    createTransfer: async () => ({ stripeTransferId: "tr_test" }),
  }),
}));

const START = Date.UTC(2027, 7, 6, 16, 0, 0);
const END = Date.UTC(2027, 7, 8, 23, 0, 0);
const DAY = 86_400_000;

beforeEach(() => {
  stripe.sessions = 0;
  stripe.expired = [];
  stripe.refunds = [];
  vi.useFakeTimers();
  vi.setSystemTime(START - 30 * DAY);
});
afterEach(() => vi.useRealTimers());

const { badgeReview, invites, lifecycle, registrations, ticketTypes } =
  api.conventions;
type T = TestConvex<typeof schema>;
type Review = "approveBadge" | "rejectBadge" | "waitlistBadge";

async function setup(
  options: {
    price?: number;
    capacity?: number;
    ticketCapacity?: number;
    review?: boolean;
  } = {},
) {
  const t = createConvexTest();
  const { organizationId, userId } = await seedOrganizer(t);
  const organizer = t.withIdentity(organizerIdentity);
  await rawSeed(
    t,
    "Payout readiness is synced from Stripe, and players sign in elsewhere",
    async (ctx) => {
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
      for (const n of [1, 2, 3])
        await ctx.db.insert("users", {
          tokenIdentifier: playerIdentity(n).tokenIdentifier,
          publicCode: 100 + n,
          email: playerIdentity(n).email,
          name: playerIdentity(n).name,
          updatedAt: Date.now(),
        });
    },
  );
  const conventionId = await organizer.mutation(lifecycle.createConvention, {
    organizationId,
    name: "Reviewed Gathering",
    startDate: START,
    endDate: END,
    playerCapacity: options.capacity ?? 50,
  });
  const [ticket] = await organizer.query(
    ticketTypes.listTicketTypesForOrganizer,
    { conventionId, now: Date.now() },
  );
  const ticketTypeId = ticket!._id;
  await organizer.mutation(ticketTypes.updateTicketType, {
    ticketTypeId,
    name: "Weekend",
    priceCents: options.price ?? 0,
    capacity: options.ticketCapacity,
  });
  if (options.review !== false)
    await organizer.mutation(lifecycle.updateConventionSetup, {
      conventionId,
      registrationRequiresApproval: true,
    });
  await organizer.mutation(lifecycle.publishConvention, { conventionId });

  const player = (n: number) => t.withIdentity(playerIdentity(n));
  const mine = (n: number) =>
    player(n).query(registrations.getMyBadge, { conventionId });
  const badge = async (n: number) => {
    const found = await mine(n);
    if (!found) throw new Error("No badge");
    return found;
  };
  return {
    t,
    organizationId,
    organizer,
    conventionId,
    ticketTypeId,
    player,
    mine,
    badge,
    apply: async (n: number, type = ticketTypeId) =>
      player(n).mutation(registrations.registerSelfForConvention, {
        conventionId,
        ticketTypeId: type,
        expectedRevision: (await mine(n))?.admissionRevision,
      }),
    withdraw: async (n: number) =>
      player(n).mutation(registrations.cancelMyBadge, {
        conventionId,
        expectedRevision: (await mine(n))?.admissionRevision,
      }),
    decide: async (n: number, verb: Review) => {
      const { _id, admissionRevision } = await badge(n);
      return await organizer.mutation(badgeReview[verb], {
        registrationId: _id,
        expectedRevision: admissionRevision,
      });
    },
    checkout: async (n: number, type = ticketTypeId) =>
      player(n).action(api.payments.checkout.createBadgeCheckout, {
        conventionId,
        ticketTypeId: type,
        expectedRevision: (await mine(n))?.admissionRevision,
      }),
    orders: async (n: number) => {
      const { _id } = await badge(n);
      return await t.run((ctx) =>
        ctx.db
          .query("paymentOrders")
          .withIndex("by_registrationId", (q) => q.eq("registrationId", _id))
          .collect(),
      );
    },
    counts: async () => {
      const [convention, type] = await t.run((ctx) =>
        Promise.all([
          ctx.db.get("conventions", conventionId),
          ctx.db.get("conventionTicketTypes", ticketTypeId),
        ]),
      );
      return [convention!.confirmedRegistrationCount, type!.confirmedCount];
    },
    roster: async (filter?: Doc<"conventionRegistrations">["entryStatus"]) =>
      (
        await organizer.query(registrations.listBadgePage, {
          conventionId,
          filter: filter === "pending" ? "awaiting_review" : filter,
          paginationOpts: { numItems: 10, cursor: null },
        })
      ).page,
    events: async () =>
      (
        await organizer.query(api.conventions.auditLog.listAuditEvents, {
          conventionId,
          paginationOpts: { numItems: 50, cursor: null },
        })
      ).page
        .map((row) => row.event.type)
        .reverse(),
  };
}

async function pay(t: T, order: Doc<"paymentOrders">, suffix: string) {
  await t.mutation(internal.payments.webhooks.handleCheckoutCompleted, {
    stripeEventId: `evt_${suffix}`,
    orderId: order._id,
    sessionId: order.stripeCheckoutSessionId!,
    stripePaymentIntentId: `pi_${suffix}`,
    stripeChargeId: `ch_${suffix}`,
  });
}
const drain = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

test("a free application takes no seat until an organizer approves it", async () => {
  const c = await setup();
  await c.apply(1);
  expect(await c.badge(1)).toMatchObject({
    entryStatus: "pending",
    awaitingReview: true,
  });
  expect(await c.counts()).toEqual([0, 0]);
  expect(await c.orders(1)).toEqual([]);
  expect(await c.roster("pending")).toMatchObject([
    {
      approveEffect: "pending",
      rejectEffect: "decline",
      waitlistEffect: "waitlist",
      paymentStatus: null,
    },
  ]);
  const count = () =>
    c.organizer.query(badgeReview.getPendingReviewCount, {
      conventionId: c.conventionId,
    });
  expect(await count()).toEqual({ count: 1, capped: false });

  await c.decide(1, "waitlistBadge");
  expect(await c.badge(1)).not.toHaveProperty("awaitingReview");
  expect(await count()).toEqual({ count: 0, capped: false });
  expect(await c.roster("waitlisted")).toMatchObject([
    { approveEffect: "waitlisted", rejectEffect: "decline" },
  ]);
  expect(await c.counts()).toEqual([0, 0]);

  await c.decide(1, "approveBadge");
  expect((await c.badge(1)).entryStatus).toBe("confirmed");
  expect(await c.counts()).toEqual([1, 1]);
  expect(await c.orders(1)).toEqual([]);
  expect(await c.events()).toEqual([
    "convention_published",
    "badge_requested",
    "badge_waitlisted",
    "badge_approved",
  ]);
  const { _id } = await c.badge(1);
  const facts = await c.t.run((ctx) =>
    ctx.db
      .query("domainEvents")
      .withIndex("by_stream_and_version", (q) => q.eq("stream", _id))
      .collect(),
  );
  expect(facts.map(({ fact }) => fact.kind)).toEqual([
    "applied",
    "waitlisted",
    "approved",
    "confirmed",
  ]);
});

test("direct badge sales are unchanged and offer no review actions", async () => {
  const c = await setup({ review: false });
  await c.apply(1);
  expect(await c.badge(1)).toMatchObject({ entryStatus: "confirmed" });
  expect(await c.badge(1)).not.toHaveProperty("admissionRevision");
  expect(await c.roster()).toMatchObject([
    { approveEffect: null, rejectEffect: null, waitlistEffect: null },
  ]);
  for (const verb of ["approveBadge", "rejectBadge", "waitlistBadge"] as const)
    await expect(c.decide(1, verb)).rejects.toThrow("current state");
  await c.withdraw(1);
  await expect(c.decide(1, "rejectBadge")).rejects.toThrow("current state");
  await c.apply(1);
  expect(await c.counts()).toEqual([1, 1]);
});

test("a direct checkout in flight cannot be waitlisted or rejected", async () => {
  const c = await setup({ review: false, price: 2000 });
  await c.checkout(1);
  expect(await c.roster()).toMatchObject([
    { approveEffect: null, rejectEffect: null, waitlistEffect: null },
  ]);
  for (const verb of ["approveBadge", "rejectBadge", "waitlistBadge"] as const)
    await expect(c.decide(1, verb)).rejects.toThrow("current state");
  // Turning review on leaves the purchase to finish on its own terms.
  await c.organizer.mutation(lifecycle.updateConventionSetup, {
    conventionId: c.conventionId,
    registrationRequiresApproval: true,
  });
  await c.checkout(1);
  await pay(c.t, (await c.orders(1))[0]!, "direct");
  expect((await c.badge(1)).entryStatus).toBe("confirmed");
});

test.each([
  ["rejectBadge", false],
  ["waitlistBadge", false],
  ["rejectBadge", true],
] as const)(
  "%s on a direct checkout cannot land once its payment confirms the badge (review off meanwhile: %s)",
  async (verb, toggled) => {
    const c = await setup({ review: false, price: 2000 });
    await c.checkout(1);
    const review = (registrationRequiresApproval: boolean) =>
      c.organizer.mutation(lifecycle.updateConventionSetup, {
        conventionId: c.conventionId,
        registrationRequiresApproval,
      });
    await review(true);
    const seen = await c.badge(1);
    expect((await c.roster())[0]?.rejectEffect).toBe("decline");
    if (toggled) await review(false);
    await pay(c.t, (await c.orders(1))[0]!, "direct");
    if (toggled) await review(true);
    await expect(
      c.organizer.mutation(badgeReview[verb], {
        registrationId: seen._id,
        expectedRevision: seen.admissionRevision,
      }),
    ).rejects.toThrow("Registration changed");
    await drain(c.t);
    expect((await c.badge(1)).entryStatus).toBe("confirmed");
    expect(stripe.refunds).toEqual([]);
  },
);

test("only active members of the organization can review badges", async () => {
  const c = await setup();
  await c.apply(1);
  // Always the current revision, so only the missing access can refuse it.
  const args = async () => {
    const { _id, admissionRevision } = await c.badge(1);
    return { registrationId: _id, expectedRevision: admissionRevision };
  };
  const { conventionId } = c;
  const paginationOpts = { numItems: 10, cursor: null };
  const refused = async (viewer: T | ReturnType<T["withIdentity"]>) => {
    for (const verb of [
      "approveBadge",
      "rejectBadge",
      "waitlistBadge",
    ] as const)
      await expect(
        viewer.mutation(badgeReview[verb], await args()),
      ).rejects.toThrow();
    await expect(
      viewer.query(badgeReview.getPendingReviewCount, { conventionId }),
    ).rejects.toThrow();
    await expect(
      viewer.query(registrations.listBadgePage, {
        conventionId,
        filter: "awaiting_review",
        paginationOpts,
      }),
    ).rejects.toThrow();
    await expect(
      viewer.mutation(lifecycle.updateConventionSetup, {
        conventionId,
        registrationRequiresApproval: false,
      }),
    ).rejects.toThrow();
  };
  await refused(c.t);
  // The applicant, and an owner of a different organization.
  await refused(c.player(1));
  await c.player(3).mutation(api.organizations.createOrganizerOrganization, {
    name: "Elsewhere",
  });
  await refused(c.player(3));

  // Staff decide too, until they lose access.
  await c.organizer.mutation(api.organizations.inviteMember, {
    organizationId: c.organizationId,
    role: "staff",
    email: playerIdentity(2).email,
  });
  await c.player(2).mutation(api.users.upsertMe, {});
  await c.player(2).mutation(badgeReview.waitlistBadge, await args());
  const { membership } = await c
    .player(2)
    .query(api.organizations.getById, { organizationId: c.organizationId });
  await rawSeed(c.t, "Removed member", (ctx) =>
    ctx.db.patch("organizationMemberships", membership._id, {
      status: "inactive",
    }),
  );
  await refused(c.player(2));
  expect((await c.badge(1)).entryStatus).toBe("waitlisted");
});

test("a pending or waitlisted badge gives no entry to child events", async () => {
  const c = await setup();
  await c.organizer.mutation(lifecycle.updateConventionSetup, {
    conventionId: c.conventionId,
    badgeRequiredForChildEvents: true,
  });
  const tournamentId = await c.organizer.mutation(
    api.conventions.events.createTournamentForConvention,
    {
      conventionId: c.conventionId,
      name: "Gated Main Event",
      startDate: START + 3_600_000,
      playerCapacity: 64,
      format: "standard",
      decklistRequired: false,
      phases: [{ phaseOrder: 1, phaseRoundMode: "dynamic" }],
    },
  );
  await c.organizer.mutation(api.tournaments.lifecycle.publishTournament, {
    tournamentId,
  });
  const enter = () =>
    c.player(1).mutation(api.tournaments.registrations.registerSelf, {
      tournamentId,
    });
  await c.apply(1);
  await expect(enter()).rejects.toThrow("requires a Reviewed Gathering badge");
  await c.decide(1, "waitlistBadge");
  await expect(enter()).rejects.toThrow("requires a Reviewed Gathering badge");
  await c.decide(1, "approveBadge");
  const entry = await enter();
  // Rejecting the badge later never takes the event entry away.
  await c.decide(1, "rejectBadge");
  expect(
    (await c.t.run((ctx) => ctx.db.get("tournamentRegistrations", entry)))
      ?.entryStatus,
  ).toBe("confirmed");
});

test("a private convention takes no first application, and an applicant keeps access", async () => {
  const c = await setup();
  await c.apply(1);
  await c.withdraw(1);
  await c.organizer.mutation(lifecycle.updateConventionVisibility, {
    conventionId: c.conventionId,
    visibility: "private",
  });
  const { publicCode } = (await c.t.run((ctx) =>
    ctx.db.get("conventions", c.conventionId),
  ))!;
  const page = (n: number) =>
    c.player(n).query(lifecycle.getPublicConvention, { publicCode });
  await expect(c.apply(2)).rejects.toThrow("not open");
  expect(await c.mine(2)).toBeNull();
  expect(await page(2)).toBeNull();
  await c.apply(1);
  await c.decide(1, "rejectBadge");
  expect((await page(1))?.convention.registrationRequiresApproval).toBe(true);
  await expect(c.apply(1)).rejects.toThrow("declined");
});

test("an invite link files a first request, and grants no more than that", async () => {
  const c = await setup({ price: 2000 });
  const { conventionId, ticketTypeId } = c;
  await c.organizer.mutation(lifecycle.updateConventionVisibility, {
    conventionId,
    visibility: "private",
  });
  const inviteCode = await c.organizer.mutation(invites.createInviteLink, {
    conventionId,
  });
  const args = { conventionId, ticketTypeId, inviteCode };
  await expect(
    c.player(1).action(api.payments.checkout.createBadgeCheckout, args),
  ).rejects.toThrow("request one before paying");
  await c.player(1).mutation(registrations.registerSelfForConvention, args);
  expect(await c.badge(1)).toMatchObject({
    entryStatus: "pending",
    awaitingReview: true,
  });

  // The request stands without the link, through approval and payment.
  await c.organizer.mutation(invites.disableInviteLink, { conventionId });
  await c.decide(1, "approveBadge");
  await c.checkout(1);
  expect(stripe.sessions).toBe(1);

  // A live link does not reopen the door to someone rejected.
  await c.decide(1, "rejectBadge");
  const reissued = await c.organizer.mutation(invites.createInviteLink, {
    conventionId,
  });
  await expect(
    c.player(1).mutation(registrations.registerSelfForConvention, {
      ...args,
      inviteCode: reissued,
      expectedRevision: (await c.badge(1)).admissionRevision,
    }),
  ).rejects.toThrow("declined");
});

test("rejection declines, removes or bars, and only an approval reverses it", async () => {
  const c = await setup();
  await c.apply(1);
  await c.decide(1, "rejectBadge");
  await expect(c.apply(1)).rejects.toThrow("declined");
  await expect(c.withdraw(1)).rejects.toThrow("No active");
  await expect(c.decide(1, "rejectBadge")).rejects.toThrow("current state");
  await expect(c.decide(1, "waitlistBadge")).rejects.toThrow("current state");

  await c.decide(1, "approveBadge");
  expect(await c.counts()).toEqual([1, 1]);
  await c.decide(1, "rejectBadge");
  expect(await c.counts()).toEqual([0, 0]);

  await c.apply(2);
  await c.withdraw(2);
  expect((await c.roster("cancelled"))[0]?.rejectEffect).toBe("bar");
  await c.decide(2, "rejectBadge");
  await expect(c.apply(2)).rejects.toThrow("declined");
});

test("players can withdraw while pending or waitlisted and apply again for another ticket", async () => {
  const c = await setup();
  const saturday = await c.organizer.mutation(ticketTypes.createTicketType, {
    conventionId: c.conventionId,
    name: "Saturday",
    priceCents: 0,
  });
  const id = await c.apply(1);
  await expect(c.apply(1, saturday)).rejects.toThrow("waiting");
  await expect(
    c.organizer.mutation(registrations.removeBadge, {
      registrationId: id,
      expectedRevision: (await c.badge(1)).admissionRevision,
    }),
  ).rejects.toThrow("reject this request");
  await c.withdraw(1);
  expect(await c.badge(1)).toMatchObject({ entryStatus: "cancelled" });
  expect(await c.apply(1, saturday)).toBe(id);
  await c.decide(1, "waitlistBadge");
  await expect(c.apply(1)).rejects.toThrow("waitlist");
  await c.withdraw(1);
  expect(await c.apply(1)).toBe(id);
  expect(await c.counts()).toEqual([0, 0]);
});

test("a stale decision or withdrawal cannot land on a newer filing", async () => {
  const c = await setup();
  await c.apply(1);
  const seen = await c.badge(1);
  const stale = {
    registrationId: seen._id,
    expectedRevision: seen.admissionRevision,
  };
  await c.withdraw(1);
  await c.apply(1);
  for (const verb of ["approveBadge", "rejectBadge", "waitlistBadge"] as const)
    for (const args of [stale, { registrationId: seen._id }])
      await expect(
        c.organizer.mutation(badgeReview[verb], args),
      ).rejects.toThrow("Registration changed");
  expect(await c.badge(1)).toMatchObject({ awaitingReview: true });

  // "Withdraw application" was on screen when the approval landed.
  const before = await c.badge(1);
  await c.decide(1, "approveBadge");
  for (const expectedRevision of [before.admissionRevision, undefined])
    await expect(
      c.player(1).mutation(registrations.cancelMyBadge, {
        conventionId: c.conventionId,
        expectedRevision,
      }),
    ).rejects.toThrow("Registration changed");
  expect((await c.badge(1)).entryStatus).toBe("confirmed");

  // An old "Remove" must not take out a badge approved again since.
  const held = await c.badge(1);
  await c.withdraw(1);
  await c.apply(1);
  await c.decide(1, "approveBadge");
  await expect(
    c.organizer.mutation(registrations.removeBadge, {
      registrationId: held._id,
      expectedRevision: held.admissionRevision,
    }),
  ).rejects.toThrow("Registration changed");

  // An old "Request a badge" must not refile after a withdrawal.
  await c.withdraw(1);
  await expect(
    c.player(1).mutation(registrations.registerSelfForConvention, {
      conventionId: c.conventionId,
      ticketTypeId: c.ticketTypeId,
    }),
  ).rejects.toThrow("Registration changed");
});

test.each([
  ["convention", { capacity: 1 }, "sold out"],
  ["ticket", { ticketCapacity: 1 }, "Weekend is sold out"],
] as const)(
  "approvals cannot exceed the %s capacity, and a freed badge can be promoted",
  async (_, options, message) => {
    const c = await setup(options);
    await c.apply(1);
    await c.apply(2);
    await c.decide(1, "approveBadge");
    await expect(c.decide(2, "approveBadge")).rejects.toThrow(message);
    // As for a full tournament, no new applications while sold out.
    await expect(c.apply(3)).rejects.toThrow(message);
    expect(await c.roster("pending")).toMatchObject([
      {
        approveEffect: null,
        approveSoldOut: true,
        rejectEffect: "decline",
        waitlistEffect: "waitlist",
      },
    ]);
    await c.decide(2, "waitlistBadge");
    await expect(c.decide(2, "approveBadge")).rejects.toThrow(message);
    await c.withdraw(1);
    expect((await c.badge(2)).entryStatus).toBe("waitlisted");
    await c.decide(2, "approveBadge");
    expect(await c.counts()).toEqual([1, 1]);
  },
);

test("the sale window covers applying, approving and paying", async () => {
  const c = await setup({ price: 2000 });
  const sale = (saleEndDate: number) =>
    c.organizer.mutation(ticketTypes.updateTicketType, {
      ticketTypeId: c.ticketTypeId,
      name: "Weekend",
      priceCents: 2000,
      saleEndDate,
    });
  await c.apply(1);
  await c.apply(2);
  await c.decide(2, "approveBadge");
  await sale(Date.now() - 1);
  await expect(c.apply(3)).rejects.toThrow("not on sale");
  await expect(c.decide(1, "approveBadge")).rejects.toThrow("not on sale");
  await expect(c.checkout(2)).rejects.toThrow("not on sale");
  expect(await c.orders(1)).toEqual([]);
  // Declining and waitlisting need no sale.
  await c.decide(1, "waitlistBadge");
  await sale(Date.now() + DAY);
  await c.decide(1, "approveBadge");
  await c.checkout(2);
  // A payment begun in the window still seats after it closes.
  vi.setSystemTime(Date.now() + 2 * DAY);
  await pay(c.t, (await c.orders(2))[0]!, "late_window");
  expect((await c.badge(2)).entryStatus).toBe("confirmed");
});

test("a paid application owes nothing until approval, and only the webhook confirms it", async () => {
  const c = await setup({ price: 2000 });
  await expect(c.checkout(1)).rejects.toThrow("request one before paying");
  expect(await c.mine(1)).toBeNull();
  await c.apply(1);
  await expect(c.checkout(1)).rejects.toThrow("waiting for the organizer");
  expect(await c.orders(1)).toEqual([]);

  await c.decide(1, "approveBadge");
  expect(await c.badge(1)).toMatchObject({ entryStatus: "pending" });
  expect(await c.badge(1)).not.toHaveProperty("awaitingReview");
  expect(await c.counts()).toEqual([0, 0]);
  expect(await c.orders(1)).toMatchObject([
    {
      purpose: "post_approval",
      status: "requires_payment",
      ticketTypeId: c.ticketTypeId,
    },
  ]);
  // Approving again is refused rather than minting a second order.
  await expect(c.decide(1, "approveBadge")).rejects.toThrow("current state");

  await c.checkout(1);
  const [order] = await c.orders(1);
  // An abandoned session leaves the approval payable.
  await c.t.mutation(internal.payments.webhooks.handleCheckoutExpired, {
    stripeEventId: "evt_expired",
    orderId: order!._id,
    sessionId: order!.stripeCheckoutSessionId!,
  });
  expect((await c.badge(1)).entryStatus).toBe("pending");
  await c.checkout(1);
  const orders = await c.orders(1);
  expect(orders).toHaveLength(1);
  await pay(c.t, orders[0]!, "approved");
  expect((await c.badge(1)).entryStatus).toBe("confirmed");
  expect(await c.counts()).toEqual([1, 1]);
  expect(await c.events()).toEqual([
    "convention_published",
    "badge_requested",
    "badge_approved",
    "payment_requested",
    "payment_expired",
    "payment_completed",
    "badge_registered",
  ]);

  // An organizer's rejection returns the whole payment.
  await c.decide(1, "rejectBadge");
  await drain(c.t);
  expect(stripe.refunds).toMatchObject([
    {
      chargeId: "ch_approved",
      amountCents: orders[0]!.amountBreakdown.totalCents,
    },
  ]);
  expect(await c.counts()).toEqual([0, 0]);
});

test("an old payment button cannot replace a later approval's checkout or buy a new badge", async () => {
  const c = await setup({ price: 2000 });
  await c.apply(1);
  await c.decide(1, "approveBadge");
  const old = await c.badge(1);
  const stale = () =>
    c.player(1).action(api.payments.checkout.createBadgeCheckout, {
      conventionId: c.conventionId,
      ticketTypeId: c.ticketTypeId,
      expectedRevision: old.admissionRevision,
    });
  await c.decide(1, "waitlistBadge");
  await c.decide(1, "approveBadge");
  await c.checkout(1);
  const before = await c.orders(1);
  await expect(stale()).rejects.toThrow("Registration changed");
  expect(await c.orders(1)).toEqual(before);

  await c.withdraw(1);
  await c.organizer.mutation(lifecycle.updateConventionSetup, {
    conventionId: c.conventionId,
    registrationRequiresApproval: false,
  });
  await expect(stale()).rejects.toThrow("Registration changed");
  expect((await c.badge(1)).entryStatus).toBe("cancelled");
  expect(await c.orders(1)).toHaveLength(2);
});

test("an earlier badge's kept payment never reads as this badge's, and rejection refunds it", async () => {
  const c = await setup({ price: 2000 });
  const free = await c.organizer.mutation(ticketTypes.createTicketType, {
    conventionId: c.conventionId,
    name: "Volunteer",
    priceCents: 0,
  });
  await c.apply(1);
  await c.decide(1, "approveBadge");
  await c.checkout(1);
  await pay(c.t, (await c.orders(1))[0]!, "kept");
  vi.setSystemTime(START + 60_000);
  const { _id, admissionRevision } = await c.badge(1);
  const [paid] = await c.orders(1);
  await c.player(1).mutation(registrations.cancelMyBadge, {
    conventionId: c.conventionId,
    expectedRevision: admissionRevision,
    expectedCancellation: { orderId: paid!._id, outcome: "no_refund" },
  });
  await c.apply(1, free);
  const shown = async () => {
    const [row] = await c.roster();
    expect(row?.registration._id).toBe(_id);
    return [row?.registration.entryStatus, row?.paymentStatus];
  };
  expect(await shown()).toEqual(["pending", null]);
  await c.decide(1, "waitlistBadge");
  expect(await shown()).toEqual(["waitlisted", null]);
  await c.decide(1, "approveBadge");
  expect(await shown()).toEqual(["confirmed", null]);
  await c.withdraw(1);
  await c.apply(1);
  await c.decide(1, "approveBadge");
  expect(await shown()).toEqual(["pending", "requires_payment"]);
  await drain(c.t);
  expect(stripe.refunds).toEqual([]);
  await c.decide(1, "rejectBadge");
  await drain(c.t);
  expect(stripe.refunds).toMatchObject([
    { chargeId: "ch_kept", amountCents: paid!.amountBreakdown.totalCents },
  ]);
  expect(await c.counts()).toEqual([0, 0]);
});

test("an approval covers one ticket", async () => {
  const c = await setup({ price: 2000 });
  const vip = await c.organizer.mutation(ticketTypes.createTicketType, {
    conventionId: c.conventionId,
    name: "VIP",
    priceCents: 9000,
  });
  await c.apply(1);
  await c.decide(1, "approveBadge");
  await expect(c.checkout(1, vip)).rejects.toThrow("different ticket");
  expect(await c.orders(1)).toMatchObject([{ status: "requires_payment" }]);
  expect((await c.badge(1)).ticketTypeId).toBe(c.ticketTypeId);
});

test.each(["waitlistBadge", "rejectBadge"] as const)(
  "%s closes an approved checkout, and a payment that still lands is refunded",
  async (verb) => {
    const c = await setup({ price: 2000 });
    await c.apply(1);
    await c.decide(1, "approveBadge");
    await c.checkout(1);
    const [first] = await c.orders(1);
    await c.decide(1, verb);
    expect(await c.orders(1)).toMatchObject([{ status: "canceled" }]);
    await expect(c.checkout(1)).rejects.toThrow(/waitlist|declined/);

    // Approved again: the late payment must neither seat nor withdraw it.
    await c.decide(1, "approveBadge");
    await pay(c.t, first!, "late");
    expect((await c.badge(1)).entryStatus).toBe("pending");
    await drain(c.t);
    expect(stripe.expired).toContain(first!.stripeCheckoutSessionId);
    expect(stripe.refunds).toMatchObject([{ chargeId: "ch_late" }]);
    await c.checkout(1);
    await pay(c.t, (await c.orders(1))[1]!, "second");
    expect((await c.badge(1)).entryStatus).toBe("confirmed");
    expect(await c.counts()).toEqual([1, 1]);
  },
);

test("two approved players racing for the last badge: one is seated, one refunded", async () => {
  const c = await setup({ price: 2000, ticketCapacity: 1 });
  for (const n of [1, 2]) {
    await c.apply(n);
    // An unpaid approval holds no seat, so both can be approved.
    await c.decide(n, "approveBadge");
    await c.checkout(n);
  }
  await pay(c.t, (await c.orders(1))[0]!, "winner");
  await pay(c.t, (await c.orders(2))[0]!, "loser");
  await drain(c.t);
  expect((await c.badge(1)).entryStatus).toBe("confirmed");
  expect((await c.badge(2)).entryStatus).toBe("cancelled");
  expect(stripe.refunds).toMatchObject([{ chargeId: "ch_loser" }]);
  expect(await c.counts()).toEqual([1, 1]);
});

test("withdrawing an approved badge closes its order, and coming back needs a new approval", async () => {
  const c = await setup({ price: 2000 });
  await c.apply(1);
  await c.decide(1, "approveBadge");
  await c.withdraw(1);
  expect(await c.orders(1)).toMatchObject([{ status: "canceled" }]);
  await expect(c.checkout(1)).rejects.toThrow("request one before paying");
  await c.apply(1);
  expect(await c.badge(1)).toMatchObject({ awaitingReview: true });
});

test.each(["completeConvention", "cancelConvention"] as const)(
  "%s ends review: approved orders lapse and applications stay on file",
  async (close) => {
    const c = await setup({ price: 2000 });
    for (const n of [1, 2, 3]) await c.apply(n);
    await c.decide(1, "approveBadge");
    await c.checkout(1);
    await c.decide(2, "waitlistBadge");
    const [order] = await c.orders(1);
    await c.organizer.mutation(lifecycle[close], {
      conventionId: c.conventionId,
    });
    // The payment beats the scheduled cleanup, and still cannot seat.
    await pay(c.t, order!, "after_close");
    await drain(c.t);
    expect((await c.badge(1)).entryStatus).toBe("cancelled");
    expect(stripe.refunds).toMatchObject([{ chargeId: "ch_after_close" }]);
    expect((await c.badge(2)).entryStatus).toBe("waitlisted");
    expect((await c.badge(3)).entryStatus).toBe("pending");
    expect(await c.counts()).toEqual([0, 0]);
    expect(
      await c.organizer.query(badgeReview.getPendingReviewCount, {
        conventionId: c.conventionId,
      }),
    ).toEqual({ count: 0, capped: false });
    for (const row of await c.roster())
      expect(row).toMatchObject({
        approveEffect: null,
        approveSoldOut: false,
        rejectEffect: null,
        waitlistEffect: null,
      });
    await expect(c.decide(2, "approveBadge")).rejects.toThrow("current state");
    await expect(c.decide(3, "rejectBadge")).rejects.toThrow("current state");
    await expect(c.decide(3, "waitlistBadge")).rejects.toThrow("current state");
    await expect(c.withdraw(3)).rejects.toThrow("not open");
  },
);

test.each(["completeConvention", "cancelConvention"] as const)(
  "%s lapses an approval whose player never opened checkout",
  async (close) => {
    const c = await setup({ price: 2000 });
    await c.apply(1);
    await c.decide(1, "approveBadge");
    await c.organizer.mutation(lifecycle[close], {
      conventionId: c.conventionId,
    });
    await drain(c.t);
    expect((await c.badge(1)).entryStatus).toBe("cancelled");
    expect(await c.orders(1)).toMatchObject([{ status: "canceled" }]);
    expect(stripe.refunds).toEqual([]);
  },
);

test("turning review off keeps filed applications in the queue", async () => {
  const c = await setup();
  await c.apply(1);
  await c.organizer.mutation(lifecycle.updateConventionSetup, {
    conventionId: c.conventionId,
    registrationRequiresApproval: false,
  });
  expect(await c.badge(1)).toMatchObject({ awaitingReview: true });
  await c.apply(2);
  expect((await c.badge(2)).entryStatus).toBe("confirmed");
  await expect(c.apply(1)).rejects.toThrow("waiting for the organizer");
  await c.decide(1, "approveBadge");
  expect(await c.counts()).toEqual([2, 2]);
});

test("roster search narrows to the review queue", async () => {
  const c = await setup();
  await c.apply(1);
  await c.apply(2);
  await c.decide(2, "approveBadge");
  const search = (filter?: "awaiting_review" | "confirmed") =>
    c.organizer.query(registrations.searchBadges, {
      conventionId: c.conventionId,
      search: "Player",
      filter,
    });
  expect(await search()).toHaveLength(2);
  expect(await search("awaiting_review")).toMatchObject([
    { playerName: "Player 1" },
  ]);
  expect(await search("confirmed")).toMatchObject([{ playerName: "Player 2" }]);
});
