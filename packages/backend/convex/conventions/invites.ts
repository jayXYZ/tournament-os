import { v } from "convex/values";

import { mutation, query } from "../_generated/server";
import { requireConventionOrganizerAccess } from "../model/conventions";
import { inviteForConvention, issueConventionInvite } from "../model/invites";

// The organizer's side of a convention's invite link (CONTEXT.md "Invite
// Link"), mirroring tournaments/invites.ts. There is no resolver here: the
// link is the convention page's own URL plus ?invite=<code>, and the public
// convention reads take the code and answer yes or no. As for tournaments,
// managing the link carries no lifecycle gate, so a leaked code can be
// revoked at any time.

// The only query that returns the code.
export const getInviteLink = query({
  args: { conventionId: v.id("conventions") },
  returns: v.union(v.null(), v.object({ code: v.string() })),
  handler: async (ctx, args) => {
    await requireConventionOrganizerAccess(ctx, args.conventionId);
    const invite = await inviteForConvention(ctx, args.conventionId);
    return invite ? { code: invite.code } : null;
  },
});

// Creates the link if there is none, else answers the one there is, so two
// organizers creating at once cannot rotate each other's copies away.
export const createInviteLink = mutation({
  args: { conventionId: v.id("conventions") },
  returns: v.string(),
  handler: async (ctx, args): Promise<string> => {
    await requireConventionOrganizerAccess(ctx, args.conventionId);
    const existing = await inviteForConvention(ctx, args.conventionId);
    return (
      existing?.code ?? (await issueConventionInvite(ctx, args.conventionId))
    );
  },
});

// Replaces the code, which kills every previously shared copy.
export const regenerateInviteLink = mutation({
  args: { conventionId: v.id("conventions") },
  returns: v.string(),
  handler: async (ctx, args): Promise<string> => {
    await requireConventionOrganizerAccess(ctx, args.conventionId);
    return await issueConventionInvite(ctx, args.conventionId);
  },
});

// Deletes the link outright. Badges it admitted stand.
export const disableInviteLink = mutation({
  args: { conventionId: v.id("conventions") },
  returns: v.id("conventions"),
  handler: async (ctx, args) => {
    await requireConventionOrganizerAccess(ctx, args.conventionId);
    const existing = await inviteForConvention(ctx, args.conventionId);
    if (existing) {
      await ctx.db.delete(existing._id);
    }
    return args.conventionId;
  },
});
