import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { v } from "convex/values";

import type { Doc } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { validateOrganizationProfileImageDetails } from "@paper-pairings/shared/organization-profile-image";
import { mutation, query } from "./_generated/server";
import {
  currentUserOrNull,
  getActiveMembership,
  isOperating,
  requireActiveMembership,
  organizationArchiveBlocker,
  requireArchivePermission,
  requireInvitePermission,
  requireProfilePermission,
} from "./model/access";
import { DATABASE_IO_BATCH_SIZE, mapAsyncInBatches } from "./model/batching";
import { userError } from "./model/errors";
import { ORGANIZER_LIST_PAGE_SIZE, requirePageSize } from "./model/pagination";
import { cleanListingName } from "./model/tournaments";
import { ensureCurrentUser, userByEmail } from "./model/users";
import {
  deliveryStatus,
  mailStatus,
  mailMode,
  queueInvitation,
  recipient,
} from "./model/invitationMail";
import {
  newOrganizationReview,
  notifyOperator,
  renameOrganization,
} from "./model/organizationReview";
import { recordFact } from "./model/outbox";
import { enforceRateLimit } from "./rateLimits";
import {
  organizerInviteRoleValidator,
  slugifyOrganizationName,
} from "./validators";
import { project, storedDoc } from "./model/views";

const membershipView = storedDoc("organizationMemberships").pick(
  "_id",
  "_creationTime",
  "organizationId",
  "userId",
  "email",
  "role",
  "status",
  "updatedAt",
);
const managedOrganization = storedDoc("organizations").pick(
  "_id",
  "_creationTime",
  "name",
  "slug",
  "profileImageStorageId",
  "createdBy",
  "status",
  "reviewStatus",
  "reviewRequestedAt",
  "pendingName",
  "reviewNote",
  "updatedAt",
);

const organizationAccess = v.object({
  organization: managedOrganization.extend({
    profileImageUrl: v.union(v.string(), v.null()),
  }),
  membership: membershipView,
});

export const listMine = query({
  args: {},
  returns: v.array(organizationAccess),
  handler: async (ctx) => {
    const user = await currentUserOrNull(ctx);
    if (!user) {
      return [];
    }

    const memberships = await ctx.db
      .query("organizationMemberships")
      .withIndex("by_userId_and_status", (q) =>
        q.eq("userId", user._id).eq("status", "active"),
      )
      .take(128);

    const rows = await mapAsyncInBatches(
      memberships,
      DATABASE_IO_BATCH_SIZE,
      async (membership) => {
        const organization = await ctx.db.get(
          "organizations",
          membership.organizationId,
        );
        if (!isOperating(organization)) {
          return [];
        }
        return [
          {
            organization: await organizationWithProfileImageUrl(
              ctx,
              organization,
            ),
            membership: project(membershipView, membership),
          },
        ];
      },
    );

    return rows.flat();
  },
});

// Suspended workspaces are left out of listMine, so their members would
// otherwise see them vanish without a reason.
export const listSuspended = query({
  args: {},
  returns: v.array(v.object({ name: v.string(), reason: v.string() })),
  handler: async (ctx) => {
    const user = await currentUserOrNull(ctx);
    if (!user) return [];
    const memberships = await ctx.db
      .query("organizationMemberships")
      .withIndex("by_userId_and_status", (q) =>
        q.eq("userId", user._id).eq("status", "active"),
      )
      .take(128);
    const organizations = await mapAsyncInBatches(
      memberships,
      DATABASE_IO_BATCH_SIZE,
      async ({ organizationId }) =>
        await ctx.db.get("organizations", organizationId),
    );
    return organizations.flatMap((organization) =>
      organization?.status !== "active" ||
      organization.suspensionReason === undefined
        ? []
        : [{ name: organization.name, reason: organization.suspensionReason }],
    );
  },
});

