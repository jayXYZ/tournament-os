import { v } from "convex/values";
import { enforceRateLimit } from "../rateLimits";
import { internalMutation, mutation, query } from "../_generated/server";
import {
  expireAnswers,
  staffFiling,
  eraseStaffFiling,
  decideSharing,
  myAnswers,
  sharedAnswers,
} from "../model/registrationFields";
import { registrationAnswers } from "../registrationValues";

const entry = { registrationId: v.id("tournamentRegistrations") };
const version = { answerId: v.id("registrationAnswers"), revision: v.number() };

export const mine = query({
  args: entry,
  returns: v.union(
    v.null(),
    v.object({ ...version, answers: registrationAnswers, shared: v.boolean() }),
  ),
  handler: (ctx, args) => myAnswers(ctx, args.registrationId),
});

export const shared = query({
  args: entry,
  returns: v.union(v.null(), registrationAnswers),
  handler: (ctx, args) => sharedAnswers(ctx, args.registrationId),
});

export const decide = mutation({
  args: {
    ...entry,
    ...version,
    decision: v.union(
      v.literal("share"),
      v.literal("withdraw"),
      v.literal("delete"),
    ),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    if (args.decision === "share")
      await enforceRateLimit(ctx, "shareRegistration");
    return decideSharing(ctx, args);
  },
});

export const expire = internalMutation({
  args: { answerId: version.answerId },
  returns: v.null(),
  handler: (ctx, { answerId }) => expireAnswers(ctx, answerId),
});

export const removable = query({
  args: entry,
  returns: v.union(v.null(), v.string()),
  handler: (ctx, args) => staffFiling(ctx, args.registrationId),
});

export const removeStaffAnswers = mutation({
  args: { ...entry, token: v.string() },
  returns: v.null(),
  handler: (ctx, args) =>
    eraseStaffFiling(ctx, args.registrationId, args.token),
});
