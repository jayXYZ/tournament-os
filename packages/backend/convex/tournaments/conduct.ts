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
import { penalty } from "../model/conductOutcomes";
import { registrationDisqualifyEffect } from "../model/registrations";
import { requireCurrentPhase } from "../model/phases";
import { playerMatchInRound } from "../model/tournaments";
import { cutoff, purgeConductBatch } from "../model/conductRetention";

export const record = mutation({
  args: { ...issue.fields, penalty: v.optional(penalty) },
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
      confirmed: v.boolean(),
      matchId: v.optional(v.id("tournamentMatches")),
      tableNumber: v.optional(v.number()),
      canDisqualify: v.boolean(),
      expiresAt: v.union(v.null(), v.number()),
    }),
  ),
  handler: async (ctx, args) => {
    const tournament = await ctx.db.get("tournaments", args.tournamentId);
    const user = await currentUserOrNull(ctx);
    if (
      !user ||
      !tournament ||
      tournament.format === "registration only" ||
      !(await canOpenWorkspace(ctx, tournament.organizationId))
    )
      return null;
    const entrant = await ctx.db.get(
      "tournamentRegistrations",
      args.registrationId,
    );
    if (entrant?.tournamentId !== args.tournamentId) return null;
    const confirmed = entrant.entryStatus === "confirmed";
    const live = confirmed && tournament.lifecycle === "in_progress";
    const expiresAt = await cutoff(ctx, tournament);
    const phase = live ? await requireCurrentPhase(ctx, tournament._id) : null;
    const round =
      phase?.phaseCurrentRound &&
      (await ctx.db.get("tournamentRounds", phase.phaseCurrentRound));
    const pair =
      round?.roundStatus === "in_progress"
        ? await playerMatchInRound(ctx, entrant._id, round._id)
        : null;
    return {
      tableNumber: pair?.match.tableNumber,
      matchId: pair?.myRow.opponentPlayerId ? pair.match._id : undefined,
      canDisqualify:
        registrationDisqualifyEffect(tournament.lifecycle, entrant) !== null,
      viewer: user._id,
      name: tournament.name,
      live,
      confirmed,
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
      corrected: v.boolean(),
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

export const awards = mutation({
  args: { ...subject, paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(
    v.object({
      auditEventId: v.id("tournamentAuditEvents"),
      at: v.number(),
      actor: v.union(v.string(), v.null()),
      kind: v.union(
        v.literal("dq"),
        v.literal("forfeit"),
        v.literal("no_show"),
      ),
      roundNumber: v.optional(v.number()),
      tableNumber: v.optional(v.number()),
      matchId: v.optional(v.id("tournamentMatches")),
    }),
  ),
  handler: conduct.awards,
});
