import { v } from "convex/values";

import { query } from "../_generated/server";
import {
  publicDecklists,
  publicDecklist,
  publicRoundMatches,
  publicMatchesValidator,
  publicStandings,
} from "../model/publicResults";
import { eventPublication } from "../model/publication";
import { publicStanding } from "../model/views";

// A direct read checks both page access and its own audience. A refusal
// returns null. An admitted viewer can still receive an empty result if
// no round has been released or completed yet.
export const getPublicStandings = query({
  args: { publicCode: v.string(), inviteCode: v.optional(v.string()) },
  returns: v.union(
    v.null(),
    v.object({
      standings: v.union(
        v.null(),
        v.object({
          roundNumber: v.number(),
          roundName: v.string(),
          final: v.optional(v.boolean()),
          rows: v.array(publicStanding),
        }),
      ),
    }),
  ),
  handler: async (ctx, args) => {
    const access = await eventPublication(ctx, args);
    if (!access?.publication.standings) return null;
    const { tournament } = access;
    return { standings: await publicStandings(ctx, tournament) };
  },
});

export const getPublicMatches = query({
  args: {
    publicCode: v.string(),
    inviteCode: v.optional(v.string()),
    // Omitted for the default (latest released) round.
    roundId: v.optional(v.id("tournamentRounds")),
  },
  returns: v.union(v.null(), publicMatchesValidator),
  handler: async (ctx, args) => {
    const access = await eventPublication(ctx, args);
    if (!access?.publication.pairings) return null;
    const { tournament } = access;
    return await publicRoundMatches(ctx, tournament, args.roundId);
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

const publicCard = v.object({ name: v.string(), quantity: v.number() });
export const getPublicDecklist = query({
  args: { ...eventArgs, code: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      name: v.string(),
      maindeck: v.array(publicCard),
      sideboard: v.array(publicCard),
    }),
  ),
  handler: async (ctx, args) => {
    const access = await eventPublication(ctx, args);
    if (!access?.publication.decklists?.canView) return null;
    return await publicDecklist(ctx, access.tournament._id, args.code);
  },
});