export const getById = query({
  args: { organizationId: v.id("organizations") },
  returns: organizationAccess,
  handler: async (ctx, args) => {
    const { membership, organization } = await requireActiveMembership(
      ctx,
      args.organizationId,
    );

    return {
      organization: await organizationWithProfileImageUrl(ctx, organization),
      membership: project(membershipView, membership),
    };
  },
});

export const listMembers = query({
  args: {
    organizationId: v.id("organizations"),
    paginationOpts: paginationOptsValidator,
  },
  returns: paginationResultValidator(
    membershipView.pick("_id", "email", "role", "status"),
  ),
  handler: async (ctx, args) => {
    await requireInvitePermission(ctx, args.organizationId);
    requirePageSize(args.paginationOpts.numItems, ORGANIZER_LIST_PAGE_SIZE);
    const memberships = await ctx.db
      .query("organizationMemberships")
      .withIndex("by_organizationId", (q) =>
        q.eq("organizationId", args.organizationId),
      )
      .paginate(args.paginationOpts);

    // Active members can change their address after joining. Display the same
    // current address that inviteMember checks, without following former
    // members to new contact details.
    const page = await mapAsyncInBatches(
      memberships.page,
      DATABASE_IO_BATCH_SIZE,
      async (membership) => ({
        _id: membership._id,
        email:
          membership.status === "active"
            ? (await ctx.db.get("users", membership.userId))?.email
            : membership.email,
        role: membership.role,
        status: membership.status,
      }),
    );
    return { ...memberships, page };
  },
});

const invitationView = storedDoc("organizationInvitations").pick(
  "_id",
  "email",
  "role",
  "status",
);

export const listInvitations = query({
  args: {
    organizationId: v.id("organizations"),
    paginationOpts: paginationOptsValidator,
  },
  returns: paginationResultValidator(
    invitationView.extend({ delivery: mailStatus, canResend: v.boolean() }),
  ),
  handler: async (ctx, args) => {
    const { organization } = await requireInvitePermission(
      ctx,
      args.organizationId,
    );
    requirePageSize(args.paginationOpts.numItems, ORGANIZER_LIST_PAGE_SIZE);
    const invitations = await ctx.db
      .query("organizationInvitations")
      .withIndex("by_organizationId", (q) =>
        q.eq("organizationId", args.organizationId),
      )
      .order("desc")
      .paginate(args.paginationOpts);
    return {
      ...invitations,
      page: await mapAsyncInBatches(
        invitations.page,
        DATABASE_IO_BATCH_SIZE,
        async (invitation) => ({
          ...project(invitationView, invitation),
          status:
            invitation.status === "pending" &&
            invitation.invitationEpoch !== organization.invitationEpoch
              ? ("expired" as const)
              : invitation.status,
          delivery: await deliveryStatus(ctx, invitation.deliveryId),
          canResend:
            mailMode() !== "off" &&
            invitation.status === "pending" &&
            invitation.invitationEpoch === organization.invitationEpoch,
        }),
      ),
    };
  },
});

export const createOrganizerOrganization = mutation({
  args: { name: v.string() },
  returns: v.object({ organizationId: v.id("organizations") }),
  handler: async (ctx, args) => {
    await enforceRateLimit(ctx, "createOrganization");
    const name = cleanListingName(args.name, "Organization name");

    const user = await ensureCurrentUser(ctx);
    const now = Date.now();

    const organizationId = await ctx.db.insert("organizations", {
      name,
      slug: slugifyOrganizationName(name),
      createdBy: user._id,
      status: "active",
      ...newOrganizationReview(now),
      updatedAt: now,
    });
    await notifyOperator(ctx, organizationId, 1);

    await ctx.db.insert("organizationMemberships", {
      organizationId,
      userId: user._id,
      email: user.email,
      role: "owner",
      status: "active",
      updatedAt: now,
    });

    return { organizationId };
  },
});

