import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { v } from "convex/values";

import { query } from "../_generated/server";
import type { Doc } from "../_generated/dataModel";
import { paymentActivityValidator, visibleAuditEvent } from "../model/auditLog";
import { ORGANIZER_LIST_PAGE_SIZE, clampPageSize } from "../model/pagination";
import {
  requireOrganizerAccess,
  type TournamentAccess,
} from "../model/tournaments";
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

function visibleRows(
  rows: Doc<"tournamentAuditEvents">[],
  { membership }: Pick<TournamentAccess, "membership">,
) {
  return rows.map((row) => ({
    ...project(auditRow, row),
    event: visibleAuditEvent(row.event, membership.role),
  }));
}

const RECENT_EVENTS = 6;

// The Overview card. A plain query rather than the first page of the log: a
// live page grows with every event, and the client then splits it and keeps
// every older piece subscribed.
export const listRecentAuditEvents = query({
  args: { tournamentId: v.id("tournaments") },
  returns: v.array(visibleRow),
  handler: async (ctx, args) => {
    const access = await requireOrganizerAccess(ctx, args.tournamentId);
    const rows = await ctx.db
      .query("tournamentAuditEvents")
      .withIndex("by_tournamentId", (q) =>
        q.eq("tournamentId", args.tournamentId),
      )
      .order("desc")
      .take(RECENT_EVENTS);
    return visibleRows(rows, access);
  },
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
    const access = await requireOrganizerAccess(ctx, args.tournamentId);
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
    return { ...result, page: visibleRows(result.page, access) };
  },
});
