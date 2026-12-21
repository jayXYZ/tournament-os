import { v } from "convex/values";
import { mutation, query } from "../_generated/server";
import {
  broadcastGraphic,
  tableSelection,
  permission,
  staging,
  configurationVersion,
  consoleView,
  sourceVersion,
} from "../broadcastValues";
import * as direction from "../model/broadcast/direction";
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

const edit = { ...current, draftRevision: v.number() };
const draftVersion = v.object({ draftRevision: v.number() });
const programVersion = v.object({ programRevision: v.number() });
const assignmentId = v.id("broadcastAssignments");

export const marker = query({
  args: event,
  returns: v.union(
    v.null(),
    v.object({
      sourceId: v.id("broadcastSources"),
      candidateRevision: v.number(),
      roundId: v.id("tournamentRounds"),
      pairingRevision: v.number(),
      rewindRevision: v.number(),
      marked: v.union(v.null(), v.id("tournamentMatches")),
    }),
  ),
  handler: direction.marker,
});
export const markCandidate = mutation({
  args: {
    ...current,
    candidateRevision: v.number(),
    selection: tableSelection,
  },
  returns: v.object({ candidateRevision: v.number() }),
  handler: direction.markCandidate,
});
export const stageMatch = mutation({
  args: { ...edit, selection: tableSelection },
  returns: draftVersion.extend({ assignmentId }),
  handler: direction.stageMatch,
});
export const reviewAppearance = mutation({
  args: {
    ...edit,
    assignmentId,
    appearanceRevision: v.number(),
    permissionA: permission,
    permissionB: permission,
  },
  returns: v.object({ appearanceRevision: v.number() }),
  handler: direction.reviewAppearance,
});
export const stageGraphic = mutation({
  args: { ...edit, choice: staging },
  returns: draftVersion,
  handler: direction.stageGraphic,
});
export const take = mutation({
  args: { ...edit, programRevision: v.number() },
  returns: programVersion,
  handler: direction.take,
});
export const clear = mutation({
  args: current,
  returns: programVersion,
  handler: direction.clear,
});
