import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { requireIdentity } from "../auth";
import {
  canArchiveOrganization,
  canInviteMembers,
  canManageOrganizationProfile,
} from "../validators";
import { userError } from "./errors";
import { userByTokenIdentifier } from "./users";

export async function currentUserOrNull(ctx: QueryCtx) {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) {
    return null;
  }

  return await userByTokenIdentifier(ctx, identity.tokenIdentifier);
}

export async function requireCurrentUser(ctx: QueryCtx) {
  const identity = await requireIdentity(ctx);
  const user = await userByTokenIdentifier(ctx, identity.tokenIdentifier);
  if (!user) {
    throw new Error("Not authenticated");
  }
  return user;
}

export async function getActiveMembership(
  ctx: QueryCtx,
  organizationId: Id<"organizations">,
  userId: Id<"users">,
) {
  return await ctx.db
    .query("organizationMemberships")
    .withIndex("by_organizationId_and_userId_and_status", (q) =>
      q
        .eq("organizationId", organizationId)
        .eq("userId", userId)
        .eq("status", "active"),
    )
    .unique();
}

export async function requireActiveMembership(
  ctx: QueryCtx,
  organizationId: Id<"organizations">,
) {
  const user = await requireCurrentUser(ctx);
  const membership = await getActiveMembership(ctx, organizationId, user._id);
  if (!membership) {
    throw new Error("Unauthorized");
  }

  // Memberships take effect again if a late charge restores the workspace.
  // Until then, stale organizer clients must not create, publish or reset events there.
  const organization = await requireActiveOrganization(ctx, organizationId);
  return { user, membership, organization };
}

async function requireActiveOrganization(
  ctx: QueryCtx,
  organizationId: Id<"organizations">,
) {
  const organization = await ctx.db.get("organizations", organizationId);
  if (organization?.status !== "active") {
    throw new Error("Organization not found");
  }
  if (!isOperating(organization)) {
    throw userError("This organization is suspended.");
  }
  return organization;
}

// Neither archived by its owner nor suspended by the platform operator.
export function isOperating(
  organization: Doc<"organizations"> | null,
): organization is Doc<"organizations"> {
  return (
    organization?.status === "active" &&
    organization.suspensionReason === undefined
  );
}

export async function canOperate(
  ctx: QueryCtx,
  organizationId: Id<"organizations">,
) {
  return isOperating(await ctx.db.get("organizations", organizationId));
}

// Whether an event may act on its own: start itself, open the next session of
// its series or move its waitlist. While the organization is suspended this
// also marks the event, in case the organization is reinstated before the sweep
// gets here. Reinstating resumes marked events (model/suspension.ts).
export async function mayActAlone(
  ctx: MutationCtx,
  event: Pick<Doc<"tournaments">, "_id" | "organizationId">,
) {
  const organization = await ctx.db.get("organizations", event.organizationId);
  if (organization?.suspensionReason !== undefined) {
    await ctx.db.patch("tournaments", event._id, { suspended: true });
    return false;
  }
  return isOperating(organization);
}

// Managed routes must unmount their child subscriptions on loss of access.
// An inaccessible code resolves just like an unknown one.
export async function canOpenWorkspace(
  ctx: QueryCtx,
  organizationId: Id<"organizations">,
) {
  const user = await currentUserOrNull(ctx);
  if (!user || !(await getActiveMembership(ctx, organizationId, user._id)))
    return false;
  return await canOperate(ctx, organizationId);
}

export async function requireMembershipPermission(
  ctx: QueryCtx,
  organizationId: Id<"organizations">,
  hasPermission: (role: Doc<"organizationMemberships">["role"]) => boolean,
) {
  const { user, membership, organization } = await requireActiveMembership(
    ctx,
    organizationId,
  );
  if (!hasPermission(membership.role)) {
    throw new Error("Unauthorized");
  }

  return { organization, membership, user };
}

export async function requireArchivePermission(
  ctx: QueryCtx,
  organizationId: Id<"organizations">,
) {
  return await requireMembershipPermission(
    ctx,
    organizationId,
    canArchiveOrganization,
  );
}

export async function requireProfilePermission(
  ctx: QueryCtx,
  organizationId: Id<"organizations">,
) {
  return await requireMembershipPermission(
    ctx,
    organizationId,
    canManageOrganizationProfile,
  );
}

export async function requireInvitePermission(
  ctx: QueryCtx,
  organizationId: Id<"organizations">,
) {
  return await requireMembershipPermission(
    ctx,
    organizationId,
    canInviteMembers,
  );
}

// Only completed and cancelled events are history. Pending applications
// and waitlists are actionable only during registration. Pending payments
// can outlive registration. Show them first, even outside the history list.
export async function organizationArchiveBlocker(
  ctx: QueryCtx,
  organizationId: Id<"organizations">,
) {
  const hold = await ctx.db
    .query("organizationPaymentHolds")
    .withIndex("by_organizationId", (q) =>
      q.eq("organizationId", organizationId),
    )
    .first();
  if (hold) {
    const tournamentId = ctx.db.normalizeId("tournaments", hold.eventId);
    const event = tournamentId
      ? await ctx.db.get("tournaments", tournamentId)
      : await ctx.db.get("conventions", hold.eventId as Id<"conventions">);
    if (!event) {
      throw new Error("Payment hold has no event");
    }
    return {
      kind: tournamentId ? ("tournament" as const) : ("convention" as const),
      publicCode: event.publicCode,
      name: event.name,
      message: `Payments for “${event.name}” must settle before archiving. Check refunds and payouts in event settings or contact support about disputes.`,
    };
  }
  for (const lifecycle of ["registration", "in_progress", "setup"] as const) {
    const tournament = await ctx.db
      .query("tournaments")
      .withIndex("by_organizationId_and_lifecycle_and_startDate", (q) =>
        q.eq("organizationId", organizationId).eq("lifecycle", lifecycle),
      )
      .first();
    if (tournament) {
      return {
        kind: "tournament" as const,
        publicCode: tournament.publicCode,
        name: tournament.name,
        message:
          tournament.format === "registration only"
            ? lifecycle === "setup"
              ? `Delete the unpublished draft “${tournament.name}” before archiving this organization.`
              : `Close registration or cancel “${tournament.name}” before archiving this organization.`
            : `Finish or cancel the tournament “${tournament.name}” before archiving this organization.`,
      };
    }
  }
  for (const lifecycle of ["registration", "setup"] as const) {
    const convention = await ctx.db
      .query("conventions")
      .withIndex("by_organizationId_and_lifecycle_and_startDate", (q) =>
        q.eq("organizationId", organizationId).eq("lifecycle", lifecycle),
      )
      .first();
    if (convention) {
      return {
        kind: "convention" as const,
        publicCode: convention.publicCode,
        name: convention.name,
        message: `Finish or cancel the convention “${convention.name}” before archiving this organization.`,
      };
    }
  }
  return null;
}
