import { v } from "convex/values";

import { mutation, query } from "../_generated/server";
import * as trackers from "../model/tableTrackers";
import { trackerActionValidator } from "../validators";

// The native life tracker connected to a feature table. Its account needs the
// same membership as the desk.

const trackerArgs = { trackerId: v.id("tableTrackers") };

export const tables = query({
  args: {},
  returns: trackers.connectableValidator,
  handler: async (ctx) => await trackers.connectableTables(ctx),
});

export const connect = mutation({
  args: {
    featureTableId: v.id("featureTables"),
    replacing: v.union(v.id("tableTrackers"), v.null()),
  },
  returns: v.id("tableTrackers"),
  handler: async (ctx, { featureTableId, replacing }) =>
    await trackers.connectTracker(ctx, featureTableId, replacing),
});

export const state = query({
  args: trackerArgs,
  returns: trackers.trackerStateValidator,
  handler: async (ctx, { trackerId }) =>
    await trackers.trackerState(ctx, trackerId),
});

export const send = mutation({
  args: {
    ...trackerArgs,
    sequence: v.number(),
    assignmentRevision: v.number(),
    gameNumber: v.number(),
    action: trackerActionValidator,
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await trackers.sendTrackerAction(ctx, args);
    return null;
  },
});

export const reportConnected = mutation({
  args: trackerArgs,
  returns: v.null(),
  handler: async (ctx, { trackerId }) => {
    await trackers.reportTracker(ctx, trackerId);
    return null;
  },
});

export const disconnect = mutation({
  args: trackerArgs,
  returns: v.null(),
  handler: async (ctx, { trackerId }) => {
    await trackers.disconnectTracker(ctx, trackerId);
    return null;
  },
});
