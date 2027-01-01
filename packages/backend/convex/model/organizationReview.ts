import { v, type Infer } from "convex/values";

import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { env, type MutationCtx, type QueryCtx } from "../_generated/server";
import { slugifyOrganizationName } from "../validators";
import { userError } from "./errors";
import { nameKey } from "./nameChecks";

// Any account can create an organization, so its name is unvetted until the
// platform operator approves it (docs/organization-review.md). Review limits
// who can see the name. It never blocks setup work. `reviewStatus` is separate
// from `status` because a late payment can restore an archived workspace, and
// that must not change a review decision.

type Organization = Doc<"organizations">;
type Visibility = Doc<"tournaments">["visibility"];

// The approved name stays in place while a rename waits, so approval of one
// name never covers another. `request` identifies the exact request an
// operator looked at.
function requestReview(now: number, request: number) {
  return {
    reviewRequest: request,
    reviewRequestedAt: now,
    reviewNote: undefined,
  };
}

export function newOrganizationReview(now: number) {
  return { reviewStatus: "unreviewed" as const, ...requestReview(now, 1) };
}

export async function renameOrganization(
  ctx: MutationCtx,
  organization: Organization,
  name: string,
) {
  const now = Date.now();
  const request = (organization.reviewRequest ?? 0) + 1;
  const waiting = organization.reviewRequestedAt !== undefined;
  if (organization.reviewStatus === "approved") {
    if (name === organization.name) {
      // Saving the approved name again withdraws a pending rename and
      // dismisses the reason a previous one was rejected.
      if (waiting || organization.reviewNote !== undefined) {
        await ctx.db.patch("organizations", organization._id, {
          pendingName: undefined,
          reviewRequestedAt: undefined,
          reviewNote: undefined,
          updatedAt: now,
        });
      }
      return;
    }
    if (name === organization.pendingName) return;
    await ctx.db.patch("organizations", organization._id, {
      pendingName: name,
      ...requestReview(now, request),
      updatedAt: now,
    });
  } else {
    // A rejected name can be requested again, because the organizer may have
    // proved since that it is theirs. The operator sees the last rejection.
    if (name === organization.name && waiting) return;
    // A rejected organization keeps that status until a name is approved.
    // Otherwise a new name would be shown to players before anyone read it.
    await ctx.db.patch("organizations", organization._id, {
      name,
      slug: slugifyOrganizationName(name),
      ...requestReview(now, request),
      updatedAt: now,
    });
  }
  await notifyOperator(ctx, organization._id, request);
}

// The queue in organizationReviews.listPending is authoritative. Email only
// tells the operator to look at it.
export async function notifyOperator(
  ctx: MutationCtx,
  organizationId: Id<"organizations">,
  request: number,
) {
  if (!env.ORGANIZATION_REVIEW_EMAIL) return;
  await ctx.scheduler.runAfter(0, internal.organizationReviews.notify, {
    organizationId,
    request,
    attempt: 1,
  });
}

export async function lastRejection(
  ctx: QueryCtx,
  organizationId: Id<"organizations">,
) {
  const review = await ctx.db
    .query("organizationReviews")
    .withIndex("by_organizationId_and_decision", (q) =>
      q.eq("organizationId", organizationId).eq("decision", "rejected"),
    )
    .order("desc")
    .first();
  return review && { name: review.name, reason: review.reason ?? "" };
}

export const decision = v.object({
  organizationId: v.id("organizations"),
  // Copied from listPending. Refuses a decision on a name that has changed.
  request: v.number(),
  // The dashboard and CLI carry no identity, so the operator signs the row.
  reviewer: v.string(),
});

