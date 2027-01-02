import { v } from "convex/values";

import { query } from "../_generated/server";
import {
  publicDecklists,
  publicDecklist,
  publishedDecklistValidator,
  publicRoundMatches,
  publicMatchesValidator,
  publicStandings,
  publicStandingsValidator,
} from "../model/publicResults";
import { eventPublication, standingsEvent } from "../model/publication";

// A direct read checks both page access and its own audience. A refusal
// returns null. An admitted viewer can still receive an empty result if
// no round has been released or completed yet. Players subscribe to this too
// whenever anyone may read the standings (publicationView standingsOpen), so
// it must not read the viewer's identity on that path.
export const getPublicStandings = query({
  args: { publicCode: v.string(), inviteCode: v.optional(v.string()) },
  returns: v.union(v.null(), v.object({ standings: publicStandingsValidator })),
  handler: async (ctx, args) => {
    const tournament = await standingsEvent(ctx, args);
    return tournament && { standings: await publicStandings(ctx, tournament) };
  },
});

export const getPublicMatches = query({
  args: {
    publicCode: v.string(),
    inviteCode: v.optional(v.string()),
    // Omitted for the default (latest released) round.
    roundId: v.optional(v.id("tournamentRounds")),
    // Omitted for the whole round (tournamentMatches.slice).
    slice: v.optional(v.number()),
  },
  returns: v.union(v.null(), publicMatchesValidator),
  handler: async (ctx, args) => {
    const access = await eventPublication(ctx, args);
    if (!access?.publication.pairings) return null;
    const { tournament } = access;
    return await publicRoundMatches(ctx, tournament, args.roundId, args.slice);
  },
});

const eventArgs = {
  publicCode: v.string(),
  inviteCode: v.optional(v.string()),
};

export const listPublicDecklists = query({
  args: { ...eventArgs, search: v.optional(v.string()) },
  returns: v.union(
    v.null(),
    v.array(v.object({ code: v.string(), name: v.string() })),
  ),
  handler: async (ctx, args) => {
    const access = await eventPublication(ctx, args);
    if (!access?.publication.decklists?.canView) return null;
    return await publicDecklists(ctx, access.tournament._id, args.search ?? "");
  },
});

export const getPublicDecklist = query({
  args: { ...eventArgs, code: v.string() },
  returns: publishedDecklistValidator,
  handler: async (ctx, args) => {
    const access = await eventPublication(ctx, args);
    if (!access?.publication.decklists?.canView) return null;
    return await publicDecklist(ctx, access.tournament._id, args.code);
  },
});
