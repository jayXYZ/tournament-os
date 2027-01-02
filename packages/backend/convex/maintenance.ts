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
  handler: async (ctx) => {
    let deleted = 0;
    for (;;) {
      const batch: number = await ctx.runMutation(
        internal.maintenance.wipeBatch,
        {},
      );
      if (batch === 0) return { deleted };
      deleted += batch;
    }
  },
});

// Deletes what fits in one transaction. Returns zero once nothing is left.
export const wipeBatch = internalMutation({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    let deleted = 0;
    for (const table of allTables) {
      for (;;) {
        const rows = await ctx.db.query(table).take(500);
        for (const row of rows) await ctx.db.delete(table, row._id);
        deleted += rows.length;
        const { documentsWritten, bytesRead } =
          await ctx.meta.getTransactionMetrics();
        if (
          deleted >= 4000 ||
          documentsWritten.remaining < 1000 ||
          bytesRead.remaining < 8 * 1024 * 1024
        )
          return deleted;
        if (rows.length < 500) break;
      }
    }
    return deleted;
  },
});
