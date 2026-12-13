import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { v } from "convex/values";
import { internal } from "../_generated/api";
import { internalMutation, mutation, query } from "../_generated/server";
import {
  subject,
  correction,
  issue,
  change,
  tableContext,
  outcome,
} from "../conductValues";
import { canOpenWorkspace, currentUserOrNull } from "../model/access";
import * as conduct from "../model/conduct";
import { cutoff, purgeConductBatch } from "../model/conductRetention";

export const record = mutation({
  args: issue.fields,
  returns: v.id("conductEntries"),
  handler: conduct.record,
});
export const correct = mutation({
  args: correction.fields,
  returns: v.id("conductEntries"),
  handler: conduct.correct,
});

// This subscription only keeps an open dialog tied to the authorized session.
// No reactive query returns private history, even on the first render.
export const session = query({
  args: subject,
  returns: v.union(
    v.null(),
    v.object({
      viewer: v.id("users"),
      name: v.string(),
      live: v.boolean(),
      expiresAt: v.union(v.null(), v.number()),
    }),
  ),
  handler: async (ctx, args) => {
    const tournament = await ctx.db.get(args.tournamentId);
    const user = await currentUserOrNull(ctx);
    if (
      !user ||
      !tournament ||
      !(await canOpenWorkspace(ctx, tournament.organizationId))
    )
      return null;
    const entrant = await ctx.db.get(args.registrationId);
    if (
      entrant?.tournamentId !== args.tournamentId ||
      entrant.entryStatus !== "confirmed"
    )
      return null;
    const expiresAt = await cutoff(ctx, tournament);
    if (expiresAt !== null && expiresAt <= Date.now()) return null;
    return {
      viewer: user._id,
      name: tournament.name,
      live: tournament.lifecycle === "in_progress",
      expiresAt,
    };
  },
});

export const priorEvents = mutation({
  args: { ...subject, paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(
    v.object({
      ...subject,
      name: v.string(),
      startDate: v.number(),
      expiresAt: v.union(v.number(), v.null()),
    }),
  ),
  handler: conduct.directory,
});

export const history = mutation({
  args: {
    ...subject,
    prior: v.optional(v.object(subject)),
    paginationOpts: paginationOptsValidator,
  },
  returns: paginationResultValidator(
    v.object({
      id: v.id("conductEntries"),
      at: v.number(),
      actor: v.string(),
      originalId: v.id("conductEntries"),
      change,
      supersededBy: v.optional(v.id("conductEntries")),
      context: v.optional(tableContext),
      outcome,
      rewound: v.boolean(),
      tableRemoved: v.boolean(),
    }),
  ),
  handler: conduct.history,
});

export const purgeExpired = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const row = await ctx.db
      .query("conductRetention")
      .withIndex("by_expiresAt", (q) => q.lte("expiresAt", Date.now()))
      .first();
    if (row) {
      await purgeConductBatch(ctx, row.tournamentId);
      await ctx.scheduler.runAfter(
        0,
        internal.tournaments.conduct.purgeExpired,
        {},
      );
    }
    return null;
  },
});
