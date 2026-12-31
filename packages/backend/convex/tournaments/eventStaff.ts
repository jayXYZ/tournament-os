import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { v } from "convex/values";
import { mutation, query } from "../_generated/server";
import { enforceRateLimit } from "../rateLimits";
import * as staff from "../model/eventStaff";
import * as tables from "../model/staffTables";
import { eventStaffRole, tournamentPhaseBestOfValidator } from "../validators";

const tournamentId = v.id("tournaments");
const assignmentId = v.id("eventStaff");
const link = v.string();
const role = eventStaffRole;
const edit = { matchId: v.id("tournamentMatches"), expected: v.string() };

export const issueCode = mutation({
  args: {},
  returns: v.string(),
  handler: async (ctx) => {
    await enforceRateLimit(ctx, "eventStaffCode");
    return staff.issueCode(ctx);
  },
});
export const mine = query({
  args: { paginationOpts: paginationOptsValidator },
  returns: paginationResultValidator(
    v.object({ name: v.string(), role, link }),
  ),
  handler: staff.mine,
});
export const manage = query({
  args: { tournamentId },
  returns: v.union(
    v.null(),
    v.array(
      v.object({
        assignmentId,
        role,
        name: v.string(),
        account: v.union(v.number(), v.null()),
      }),
    ),
  ),
  handler: staff.manage,
});
export const assign = mutation({
  args: { tournamentId, role, code: v.string() },
  returns: assignmentId,
  handler: async (ctx, args) => {
    await enforceRateLimit(ctx, "assignEventStaff");
    return staff.assign(ctx, args);
  },
});
export const revoke = mutation({
  args: { tournamentId, assignmentId },
  returns: v.null(),
  handler: staff.revoke,
});
export const board = query({
  args: { link },
  returns: v.union(
    v.null(),
    v.object({
      name: v.string(),
      role,
      round: v.union(
        v.null(),
        v.object({
          name: v.string(),
          bestOf: tournamentPhaseBestOfValidator,
          allowDraws: v.boolean(),
          tables: v.array(
            v.object({
              table: v.number(),
              players: v.array(
                v.object({ name: v.string(), wins: v.optional(v.number()) }),
              ),
              draws: v.optional(v.number()),
              pending: v.boolean(),
              minutes: v.number(),
              edit: v.union(v.null(), v.object(edit)),
            }),
          ),
        }),
      ),
    }),
  ),
  handler: tables.board,
});
export const grantTime = mutation({
  args: { link, ...edit, minutes: v.number(), reason: v.string() },
  returns: v.null(),
  handler: tables.grantTime,
});
export const recordScore = mutation({
  args: {
    link,
    ...edit,
    first: v.number(),
    second: v.number(),
    draws: v.number(),
  },
  returns: v.null(),
  handler: tables.recordScore,
});
