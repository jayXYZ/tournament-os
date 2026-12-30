import { v } from "convex/values";

import { mutation, query } from "../_generated/server";
import * as broadcasts from "../model/broadcasts";
import { broadcastPaletteValidator } from "../validators";

// The organization's broadcast setup page.

export const list = query({
  args: { organizationId: v.id("organizations") },
  returns: v.array(
    v.object({
      broadcastId: v.id("broadcasts"),
      name: v.string(),
      commentators: v.array(v.string()),
      tournament: v.union(
        v.null(),
        v.object({
          tournamentId: v.id("tournaments"),
          publicCode: v.string(),
          name: v.string(),
        }),
      ),
      outputs: v.array(
        v.object({
          outputId: v.id("broadcastOutputs"),
          label: v.string(),
          kind: v.union(v.literal("match"), v.literal("timer")),
          code: v.string(),
          palette: broadcastPaletteValidator,
        }),
      ),
    }),
  ),
  handler: async (ctx, { organizationId }) => {
    await broadcasts.requireBroadcastPermission(ctx, organizationId);
    const rows = await broadcasts.organizationBroadcasts(ctx, organizationId);
    return await Promise.all(
      rows.map(async (row) => {
        const tournament = row.tournamentId
          ? await ctx.db.get("tournaments", row.tournamentId)
          : null;
        const outputs = await broadcasts.broadcastOutputs(ctx, row._id);
        return {
          broadcastId: row._id,
          name: row.name,
          commentators: row.commentators,
          tournament: tournament && {
            tournamentId: tournament._id,
            publicCode: tournament.publicCode,
            name: tournament.name,
          },
          outputs: outputs.map((output) => ({
            outputId: output._id,
            label: output.label,
            kind: output.content.kind,
            code: output.code,
            palette: output.palette,
          })),
        };
      }),
    );
  },
});

// Separate from `list`, because every open source reports once a minute.
export const connections = query({
  args: { broadcastId: v.id("broadcasts") },
  returns: v.array(
    v.object({ outputId: v.id("broadcastOutputs"), seenAt: v.number() }),
  ),
  handler: async (ctx, { broadcastId }) => {
    await broadcasts.requireBroadcast(ctx, broadcastId);
    const rows = [];
    for (const output of await broadcasts.broadcastOutputs(ctx, broadcastId)) {
      const connection = await broadcasts.connectionFor(ctx, output._id);
      if (connection)
        rows.push({ outputId: output._id, seenAt: connection.seenAt });
    }
    return rows;
  },
});

export const create = mutation({
  args: { organizationId: v.id("organizations"), name: v.string() },
  returns: v.id("broadcasts"),
  handler: async (ctx, { name, organizationId }) => {
    await broadcasts.requireBroadcastPermission(ctx, organizationId);
    return await broadcasts.createBroadcast(ctx, organizationId, name);
  },
});

export const update = mutation({
  args: {
    broadcastId: v.id("broadcasts"),
    name: v.optional(v.string()),
    commentators: v.optional(v.array(v.string())),
  },
  returns: v.null(),
  handler: async (ctx, { broadcastId, ...changes }) => {
    const broadcast = await broadcasts.requireBroadcast(ctx, broadcastId);
    await broadcasts.updateBroadcast(ctx, broadcast, changes);
    return null;
  },
});

export const follow = mutation({
  args: {
    broadcastId: v.id("broadcasts"),
    tournamentId: v.union(v.id("tournaments"), v.null()),
    expectedTournamentId: v.union(v.id("tournaments"), v.null()),
  },
  returns: v.null(),
  handler: async (ctx, { broadcastId, expectedTournamentId, tournamentId }) => {
    const broadcast = await broadcasts.requireBroadcast(ctx, broadcastId);
    await broadcasts.followTournament(
      ctx,
      broadcast,
      tournamentId,
      expectedTournamentId,
    );
    return null;
  },
});

export const remove = mutation({
  args: { broadcastId: v.id("broadcasts") },
  returns: v.null(),
  handler: async (ctx, { broadcastId }) => {
    const broadcast = await broadcasts.requireBroadcast(ctx, broadcastId);
    await broadcasts.deleteBroadcast(ctx, broadcast);
    return null;
  },
});

export const setPalette = mutation({
  args: {
    outputId: v.id("broadcastOutputs"),
    palette: broadcastPaletteValidator,
  },
  returns: v.null(),
  handler: async (ctx, { outputId, palette }) => {
    await broadcasts.requireOutput(ctx, outputId);
    await ctx.db.patch("broadcastOutputs", outputId, {
      palette,
      updatedAt: Date.now(),
    });
    return null;
  },
});

export const replaceCode = mutation({
  args: { outputId: v.id("broadcastOutputs") },
  returns: v.null(),
  handler: async (ctx, { outputId }) => {
    const output = await broadcasts.requireOutput(ctx, outputId);
    await broadcasts.replaceOutputCode(ctx, output);
    return null;
  },
});
