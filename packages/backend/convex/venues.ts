import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { v } from "convex/values";
import { query } from "./_generated/server";
import { requireActiveMembership } from "./model/access";
import { requirePageSize } from "./model/pagination";
import { storedDoc } from "./model/views";

export const list = query({
  args: {
    organizationId: v.id("organizations"),
    paginationOpts: paginationOptsValidator,
  },
  returns: paginationResultValidator(storedDoc("venues")),
  handler: async (ctx, args) => {
    await requireActiveMembership(ctx, args.organizationId);
    requirePageSize(args.paginationOpts.numItems, 50);
    return ctx.db
      .query("venues")
      .withIndex("by_organizationId", (q) =>
        q.eq("organizationId", args.organizationId),
      )
      .order("desc")
      .paginate(args.paginationOpts);
  },
});
