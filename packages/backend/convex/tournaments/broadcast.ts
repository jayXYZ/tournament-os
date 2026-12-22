import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { v } from "convex/values";
import { mutation, query } from "../_generated/server";
import {
  assignmentView,
  command,
  acknowledgement,
  controllerContext,
  controllerView,
  staffContext,
  claim,
  controlVersion,
  broadcastGraphic,
  tableSelection,
  permission,
  staging,
  configurationVersion,
  consoleView,
  sourceVersion,
} from "../broadcastValues";
import * as control from "../model/broadcast/control";
import * as observations from "../model/broadcast/observations";
import * as direction from "../model/broadcast/direction";
import * as production from "../model/broadcast/production";
import * as projection from "../model/broadcast/projection";

const event = { tournamentId: v.id("tournaments") };
const current = { ...event, sourceId: v.id("broadcastSources") };

export const console = query({
  args: { ...event, nonce: v.optional(v.string()) },
  returns: consoleView,
  handler: production.consoleView,
});

export const reviewedTables = query({
  args: { ...event, paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(assignmentView),
  handler: production.reviewedTables,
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

const controlled = { ...current, assignmentId, controlRevision: v.number() };
const selectControl = { ...controlled, appearanceRevision: v.number() };
export const controller = query({
  args: { context: controllerContext, nonce: v.string() },
  returns: v.union(v.null(), controllerView),
  handler: control.controller,
});
export const grantOperator = mutation({
  args: { ...selectControl, staffId: v.id("eventStaff") },
  returns: controlVersion,
  handler: control.grantOperator,
});
export const revokeOperator = mutation({
  args: controlled,
  returns: controlVersion,
  handler: control.revokeOperator,
});
export const claimController = mutation({
  args: { ...controlVersion.fields, context: staffContext },
  returns: claim,
  handler: control.claimController,
});
export const takeOver = mutation({
  args: selectControl,
  returns: claim,
  handler: control.takeOver,
});
export const observe = mutation({
  args: command,
  returns: acknowledgement,
  handler: observations.observe,
});
