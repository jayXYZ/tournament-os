import { canRunBroadcast } from "@paper-pairings/shared/organizer-utils";
import { v } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import { mutation, query, type QueryCtx } from "../_generated/server";
import { canOpenWorkspace } from "../model/access";
import * as broadcasts from "../model/broadcasts";
import { shownEventName } from "../model/manualEvent";
import {
  broadcastCommentatorValidator,
  broadcastOutputKindValidator,
  broadcastPaletteValidator,
  broadcastStoredLookValidator,
} from "../validators";

// An organization's broadcasts, and the setup page of each.

const summary = v.object({
  broadcastId: v.id("broadcasts"),
  name: v.string(),
  tournament: v.union(
    v.null(),
    v.object({
      tournamentId: v.id("tournaments"),
      publicCode: v.string(),
      name: v.string(),
    }),
  ),
  // What a producer typed in while it follows no tournament, which can be a
  // match without an event name. Null while nothing is.
  manualEvent: v.union(
    v.null(),
    v.object({ name: v.union(v.string(), v.null()) }),
  ),
});

async function summarize(ctx: QueryCtx, broadcast: Doc<"broadcasts">) {
  const tournament = broadcast.tournamentId
    ? await ctx.db.get("tournaments", broadcast.tournamentId)
    : null;
  return {
    broadcastId: broadcast._id,
    name: broadcast.name,
    tournament: tournament && {
      tournamentId: tournament._id,
      publicCode: tournament.publicCode,
      name: tournament.name,
    },
    manualEvent: (await broadcasts.manualEventInUse(ctx, broadcast))
      ? { name: shownEventName(broadcast, null) }
      : null,
  };
}

export const list = query({
  args: { organizationId: v.id("organizations") },
  returns: v.array(summary),
  handler: async (ctx, { organizationId }) => {
    await broadcasts.requireBroadcastPermission(ctx, organizationId);
    const rows = await broadcasts.organizationBroadcasts(ctx, organizationId);
    return await Promise.all(rows.map((row) => summarize(ctx, row)));
  },
});

// Takes whatever the address bar holds. Null closes the page, for an unknown
// broadcast as for one the viewer may not open.
export const get = query({
  args: { broadcastId: v.string() },
  returns: v.union(
    v.null(),
    summary.extend({
      organizationId: v.id("organizations"),
      commentators: v.array(broadcastCommentatorValidator),
      outputs: v.array(
        v.object({
          outputId: v.id("broadcastOutputs"),
          label: v.string(),
          kind: broadcastOutputKindValidator,
          code: v.string(),
          palette: broadcastPaletteValidator,
          look: v.union(broadcastStoredLookValidator, v.null()),
        }),
      ),
    }),
  ),
  handler: async (ctx, args) => {
    const id = ctx.db.normalizeId("broadcasts", args.broadcastId);
    const broadcast = id && (await ctx.db.get("broadcasts", id));
    if (
      !broadcast ||
      !(await canOpenWorkspace(ctx, broadcast.organizationId, canRunBroadcast))
    )
      return null;
    const outputs = await broadcasts.broadcastOutputs(ctx, broadcast._id);
    return {
      ...(await summarize(ctx, broadcast)),
      organizationId: broadcast.organizationId,
      commentators: broadcast.commentators,
      outputs: outputs.map((output) => ({
        outputId: output._id,
        label: output.label,
        kind: output.content.kind,
        code: output.code,
        palette: output.palette,
        look: output.look ?? null,
      })),
    };
  },
});

// Separate from `get`, because every open source reports once a minute.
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

export const rename = mutation({
  args: { broadcastId: v.id("broadcasts"), name: v.string() },
  returns: v.null(),
  handler: async (ctx, { broadcastId, name }) => {
    const broadcast = await broadcasts.requireBroadcast(ctx, broadcastId);
    await broadcasts.renameBroadcast(ctx, broadcast, name);
    return null;
  },
});

// The producer saw what was typed in, and that it will be lost.
const discardManualEvent = v.optional(v.boolean());

export const follow = mutation({
  args: {
    broadcastId: v.id("broadcasts"),
    tournamentId: v.union(v.id("tournaments"), v.null()),
    expectedTournamentId: v.union(v.id("tournaments"), v.null()),
    discardManualEvent,
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { expectedTournamentId, tournamentId } = args;
    const broadcast = await broadcasts.requireBroadcast(ctx, args.broadcastId);
    await broadcasts.followTournament(
      ctx,
      broadcast,
      tournamentId,
      expectedTournamentId,
      args.discardManualEvent,
    );
    return null;
  },
});

export const remove = mutation({
  args: {
    broadcastId: v.id("broadcasts"),
    expectedTournamentId: v.union(v.id("tournaments"), v.null()),
    discardManualEvent,
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const broadcast = await broadcasts.requireBroadcast(ctx, args.broadcastId);
    broadcasts.requireSameEvent(broadcast, args.expectedTournamentId);
    await broadcasts.requireManualEventSeen(
      ctx,
      broadcast,
      args.discardManualEvent,
    );
    await broadcasts.deleteBroadcast(ctx, broadcast);
    return null;
  },
});

export const replaceCode = mutation({
  // The code being replaced.
  args: { outputId: v.id("broadcastOutputs"), code: v.string() },
  returns: v.null(),
  handler: async (ctx, { code, outputId }) => {
    const output = await broadcasts.requireOutput(ctx, outputId);
    await broadcasts.replaceOutputCode(ctx, output, code);
    return null;
  },
});
