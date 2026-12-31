import { v } from "convex/values";

import { mutation } from "../_generated/server";
import { expectedDeckCheck } from "../model/deckChecks";
import * as timer from "../model/timer";
import { requireMatch, requireOrganizerAccess } from "../model/tournaments";

// Thin adapters over model/timer.ts, which owns each control's validation,
// write, and audit event: the endpoint resolves organizer access and hands
// it over.

export const setRoundDuration = mutation({
  args: { tournamentId: v.id("tournaments"), durationMs: v.number() },
  returns: v.id("tournaments"),
  handler: async (ctx, args) => {
    const access = await requireOrganizerAccess(ctx, args.tournamentId);
    return await timer.setRoundDuration(ctx, access, args);
  },
});

export const setBuildDuration = mutation({
  args: { tournamentId: v.id("tournaments"), durationMs: v.number() },
  returns: v.id("tournaments"),
  handler: async (ctx, args) => {
    const access = await requireOrganizerAccess(ctx, args.tournamentId);
    return await timer.setBuildDuration(ctx, access, args);
  },
});

const expectedTimer = v.optional(
  v.object({
    roundId: v.optional(v.id("tournamentRounds")),
    revision: v.number(),
  }),
);

export const startTimer = mutation({
  args: {
    tournamentId: v.id("tournaments"),
    durationMs: v.optional(v.number()),
    expectedTimer,
  },
  returns: v.id("tournaments"),
  handler: async (ctx, args) => {
    const access = await requireOrganizerAccess(ctx, args.tournamentId);
    return await timer.startTimer(ctx, access, args);
  },
});

export const pauseTimer = mutation({
  args: { tournamentId: v.id("tournaments"), startedAt: v.number() },
  returns: v.id("tournaments"),
  handler: async (ctx, args) => {
    const access = await requireOrganizerAccess(ctx, args.tournamentId);
    return await timer.pauseTimer(ctx, access, args);
  },
});

export const resumeTimer = mutation({
  args: { tournamentId: v.id("tournaments"), startedAt: v.number() },
  returns: v.id("tournaments"),
  handler: async (ctx, args) => {
    const access = await requireOrganizerAccess(ctx, args.tournamentId);
    return await timer.resumeTimer(ctx, access, args);
  },
});

export const adjustTimer = mutation({
  args: {
    tournamentId: v.id("tournaments"),
    startedAt: v.number(),
    deltaMs: v.number(),
  },
  returns: v.id("tournaments"),
  handler: async (ctx, args) => {
    const access = await requireOrganizerAccess(ctx, args.tournamentId);
    return await timer.adjustTimer(ctx, access, args);
  },
});

export const clearTimer = mutation({
  args: {
    tournamentId: v.id("tournaments"),
    expectedTimer,
  },
  returns: v.id("tournaments"),
  handler: async (ctx, args) => {
    const access = await requireOrganizerAccess(ctx, args.tournamentId);
    return await timer.clearTimer(ctx, access, args.expectedTimer);
  },
});

// Organization members manage extensions here. Visiting judges have a
// separate first-grant-only operation in tournaments/eventStaff.
//
// expectedRevision is the match's timeExtensionRevision as the caller last
// saw it (0 when absent); when given, a write against a since-changed
// extension is refused.
const expectedRevision = v.optional(v.number());

export const setMatchTimeExtension = mutation({
  args: {
    matchId: v.id("tournamentMatches"),
    minutes: v.number(),
    reason: v.optional(v.string()),
    expectedRevision,
    expectedDeckCheck: v.optional(expectedDeckCheck),
  },
  returns: v.id("tournamentMatches"),
  handler: async (ctx, args) => {
    const match = await requireMatch(ctx, args.matchId);
    const access = await requireOrganizerAccess(ctx, match.tournamentId);
    return await timer.setMatchTimeExtension(ctx, access, match, args);
  },
});

export const clearMatchTimeExtension = mutation({
  args: {
    matchId: v.id("tournamentMatches"),
    expectedRevision,
    expectedDeckCheck: v.optional(expectedDeckCheck),
  },
  returns: v.id("tournamentMatches"),
  handler: async (ctx, args) => {
    const match = await requireMatch(ctx, args.matchId);
    const access = await requireOrganizerAccess(ctx, match.tournamentId);
    return await timer.clearMatchTimeExtension(ctx, access, match, args);
  },
});