export const inviteMember = mutation({
  args: {
    organizationId: v.id("organizations"),
    email: v.string(),
    role: organizerInviteRoleValidator,
  },
  returns: v.object({ invitationId: v.id("organizationInvitations") }),
  handler: async (ctx, args) => {
    await enforceRateLimit(ctx, "inviteMember");
    const { organization, user } = await requireInvitePermission(
      ctx,
      args.organizationId,
    );

    const email = recipient(args.email);

    // Sign-in updates the account's email and releases stale addresses.
    // A membership's original email can now belong to someone else. Only
    // active membership here changes the response to the inviter.
    const holder = await userByEmail(ctx, email);
    if (
      holder &&
      (await getActiveMembership(ctx, organization._id, holder._id))
    ) {
      throw userError(
        "That email belongs to an active member of this organization",
      );
    }

    const now = Date.now();

    // The invitation activates on the invitee's next sign-in (see
    // acceptPendingInvitations in model/users.ts). Re-inviting the same email
    // refreshes the role on the pending invitation instead of duplicating it.
    const pending = await ctx.db
      .query("organizationInvitations")
      .withIndex("by_organizationId_and_email_and_status", (q) =>
        q
          .eq("organizationId", organization._id)
          .eq("email", email)
          .eq("status", "pending"),
      )
      .unique();

    if (pending && pending.invitationEpoch !== organization.invitationEpoch) {
      await ctx.db.patch("organizationInvitations", pending._id, {
        status: "expired",
        updatedAt: now,
      });
    } else if (pending) {
      if (pending.role === args.role) return { invitationId: pending._id };
      await recordFact(ctx, organization._id, {
        kind: "invitation_role_changed",
        invitationId: pending._id,
      });
      await ctx.db.patch("organizationInvitations", pending._id, {
        deliveryId: undefined,
        role: args.role,
        invitedBy: user._id,
        updatedAt: now,
      });
      return { invitationId: pending._id };
    }

    const invitationId = await ctx.db.insert("organizationInvitations", {
      organizationId: organization._id,
      email,
      role: args.role,
      invitationEpoch: organization.invitationEpoch,
      requiresVerifiedEmail: mailMode() !== "off",
      status: "pending",
      invitedBy: user._id,
      updatedAt: now,
    });

    await ctx.db.patch("organizationInvitations", invitationId, {
      deliveryId: await queueInvitation(
        ctx,
        organization,
        invitationId,
        email,
        "issue",
      ),
    });
    return { invitationId };
  },
});

export const resendInvitation = mutation({
  args: {
    invitationId: v.id("organizationInvitations"),
    role: organizerInviteRoleValidator,
  },
  returns: v.null(),
  handler: async (ctx, { invitationId, role }) => {
    await enforceRateLimit(ctx, "inviteMember");
    const row = await ctx.db.get("organizationInvitations", invitationId);
    if (!row) throw new Error("Invitation not found");
    const { organization } = await requireInvitePermission(
      ctx,
      row.organizationId,
    );
    if (
      row.status !== "pending" ||
      row.role !== role ||
      row.invitationEpoch !== organization.invitationEpoch
    )
      throw userError("This invitation has changed.");
    if (mailMode() === "off")
      throw userError("Invitation email is not enabled.");
    await ctx.db.patch("organizationInvitations", invitationId, {
      requiresVerifiedEmail: true,
      deliveryId: await queueInvitation(
        ctx,
        organization,
        invitationId,
        row.email,
        "resend",
      ),
      updatedAt: Date.now(),
    });
  },
});

export const revokeInvitation = mutation({
  args: { invitationId: v.id("organizationInvitations") },
  returns: v.object({ invitationId: v.id("organizationInvitations") }),
  handler: async (ctx, args) => {
    await enforceRateLimit(ctx, "inviteMember");
    const invitation = await ctx.db.get(
      "organizationInvitations",
      args.invitationId,
    );
    if (!invitation) {
      throw new Error("Invitation not found");
    }

    const { organization } = await requireInvitePermission(
      ctx,
      invitation.organizationId,
    );

    if (
      invitation.status !== "pending" ||
      invitation.invitationEpoch !== organization.invitationEpoch
    ) {
      throw userError("Only pending invitations can be revoked");
    }

    await recordFact(ctx, organization._id, {
      kind: "invitation_revoked",
      invitationId: invitation._id,
    });
    await ctx.db.patch("organizationInvitations", invitation._id, {
      status: "revoked",
      updatedAt: Date.now(),
    });

    return { invitationId: invitation._id };
  },
});

