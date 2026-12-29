/// <reference types="vite/client" />
import { afterEach, expect, test, vi } from "vitest";

import { api, internal } from "./_generated/api";
import { rateLimiter, type RateLimitName } from "./rateLimits";
import {
  organizerIdentity,
  playerIdentity,
  seedOrganizer,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

// Development fixtures for native joins and sandbox Checkout.

afterEach(() => {
  vi.unstubAllEnvs();
});

test("a development deployment gets a payouts-ready account the fee gate accepts", async () => {
  vi.stubEnv(
    "CLERK_JWT_ISSUER_DOMAIN",
    "https://example-slug.clerk.accounts.dev",
  );
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const organizer = t.withIdentity(organizerIdentity);
  const tournamentId = await organizer.mutation(
    api.tournaments.lifecycle.createTournamentWithPhases,
    {
      organizationId,
      name: "Seeded Paid Event",
      startDate: Date.UTC(2027, 5, 12, 17, 0, 0),
      playerCapacity: 8,
      format: "modern",
      phases: [{ phaseOrder: 1, phaseRoundMode: "dynamic" }],
    },
  );

  await t.mutation(internal.devSeed.markOrganizationPayoutsReady, {
    organizationId,
  });
  // A second run keeps the one row.
  await t.mutation(internal.devSeed.markOrganizationPayoutsReady, {
    organizationId,
  });

  const accounts = await t.run((ctx) =>
    ctx.db
      .query("organizationStripeAccounts")
      .withIndex("by_organizationId", (q) =>
        q.eq("organizationId", organizationId),
      )
      .collect(),
  );
  expect(accounts).toHaveLength(1);
  expect(accounts[0]).toMatchObject({ payoutsReady: true });

  await organizer.mutation(api.tournaments.lifecycle.updateTournamentSetup, {
    tournamentId,
    entryFeeCents: 1500,
  });
  const tournament = await t.run((ctx) =>
    ctx.db.get("tournaments", tournamentId),
  );
  expect(tournament?.entryFeeCents).toBe(1500);
});

test("any other deployment refuses the seed", async () => {
  vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", "https://clerk.example.com");
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);

  await expect(
    t.mutation(internal.devSeed.markOrganizationPayoutsReady, {
      organizationId,
    }),
  ).rejects.toThrow(/development deployment/);
  const account = await t.run((ctx) =>
    ctx.db
      .query("organizationStripeAccounts")
      .withIndex("by_organizationId", (q) =>
        q.eq("organizationId", organizationId),
      )
      .first(),
  );
  expect(account).toBeNull();
});

// Checkout charges the platform account, never the stand-in (the stand-in
// only fails at payout), so a live key would take real money for a seeded
// paid event. The guard is an allow-list: a test-mode key passes, and a key
// of any other shape is refused.
test.each(["sk_test_example", "rk_test_example", " sk_test_example "])(
  "a deployment whose Stripe key is test-mode (%s) accepts the seed",
  async (key) => {
    vi.stubEnv(
      "CLERK_JWT_ISSUER_DOMAIN",
      "https://example-slug.clerk.accounts.dev",
    );
    vi.stubEnv("STRIPE_SECRET_KEY", key);
    const t = createConvexTest();
    const { organizationId } = await seedOrganizer(t);

    await t.mutation(internal.devSeed.markOrganizationPayoutsReady, {
      organizationId,
    });
    const account = await t.run((ctx) =>
      ctx.db
        .query("organizationStripeAccounts")
        .withIndex("by_organizationId", (q) =>
          q.eq("organizationId", organizationId),
        )
        .first(),
    );
    expect(account).toMatchObject({ payoutsReady: true });
  },
);

test.each([
  "sk_live_example",
  "rk_live_example",
  " sk_live_example ",
  "sk_other_example",
])(
  "a deployment whose Stripe key is not test-mode (%j) refuses the seed",
  async (key) => {
    vi.stubEnv(
      "CLERK_JWT_ISSUER_DOMAIN",
      "https://example-slug.clerk.accounts.dev",
    );
    vi.stubEnv("STRIPE_SECRET_KEY", key);
    const t = createConvexTest();
    const { organizationId } = await seedOrganizer(t);

    await expect(
      t.mutation(internal.devSeed.markOrganizationPayoutsReady, {
        organizationId,
      }),
    ).rejects.toThrow(/test-mode Stripe key/);
  },
);

