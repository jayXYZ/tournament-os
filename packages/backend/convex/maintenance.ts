import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalAction, internalMutation } from "./_generated/server";
import type { TableNames } from "./_generated/dataModel";
import schema from "./schema";

// Every table in the schema, derived rather than hard-coded so a newly added
// table can never be forgotten here. The cast is sound because TableNames is
// generated from this same schema definition.
const allTables = Object.keys(schema.tables) as TableNames[];

// Dev-only reset. Internal so it is not callable from clients; run it from the
// repository root with `pnpm db:wipe`. An action, because the card catalog
// alone has more rows than one transaction may delete.
export const wipeAll = internalAction({
  args: {},
  returns: v.object({ deleted: v.number() }),
  handler: async (ctx) => {
    let deleted = 0;
    for (const table of allTables)
      for (;;) {
        const batch: { deleted: number; isDone: boolean } =
          await ctx.runMutation(internal.maintenance.wipeBatch, { table });
        deleted += batch.deleted;
        if (batch.isDone) break;
        // Stay under the write limit: see stagePauseMs in catalogRefresh.ts.
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    return { deleted };
  },
});

// Deletes what fits in one transaction. Some rows are large, so bound the
// bytes as well as the count.
export const wipeBatch = internalMutation({
  args: { table: v.string() },
  returns: v.object({ deleted: v.number(), isDone: v.boolean() }),
  handler: async (ctx, args) => {
    const table = args.table as TableNames;
    const { page, isDone } = await ctx.db.query(table).paginate({
      cursor: null,
      numItems: 2000,
      maximumBytesRead: 4 * 1024 * 1024,
    });
    for (const row of page) await ctx.db.delete(table, row._id);
    return { deleted: page.length, isDone };
  },
});