export async function decideReview(
  ctx: MutationCtx,
  { organizationId, request, reviewer }: Infer<typeof decision>,
  outcome: { approved: true } | { approved: false; reason: string },
) {
  const organization = await ctx.db.get("organizations", organizationId);
  if (!organization) throw new Error("Organization not found");
  if (
    organization.reviewRequestedAt === undefined ||
    organization.reviewRequest !== request
  )
    throw new Error("This request has changed. List pending reviews again.");
  if (!reviewer.trim()) throw new Error("Enter the reviewer's name");
  const reason = outcome.approved ? undefined : outcome.reason.trim();
  if (reason === "") throw new Error("Enter a reason to show the organizer");

  const name = organization.pendingName ?? organization.name;
  await ctx.db.patch("organizations", organizationId, {
    ...(outcome.approved
      ? {
          name,
          slug: slugifyOrganizationName(name),
          approvedNameKey: nameKey(name),
          reviewStatus: "approved" as const,
        }
      : organization.reviewStatus === "approved"
        ? {}
        : { reviewStatus: "rejected" as const }),
    pendingName: undefined,
    reviewRequestedAt: undefined,
    reviewNote: reason,
    updatedAt: Date.now(),
  });
  await ctx.db.insert("organizationReviews", {
    organizationId,
    name,
    decision: outcome.approved ? "approved" : "rejected",
    reviewer: reviewer.trim(),
    reason,
  });
}

// Why an event of this organization cannot be shown at this visibility, or
// null. Shared by the organizer board and the mutations that publish.
export function publishRefusal(
  organization: Organization,
  visibility: Visibility,
): string | null {
  if (organization.reviewStatus === "approved") return null;
  if (organization.reviewStatus === "rejected")
    return organization.reviewRequestedAt === undefined
      ? "Your organization's name was not approved. Change it in Organization profile before publishing."
      : "Your organization's name must be approved before you can publish.";
  return visibility === "private"
    ? null
    : "Your organization is awaiting review. Set this event to private to publish it now, or wait for approval.";
}

export async function publishRefusalFor(
  ctx: QueryCtx,
  event: { organizationId: Id<"organizations">; visibility: Visibility },
) {
  const organization = await ctx.db.get("organizations", event.organizationId);
  if (!organization) throw new Error("Organization not found");
  return publishRefusal(organization, event.visibility);
}

export async function requirePublishable(
  ctx: QueryCtx,
  event: { organizationId: Id<"organizations">; visibility: Visibility },
) {
  const refusal = await publishRefusalFor(ctx, event);
  if (refusal) throw userError(refusal);
}

// Drafts can hold any visibility, because publishing checks it. Hiding a
// published event is always allowed.
export async function requireVisibilityChange(
  ctx: QueryCtx,
  event:
    | Pick<Doc<"tournaments">, "organizationId" | "lifecycle">
    | Pick<Doc<"conventions">, "organizationId" | "lifecycle">,
  visibility: Visibility,
) {
  if (event.lifecycle === "setup" || visibility === "private") return;
  await requirePublishable(ctx, {
    organizationId: event.organizationId,
    visibility,
  });
}

// Cancelling a draft makes its page readable without going through publish.
// Keep one that could not have been published private.
export async function visibilityOnCancel(
  ctx: QueryCtx,
  event:
    | Pick<Doc<"tournaments">, "organizationId" | "visibility" | "lifecycle">
    | Pick<Doc<"conventions">, "organizationId" | "visibility" | "lifecycle">,
): Promise<Visibility> {
  if (event.lifecycle !== "setup") return event.visibility;
  const organization = await ctx.db.get("organizations", event.organizationId);
  return organization && publishRefusal(organization, event.visibility) === null
    ? event.visibility
    : "private";
}

// `action` completes "Your organization must be approved before you can …".
export function requireApproved(organization: Organization, action: string) {
  if (organization.reviewStatus !== "approved")
    throw userError(
      `Your organization must be approved before you can ${action}.`,
    );
}

// The organizer as players see it. A rejected or suspended organization's
// name is withheld even on events that were already running.
export function playerFacingOrganizer(organization: Organization | null) {
  const suspended = organization?.suspensionReason !== undefined;
  return {
    organizationName:
      organization && organization.reviewStatus !== "rejected" && !suspended
        ? organization.name
        : null,
    suspended,
    organizerReviewed: organization?.reviewStatus === "approved",
  };
}
