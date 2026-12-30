import { v } from "convex/values";

import { mutation, query } from "../_generated/server";
import { outputLookValidator } from "../model/broadcastLooks";
import * as outputs from "../model/broadcastOutputs";
import { broadcastOutputKindValidator } from "../validators";

// The only broadcast functions an OBS page calls. It has no account.

export const match = query({
  args: { code: v.string() },
  returns: outputs.matchOutputValidator,
  handler: async (ctx, { code }) => await outputs.matchOutput(ctx, code),
});

export const timer = query({
  args: { code: v.string() },
  returns: outputs.timerOutputValidator,
  handler: async (ctx, { code }) => await outputs.timerOutput(ctx, code),
});

export const commentary = query({
  args: { code: v.string() },
  returns: outputs.commentaryOutputValidator,
  handler: async (ctx, { code }) => await outputs.commentaryOutput(ctx, code),
});

export const standings = query({
  args: { code: v.string() },
  returns: outputs.standingsOutputValidator,
  handler: async (ctx, { code }) => await outputs.standingsOutput(ctx, code),
});

export const bracket = query({
  args: { code: v.string() },
  returns: outputs.bracketOutputValidator,
  handler: async (ctx, { code }) => await outputs.bracketOutput(ctx, code),
});

export const deck = query({
  args: { code: v.string() },
  returns: outputs.deckOutputValidator,
  handler: async (ctx, { code }) => await outputs.deckOutput(ctx, code),
});

export const card = query({
  args: { code: v.string() },
  returns: outputs.cardOutputValidator,
  handler: async (ctx, { code }) => await outputs.cardOutput(ctx, code),
});

export const look = query({
  args: { kind: broadcastOutputKindValidator, code: v.string() },
  returns: v.union(v.null(), outputLookValidator),
  handler: async (ctx, { code, kind }) =>
    await outputs.lookOutput(ctx, kind, code),
});

export const reportConnected = mutation({
  args: {
    kind: broadcastOutputKindValidator,
    code: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, { code, kind }) => {
    await outputs.reportConnected(ctx, kind, code);
    return null;
  },
});
