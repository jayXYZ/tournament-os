import { v } from "convex/values";
import { mutation, query } from "../_generated/server";
import {
  broadcastGraphic,
  configurationVersion,
  consoleView,
  sourceVersion,
} from "../broadcastValues";
import * as production from "../model/broadcast/production";
import * as projection from "../model/broadcast/projection";

const event = { tournamentId: v.id("tournaments") };
const current = { ...event, sourceId: v.id("broadcastSources") };

export const console = query({
  args: event,
  returns: consoleView,
  handler: production.consoleView,
});

export const source = query({
  args: { sourceKey: v.string(), nonce: v.string() },
  returns: broadcastGraphic,
  handler: projection.source,
});

export const enable = mutation({
  args: { ...event, expected: configurationVersion },
  returns: sourceVersion,
  handler: production.enable,
});

export const rotateSource = mutation({
  args: current,
  returns: sourceVersion,
  handler: production.rotateSource,
});

export const disable = mutation({
  args: current,
  returns: v.null(),
  handler: production.disable,
});
