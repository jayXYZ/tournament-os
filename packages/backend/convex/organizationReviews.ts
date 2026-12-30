import { v } from "convex/values";

import { internal } from "./_generated/api";
import {
  env,
  internalAction,
  internalMutation,
  internalQuery,
} from "./_generated/server";
import { DATABASE_IO_BATCH_SIZE, mapAsyncInBatches } from "./model/batching";
import { nameWarnings } from "./model/nameChecks";
import {
  decideReview,
  decision,
  lastRejection,
} from "./model/organizationReview";
import {
  copySuspension as copySuspensionBatch,
  setSuspension,
} from "./model/suspension";

// Platform-operator functions. All are internal: run them from the Convex
// dashboard or CLI (docs/organization-review.md).

export const listPending = internalQuery({
  args: {},
  returns: v.array(
    v.object({
      organizationId: v.id("organizations"),
      // Copy this into the decision.
      request: v.number(),
      requestedAt: v.number(),
      name: v.string(),
      // Set when an approved organization asks for a new name.
      approvedName: v.union(v.string(), v.null()),
      suspended: v.boolean(),
      // The organization's most recent rejection, even if another name was
      // approved since.
      lastRejection: v.union(
        v.object({ name: v.string(), reason: v.string() }),
        v.null(),
      ),
      // Reasons to look closer. An empty list is not an endorsement.
      warnings: v.array(v.string()),
      createdBy: v.union(v.string(), v.null()),
    }),
  ),
  handler: async (ctx) => {
    const organizations = await ctx.db
      .query("organizations")
      .withIndex("by_reviewRequestedAt", (q) => q.gt("reviewRequestedAt", 0))
      .take(100);
    return await mapAsyncInBatches(
      organizations,
      DATABASE_IO_BATCH_SIZE,
      async (organization) => ({
        organizationId: organization._id,
        request: organization.reviewRequest!,
        requestedAt: organization.reviewRequestedAt!,
        name: organization.pendingName ?? organization.name,
        suspended: organization.suspensionReason !== undefined,
        approvedName:
          organization.reviewStatus === "approved" ? organization.name : null,
        lastRejection: await lastRejection(ctx, organization._id),
        warnings: await nameWarnings(
          ctx,
          organization._id,
          organization.pendingName ?? organization.name,
        ),
        createdBy:
          (await ctx.db.get("users", organization.createdBy))?.email ?? null,
      }),
    );
  },
});

export const approve = internalMutation({
  args: decision.fields,
  returns: v.null(),
  handler: async (ctx, args) => {
    await decideReview(ctx, args, { approved: true });
    return null;
  },
});

export const reject = internalMutation({
  // The organizer sees the reason.
  args: decision.extend({ reason: v.string() }).fields,
  returns: v.null(),
  handler: async (ctx, { reason, ...args }) => {
    await decideReview(ctx, args, { approved: false, reason });
    return null;
  },
});

export const suspend = internalMutation({
  // Members of the organization see the reason.
  args: {
    organizationId: v.id("organizations"),
    reviewer: v.string(),
    reason: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await setSuspension(ctx, args);
    return null;
  },
});

export const reinstate = internalMutation({
  args: { organizationId: v.id("organizations"), reviewer: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    await setSuspension(ctx, { ...args, reason: undefined });
    return null;
  },
});

export const copySuspension = internalMutation({
  args: {
    organizationId: v.id("organizations"),
    table: v.union(v.literal("tournaments"), v.literal("conventions")),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await copySuspensionBatch(ctx, args);
    return null;
  },
});

export const requestText = internalQuery({
  args: { organizationId: v.id("organizations"), request: v.number() },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, { organizationId, request }) => {
    const organization = await ctx.db.get("organizations", organizationId);
    // Already decided, renamed again or archived.
    if (
      !organization?.reviewRequestedAt ||
      organization.reviewRequest !== request
    )
      return null;
    const creator = await ctx.db.get("users", organization.createdBy);
    const rejected = await lastRejection(ctx, organizationId);
    const warnings = await nameWarnings(
      ctx,
      organizationId,
      organization.pendingName ?? organization.name,
    );
    // Names are untrusted. Quote them so line breaks cannot imitate the rest
    // of the message, and keep them out of the arguments to copy.
    return [
      organization.reviewStatus === "approved"
        ? `Rename: ${JSON.stringify(organization.name)} to ${JSON.stringify(organization.pendingName)}`
        : `Organization: ${JSON.stringify(organization.name)}`,
      ...(rejected
        ? [
            `Last rejected: ${JSON.stringify(rejected.name)}, because ${JSON.stringify(rejected.reason)}`,
          ]
        : []),
      ...warnings.map((warning) => `Check: ${warning}`),
      `Organization created by: ${creator?.email ?? "unknown"}`,
      "",
      "In the Convex dashboard, run organizationReviews:approve, or organizationReviews:reject with a reason to show the organizer. Use these arguments and add your name as reviewer:",
      JSON.stringify({ organizationId, request }),
    ].join("\n");
  },
});

const MAX_ATTEMPTS = 5;

export const notify = internalAction({
  args: {
    organizationId: v.id("organizations"),
    request: v.number(),
    attempt: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, { attempt, ...target }) => {
    const { ORGANIZATION_REVIEW_EMAIL, RESEND_API_KEY, INVITATION_MAIL_FROM } =
      env;
    if (!ORGANIZATION_REVIEW_EMAIL) return null;
    if (!RESEND_API_KEY || !INVITATION_MAIL_FROM)
      throw new Error(
        "ORGANIZATION_REVIEW_EMAIL also needs RESEND_API_KEY and INVITATION_MAIL_FROM",
      );
    const text: string | null = await ctx.runQuery(
      internal.organizationReviews.requestText,
      target,
    );
    if (text === null) return null;

    let status: number | "network error";
    try {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(10_000),
        headers: {
          Authorization: "Bearer " + RESEND_API_KEY,
          "Content-Type": "application/json",
          // Retries of one request share a key, so an accepted message whose
          // response was lost is not sent twice.
          "Idempotency-Key": `organization-review/${target.organizationId}/${target.request}`,
        },
        body: JSON.stringify({
          from: INVITATION_MAIL_FROM,
          to: [ORGANIZATION_REVIEW_EMAIL],
          subject: "Organization awaiting review",
          text,
        }),
      });
      if (response.ok) return null;
      status = response.status;
    } catch {
      status = "network error";
    }
    const retryable =
      // 409 means an earlier attempt with this key is still being processed.
      typeof status !== "number" ||
      [408, 409, 429].includes(status) ||
      status >= 500;
    if (retryable && attempt < MAX_ATTEMPTS) {
      await ctx.scheduler.runAfter(
        30_000 * 4 ** (attempt - 1),
        internal.organizationReviews.notify,
        { ...target, attempt: attempt + 1 },
      );
      return null;
    }
    // Surface the failure in Convex logs without the provider's payload.
    throw new Error(`Organization review email failed: ${status}`);
  },
});