export const generateProfileImageUploadUrl = mutation({
  args: { organizationId: v.id("organizations") },
  returns: v.string(),
  handler: async (ctx, args) => {
    await enforceRateLimit(ctx, "profileImageUpload");
    await requireProfilePermission(ctx, args.organizationId);
    return await ctx.storage.generateUploadUrl();
  },
});

export const updateProfileImage = mutation({
  args: {
    organizationId: v.id("organizations"),
    profileImageStorageId: v.id("_storage"),
  },
  returns: v.object({ organizationId: v.id("organizations") }),
  handler: async (ctx, args) => {
    await enforceRateLimit(ctx, "profileImageUpload");
    await requireProfilePermission(ctx, args.organizationId);

    const metadata = await ctx.db.system.get(
      "_storage",
      args.profileImageStorageId,
    );
    if (!metadata) {
      throw new Error("Uploaded image was not found");
    }

    const validationMessage = validateOrganizationProfileImageDetails({
      type: metadata.contentType,
      size: metadata.size,
    });
    if (validationMessage) {
      throw userError(validationMessage);
    }

    await ctx.db.patch("organizations", args.organizationId, {
      profileImageStorageId: args.profileImageStorageId,
      updatedAt: Date.now(),
    });

    return { organizationId: args.organizationId };
  },
});

export const updateProfile = mutation({
  args: {
    organizationId: v.id("organizations"),
    name: v.string(),
  },
  returns: v.object({ organizationId: v.id("organizations") }),
  handler: async (ctx, args) => {
    await enforceRateLimit(ctx, "renameOrganization");
    const name = cleanListingName(args.name, "Organization name");

    const { organization } = await requireProfilePermission(
      ctx,
      args.organizationId,
    );
    await renameOrganization(ctx, organization, name);

    return { organizationId: args.organizationId };
  },
});

// A direct route to the event even when it is outside the history list.
// Archive rechecks in the mutation so a stale profile cannot race a new event.
export const getArchiveBlocker = query({
  args: { organizationId: v.id("organizations") },
  returns: v.union(
    v.null(),
    v.object({
      kind: v.union(v.literal("tournament"), v.literal("convention")),
      publicCode: v.string(),
      name: v.string(),
      message: v.string(),
    }),
  ),
  handler: async (ctx, args) => {
    await requireArchivePermission(ctx, args.organizationId);
    return await organizationArchiveBlocker(ctx, args.organizationId);
  },
});

export const archiveOrganization = mutation({
  args: {
    organizationId: v.id("organizations"),
    confirmationName: v.string(),
  },
  returns: v.object({ organizationId: v.id("organizations") }),
  handler: async (ctx, args) => {
    const { organization } = await requireArchivePermission(
      ctx,
      args.organizationId,
    );
    if (args.confirmationName.trim() !== organization.name) {
      throw userError("Type the organization name to archive it");
    }

    const blocker = await organizationArchiveBlocker(ctx, args.organizationId);
    if (blocker) {
      throw userError(blocker.message);
    }
    await ctx.db.patch("organizations", args.organizationId, {
      status: "archived",
      invitationEpoch: (organization.invitationEpoch ?? 0) + 1,
      // Nothing is left to review. A restored workspace can ask again.
      pendingName: undefined,
      reviewRequestedAt: undefined,
      updatedAt: Date.now(),
    });

    return { organizationId: args.organizationId };
  },
});

async function organizationWithProfileImageUrl(
  ctx: QueryCtx,
  organization: Doc<"organizations">,
) {
  const profileImageUrl = organization.profileImageStorageId
    ? await ctx.storage.getUrl(organization.profileImageStorageId)
    : null;

  return {
    ...project(managedOrganization, organization),
    profileImageUrl,
  };
}
