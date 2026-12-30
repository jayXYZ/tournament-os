import { v } from "convex/values";

import { mutation, query } from "../_generated/server";
import * as outputs from "../model/broadcastOutputs";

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

export const reportConnected = mutation({
  args: {
    kind: v.union(v.literal("match"), v.literal("timer")),
    code: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, { code, kind }) => {
    await outputs.reportConnected(ctx, kind, code);
    return null;
  },
});
