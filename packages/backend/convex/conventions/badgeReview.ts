import { v } from "convex/values";

import { mutation, query } from "../_generated/server";
import {
  approveBadge as approve,
  pendingBadgeReviewCount,
  rejectBadge as reject,
  waitlistBadge as waitlist,
} from "../model/badgeReview";
import {
  requireBadge,
  requireConventionOrganizerAccess,
} from "../model/conventions";
import { requireRevision } from "../model/waitlist";

// The organizer's decisions on badge applications: thin adapters over
// model/badgeReview.ts, open to every active member of the organization like
// the tournament review actions. The three differ only in the verb.
const reviewMutation = (verb: typeof approve) =>
  mutation({
    args: {
      registrationId: v.id("conventionRegistrations"),
      // The filing the organizer was looking at. A withdrawal, a new
      // application or another organizer's decision replaces it.
      expectedRevision: v.optional(v.string()),
    },
    returns: v.id("conventionRegistrations"),
    handler: async (ctx, args) => {
      const badge = await requireBadge(ctx, args.registrationId);
      const { convention, user } = await requireConventionOrganizerAccess(
        ctx,
        badge.conventionId,
      );
      requireRevision(badge, args.expectedRevision);
      await verb(ctx, { convention, badge, actor: user });
      return args.registrationId;
    },
  });

export const approveBadge = reviewMutation(approve);
export const rejectBadge = reviewMutation(reject);
export const waitlistBadge = reviewMutation(waitlist);

// The Registrations tab's notification: applications nobody has decided.
export const getPendingReviewCount = query({
  args: { conventionId: v.id("conventions") },
  returns: v.object({ count: v.number(), capped: v.boolean() }),
  handler: async (ctx, args) => {
    const { convention } = await requireConventionOrganizerAccess(
      ctx,
      args.conventionId,
    );
    return await pendingBadgeReviewCount(ctx, convention);
  },
});
