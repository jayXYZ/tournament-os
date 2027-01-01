import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { v } from "convex/values";

import { query } from "../_generated/server";
import { paymentActivityValidator, visibleAuditEvent } from "../model/auditLog";
import { ORGANIZER_LIST_PAGE_SIZE, clampPageSize } from "../model/pagination";
import { requireOrganizerAccess } from "../model/tournaments";
import { project, storedDoc } from "../model/views";

const auditRow = storedDoc("tournamentAuditEvents").pick(
  "_id",
  "_creationTime",
  "tournamentId",
  "actorUserId",
  "actorName",
  "actorRole",
  "event",
);

const visibleRow = auditRow.omit("event").extend({
  event: v.union(auditRow.fields.event, paymentActivityValidator),
});

// The tournament's audit trail, newest first. Organizer-only: the log exists
// for dispute resolution and can reference players who are no longer on the
// public roster. Every player reference was
// labelled at append time (model/auditLog.ts auditPlayerLabel), so a page
// costs exactly its rows and subscribes to nothing else.
export const listAuditEvents = query({
  args: {
    tournamentId: v.id("tournaments"),
    paginationOpts: paginationOptsValidator,
  },
  returns: paginationResultValidator(visibleRow),
  handler: async (ctx, args) => {
    const { membership } = await requireOrganizerAccess(ctx, args.tournamentId);
    // No maximumRowsRead: this walk is a plain index-equality prefix with no
    // post-index filter, so every row read is a row returned. A cap here
    // would buy no headroom — it would just equal numItems and trip on every
    // full page (rowsRead reaches the cap on the same doc that fills the
    // page), flagging a healthy page as SplitRequired/SplitRecommended and
    // making usePaginatedQuery split and re-issue it instead of settling.
    const result = await ctx.db
      .query("tournamentAuditEvents")
      .withIndex("by_tournamentId", (q) =>
        q.eq("tournamentId", args.tournamentId),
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
