import { v } from "convex/values";

import { env, internalMutation } from "./_generated/server";
import { getActiveMembership } from "./model/access";
import { canManageOrganizationPayments } from "./validators";
import { decideReview } from "./model/organizationReview";
import { usersHoldingEmail } from "./model/users";
import { rateLimiter } from "./rateLimits";

// CLI-only fixtures for the native join and web Stripe suites. Browser
// clients cannot invoke these internal mutations.

// A development deployment authenticates against a Clerk development
// instance, whose issuer is always a *.clerk.accounts.dev host; production
// instances are served from the app's own domain. Refusing anything else
// keeps these writes off a production deployment even when the CLI is
// pointed at one.
function requireDevelopmentDeployment() {
  const issuer = new URL(env.CLERK_JWT_ISSUER_DOMAIN).hostname;
  if (!issuer.endsWith(".clerk.accounts.dev")) {
    throw new Error(
      "devSeed runs only on a development deployment (Clerk development instance)",
    );
  }
  // Checkout charges the platform account, not the stand-in (see
  // markOrganizationPayoutsReady), so a live key would take real money for
  // a seeded paid event. Only a test-mode key, or none, is allowed — an
  // allow-list, so a key of any other shape is refused rather than let
  // through. Trimmed first, so a key pasted with stray whitespace counts
  // as what it is, test or live.
  const stripeKey = (env.STRIPE_SECRET_KEY ?? "").trim();
  if (stripeKey !== "" && !/^(sk|rk)_test_/.test(stripeKey)) {
    throw new Error(
      "devSeed runs only with a test-mode Stripe key or none (STRIPE_SECRET_KEY)",
    );
  }
  return stripeKey;
}

// Before its card hold cases, a full worker creates seven tournaments and a
// convention, each with one Checkout. Those cases then call this again. Top up
// only short buckets before setup, never during a scenario.
// All application calls still debit the usual per-identity limits.
export const prepareStripeE2E = internalMutation({
  args: { organizationId: v.id("organizations") },
  returns: v.string(),
  handler: async (ctx, { organizationId }) => {
    if (!requireDevelopmentDeployment()) {
      throw new Error("Stripe E2E requires a test-mode Stripe key");
    }
    const organization = await ctx.db.get("organizations", organizationId);
    if (organization?.status !== "active")
      throw new Error("Expected an active development organization");
    const user = await ctx.db.get("users", organization.createdBy);
    const membership =
      user && (await getActiveMembership(ctx, organizationId, user._id));
    if (
      !user ||
      !membership ||
      !canManageOrganizationPayments(membership.role)
    ) {
      throw new Error(
        "The development organization's creator must manage payments",
      );
    }

    const email = "e2e-stripe-player@example.com";
    const [player, duplicate] = await usersHoldingEmail(ctx, email);
    if (duplicate) {
      throw new Error(
        "Multiple development users hold the Stripe E2E player email",
      );
    }
    // A first run can precede the player's first sign-in. Its buckets
    // already start full.
    if (player) {
      const key = player.tokenIdentifier;
      // Signing in and reloading the event and return pages call upsertMe.
      for (const [name, count] of [
        ["createCheckout", 8],
        ["upsertMe", 32],
      ] as const) {
        if (!(await rateLimiter.check(ctx, name, { key, count })).ok) {
          await rateLimiter.reset(ctx, name, { key });
        }
      }
    }
    const key = user.tokenIdentifier;
    if (
      !(await rateLimiter.check(ctx, "createTournament", { key, count: 7 })).ok
    ) {
      await rateLimiter.reset(ctx, "createTournament", { key });
    }
    return email;
  },
});

// Development stand-in for organizationReviews:approve, for runners and
// people who create their own organizations on a shared dev deployment.
export const approveOrganization = internalMutation({
  args: { organizationId: v.id("organizations") },
  returns: v.null(),
  handler: async (ctx, { organizationId }) => {
    requireDevelopmentDeployment();
    const organization = await ctx.db.get("organizations", organizationId);
    if (!organization) throw new Error("Organization not found");
    if (organization.reviewRequestedAt === undefined) {
      if (organization.reviewStatus === "approved") return null;
      throw new Error("The organization has no name awaiting review");
    }
    await decideReview(
      ctx,
      {
        organizationId,
        request: organization.reviewRequest!,
        reviewer: "devSeed",
      },
      { approved: true },
    );
    return null;
  },
});

// Paid events and paid ticket types require the organization's Stripe
// account to be payouts-ready (model/payments.ts
// requirePayoutsReadyOrganization), which only Connect onboarding produces.
// This records a stand-in account so the public setup mutations accept a
// fee. Checkout does not involve it: the charge lands on the platform
// account (separate charges and transfers, stripe/client.ts
// createCheckoutSession), so with the deployment's test-mode key a seeded
// paid event takes a test payment like any other. What fails is the payout,
// whose transfer names the stand-in's made-up account id.
export const markOrganizationPayoutsReady = internalMutation({
  args: { organizationId: v.id("organizations") },
  handler: async (ctx, args) => {
    requireDevelopmentDeployment();
    const organization = await ctx.db.get("organizations", args.organizationId);
    if (!organization) {
      throw new Error("Organization not found");
    }
    const now = Date.now();
    const existing = await ctx.db
      .query("organizationStripeAccounts")
      .withIndex("by_organizationId", (q) =>
        q.eq("organizationId", args.organizationId),
      )
      .unique();
    if (existing) {
      await ctx.db.patch("organizationStripeAccounts", existing._id, {
        transfersCapabilityStatus: "active",
        payoutsReady: true,
        lastSyncedAt: now,
        updatedAt: now,
      });
      return existing._id;
    }
    return await ctx.db.insert("organizationStripeAccounts", {
      organizationId: args.organizationId,
      stripeAccountId: `acct_devseed_${args.organizationId}`,
      country: "us",
      transfersCapabilityStatus: "active",
      payoutsReady: true,
      lastSyncedAt: now,
      createdBy: organization.createdBy,
      updatedAt: now,
    });
  },
});
