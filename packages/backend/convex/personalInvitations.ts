import { admissionOpen, registrationOpen } from "./model/registrations";
import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import { deliveryStatus, mailMode, mailStatus } from "./model/invitationMail";
import {
  changeInvitation,
  invitePlayer,
  lastStart,
  invitationState,
} from "./model/personalInvitations";
import { ORGANIZER_LIST_PAGE_SIZE, requirePageSize } from "./model/pagination";
import { requireOrganizerAccess } from "./model/tournaments";
import { project, storedDoc } from "./model/views";
import { enforceRateLimit } from "./rateLimits";

const tournamentId = v.id("tournaments");
const revision = { id: v.id("personalInvitations"), version: v.number() };
const view = storedDoc("personalInvitations").pick(
  "_id",
  "email",
  "version",
  "status",
  "expiresAt",
  "listName",
  "inviteeName",
  "acceptedAt",
);

// The list may have no rows, so expose availability independently of pages.
export const canSend = query({
  args: { tournamentId },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const { tournament } = await requireOrganizerAccess(ctx, args.tournamentId);
    const organization = await ctx.db.get(
      "organizations",
      tournament.organizationId,
    );
    return (
      mailMode() !== "off" &&
      organization?.reviewStatus === "approved" &&
      registrationOpen(tournament) &&
      !tournament.pendingCleanup
    );
  },
});

export const list = query({
  args: {
    tournamentId,
    listName: v.optional(v.string()),
    paginationOpts: paginationOptsValidator,
  },
  returns: paginationResultValidator(view.extend({ delivery: mailStatus })),
  handler: async (ctx, args) => {
    const { tournament } = await requireOrganizerAccess(ctx, args.tournamentId);
    requirePageSize(args.paginationOpts.numItems, ORGANIZER_LIST_PAGE_SIZE);
    const rows = ctx.db.query("personalInvitations");
    const result = await (
      args.listName
        ? rows.withIndex("by_ownerId_and_listName", (q) =>
            q
              .eq("ownerId", args.tournamentId)
              .eq("listName", args.listName?.trim()),
          )
        : rows.withIndex("by_ownerId", (q) =>
            q.eq("ownerId", args.tournamentId),
          )
    )
      .order("desc")
      .paginate(args.paginationOpts);
    const boundary = await lastStart(ctx, tournament._id);
    const page = await Promise.all(
      result.page.map(async (row) => {
        const item = project(view, row);
        if (
          item.status === "pending" &&
          (row.lastStart !== boundary ||
            row.draftsSeated !== tournament.draftsSeated ||
            !admissionOpen(tournament))
        )
          item.status = "expired";
        return { ...item, delivery: await deliveryStatus(ctx, row.deliveryId) };
      }),
    );
    return { ...result, page };
  },
});

export const send = mutation({
  args: {
    tournamentId,
    email: v.string(),
    listName: v.optional(v.string()),
    inviteeName: v.optional(v.string()),
    draft: v.optional(v.boolean()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await enforceRateLimit(ctx, "inviteMember");
    await invitePlayer(ctx, args.tournamentId, args.email, args);
  },
});
export const sendDraft = mutation({
  args: revision,
  returns: v.null(),
  handler: async (ctx, { id, version }) => {
    await enforceRateLimit(ctx, "inviteMember");
    await changeInvitation(ctx, id, version, "send");
  },
});
export const resend = mutation({
  args: revision,
  returns: v.null(),
  handler: async (ctx, { id, version }) => {
    await enforceRateLimit(ctx, "inviteMember");
    await changeInvitation(ctx, id, version, "resend");
  },
});
export const revoke = mutation({
  args: revision,
  returns: v.null(),
  handler: async (ctx, { id, version }) => {
    await changeInvitation(ctx, id, version, "revoke");
  },
});
export const expire = internalMutation({
  args: revision,
  returns: v.null(),
  handler: async (ctx, { id, version }) => {
    const row = await ctx.db.get("personalInvitations", id);
    if (
      row?.version === version &&
      row.status === "pending" &&
      row.expiresAt <= Date.now()
    )
      await ctx.db.patch("personalInvitations", id, { status: "expired" });
  },
});

export const resolve = query({
  args: { reference: v.string() },
  returns: v.union(
    v.null(),
    v.object({ kind: v.literal("entry"), publicCode: v.string() }),
    v.object({
      kind: v.literal("check"),
      revision: v.string(),
      formRevision: v.string(),
    }),
  ),
  handler: (ctx, { reference }) => invitationState(ctx, reference),
});
