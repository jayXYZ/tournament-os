import { v } from "convex/values";

import { internalMutation, mutation, query } from "./_generated/server";
import { userError } from "./model/errors";
import { requireDayAhead } from "./model/onDemand";
import {
  requestNextSession,
  requireRepeatable,
  seriesByPublicCode,
  splitSessionName,
} from "./model/series";
import {
  openNextSession,
  seriesPage,
  viewSeries,
} from "./model/seriesSessions";
import { requireOrganizerAccess } from "./model/tournaments";

// The page a series link opens (CONTEXT.md "Series"). Unknown and hidden
// series answer alike.
export const get = query({
  args: { publicCode: v.string(), inviteCode: v.optional(v.string()) },
  returns: v.union(v.null(), seriesPage),
  handler: async (ctx, { publicCode, inviteCode }) => {
    const series = await seriesByPublicCode(ctx, publicCode);
    return series && (await viewSeries(ctx, series, inviteCode));
  },
});

// The series an organizer's session belongs to.
export const forTournament = query({
  args: { tournamentId: v.id("tournaments") },
  returns: v.union(
    v.null(),
    v.object({
      name: v.string(),
      publicCode: v.string(),
      repeats: v.boolean(),
    }),
  ),
  handler: async (ctx, { tournamentId }) => {
    const { tournament } = await requireOrganizerAccess(ctx, tournamentId);
    const series =
      tournament.seriesId &&
      (await ctx.db.get("eventSeries", tournament.seriesId));
    return series
      ? {
          name: splitSessionName(tournament.name).base,
          publicCode: series.publicCode,
          repeats: series.repeats,
        }
      : null;
  },
});

export const setRepeats = mutation({
  args: { tournamentId: v.id("tournaments"), repeats: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { tournamentId, repeats }) => {
    const { tournament } = await requireOrganizerAccess(ctx, tournamentId);
    if (!tournament.seriesId)
      throw userError("Only on-demand events can repeat.");
    if (repeats) {
      requireRepeatable(tournament);
      requireDayAhead(tournament.onDemand!);
    }
    await ctx.db.patch("eventSeries", tournament.seriesId, {
      repeats,
      updatedAt: Date.now(),
    });
    // Nothing may be open: the last session filled, or was cancelled.
    if (repeats) await requestNextSession(ctx, tournament);
    return null;
  },
});

export const openNext = internalMutation({
  args: { seriesId: v.id("eventSeries") },
  returns: v.null(),
  handler: async (ctx, { seriesId }) => {
    await openNextSession(ctx, seriesId);
    return null;
  },
});