const devIssuer = "https://example-slug.clerk.accounts.dev";
const stripePlayer = {
  ...playerIdentity(1),
  email: "e2e-stripe-player@example.com",
};

test("Stripe E2E restores only short fixture buckets and preserves normal limits", async () => {
  vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", devIssuer);
  vi.stubEnv("STRIPE_SECRET_KEY", "rk_test_example");
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const prepare = () =>
    t.mutation(internal.devSeed.prepareStripeE2E, { organizationId });
  // First run before the fixture player exists.
  expect(await prepare()).toBe(stripePlayer.email);
  await t.withIdentity(stripePlayer).mutation(api.users.upsertMe, {});

  const spend = (key: string, name: RateLimitName, count: number) =>
    t.run((ctx) => rateLimiter.limit(ctx, name, { key, count, throws: true }));
  const available = (key: string, name: RateLimitName, count: number) =>
    t.run(
      async (ctx) => (await rateLimiter.check(ctx, name, { key, count })).ok,
    );

  const player = stripePlayer.tokenIdentifier;
  const other = playerIdentity(2).tokenIdentifier;
  const creator = organizerIdentity.tokenIdentifier;
  for (const key of [player, other, creator]) {
    await spend(key, "createCheckout", 8);
  }
  await spend(player, "upsertMe", 40);
  await spend(creator, "createTournament", 14);
  await prepare();
  expect(await available(player, "upsertMe", 32)).toBe(true);
  expect(await available(creator, "createTournament", 7)).toBe(true);
  for (const key of [other, creator]) {
    expect(await available(key, "createCheckout", 8)).toBe(false);
  }
  await spend(player, "createCheckout", 10);
  expect(await available(player, "createCheckout", 1)).toBe(false);
  await spend(creator, "createTournament", 5);

  // A second worker has enough tournament capacity. No reset for the creator.
  await prepare();
  expect(await available(creator, "createTournament", 20)).toBe(false);
  expect(await available(player, "createCheckout", 8)).toBe(true);
});

test.each([
  [devIssuer, "", /test-mode Stripe key/],
  [devIssuer, "sk_live_example", /test-mode Stripe key/],
  ["https://clerk.example.com", "rk_test_example", /development deployment/],
] as const)(
  "Stripe E2E rejects unsafe configuration (%s, %s)",
  async (issuer, key, error) => {
    vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", issuer);
    vi.stubEnv("STRIPE_SECRET_KEY", key);
    const t = createConvexTest();
    const { organizationId } = await seedOrganizer(t);
    await expect(
      t
        .withIdentity(organizerIdentity)
        .mutation(internal.devSeed.prepareStripeE2E, { organizationId }),
    ).rejects.toThrow(error);
  },
);

test("Stripe E2E refuses archived development organizations", async () => {
  vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", devIssuer);
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_example");
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  await t.run((ctx) =>
    ctx.db.patch("organizations", organizationId, { status: "archived" }),
  );
  await expect(
    t.mutation(internal.devSeed.prepareStripeE2E, { organizationId }),
  ).rejects.toThrow(/active development organization/);
});

test("Stripe E2E refuses a creator who lost permission to manage payments", async () => {
  vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", devIssuer);
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_example");
  const t = createConvexTest();
  const { organizationId, userId } = await seedOrganizer(t);
  await t.run(async (ctx) => {
    const membership = await ctx.db
      .query("organizationMemberships")
      .withIndex("by_organizationId_and_userId_and_status", (q) =>
        q.eq("organizationId", organizationId).eq("userId", userId),
      )
      .unique();
    await ctx.db.patch("organizationMemberships", membership!._id, {
      role: "staff",
    });
  });
  await expect(
    t.mutation(internal.devSeed.prepareStripeE2E, { organizationId }),
  ).rejects.toThrow(/must manage payments/);
});

test("Stripe E2E refuses ambiguous fixture player records", async () => {
  vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", devIssuer);
  vi.stubEnv("STRIPE_SECRET_KEY", "rk_test_example");
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  await t.withIdentity(stripePlayer).mutation(api.users.upsertMe, {});
  const duplicate = await t
    .withIdentity(playerIdentity(2))
    .mutation(api.users.upsertMe, {});
  // Simulate a stale address before sign-in releases its previous owner.
  await t.run((ctx) =>
    ctx.db.patch("users", duplicate, { email: stripePlayer.email }),
  );
  await expect(
    t.mutation(internal.devSeed.prepareStripeE2E, { organizationId }),
  ).rejects.toThrow(/Multiple development users/);
});
