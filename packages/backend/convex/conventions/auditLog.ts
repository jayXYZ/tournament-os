import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { v } from "convex/values";

import { query } from "../_generated/server";
import { paymentActivityValidator, visibleAuditEvent } from "../model/auditLog";
import { requireConventionOrganizerAccess } from "../model/conventions";
import { ORGANIZER_LIST_PAGE_SIZE, clampPageSize } from "../model/pagination";
import { project, storedDoc } from "../model/views";

const auditRow = storedDoc("conventionAuditEvents").pick(
  "_id",
  "_creationTime",
  "conventionId",
  "actorUserId",
  "actorName",
  "actorRole",
  "event",
);

// The convention's audit trail, newest first. Organizer-only, mirroring
// tournaments/auditLog.ts. Player references are labelled at append time.
export const listAuditEvents = query({
  args: {
    conventionId: v.id("conventions"),
    paginationOpts: paginationOptsValidator,
  },
  returns: paginationResultValidator(
    auditRow.omit("event").extend({
      event: v.union(auditRow.fields.event, paymentActivityValidator),
    }),
  ),
  handler: async (ctx, args) => {
    const { membership } = await requireConventionOrganizerAccess(
      ctx,
      args.conventionId,
    );
    const result = await ctx.db
      .query("conventionAuditEvents")
      .withIndex("by_conventionId", (q) =>
        q.eq("conventionId", args.conventionId),
      )
      .order("desc")
      .paginate({
        ...args.paginationOpts,
        numItems: clampPageSize(
          args.paginationOpts.numItems,
          ORGANIZER_LIST_PAGE_SIZE,
        ),
      });
    return {
      ...result,
      page: result.page.map((row) => ({
        ...project(auditRow, row),
        event: visibleAuditEvent(row.event, membership.role),
      })),
    };
  },
});
