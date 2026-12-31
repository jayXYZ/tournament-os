import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

// Draft for test data only. Use the UTC anniversary (clamp leap day),
// independent of later edits to the tournament or its registrations.
export async function closeConductHistory(
  ctx: MutationCtx,
  tournamentId: Id<"tournaments">,
) {
  const end = new Date(Date.now());
  const month = end.getUTCMonth();
  end.setUTCFullYear(end.getUTCFullYear() + 1);
  if (end.getUTCMonth() !== month) end.setUTCDate(0);
  await ctx.db.insert("conductRetention", {
    tournamentId,
    expiresAt: end.getTime(),
  });
}

// null means no cutoff during play. Fail closed after purge or during reset.
export async function cutoff(ctx: QueryCtx, tournament: Doc<"tournaments">) {
  if (tournament.pendingCleanup) return 0;
  if (
    tournament.lifecycle !== "completed" &&
    tournament.lifecycle !== "cancelled"
  )
    return null;
  const row = await ctx.db
    .query("conductRetention")
    .withIndex("by_tournamentId", (q) => q.eq("tournamentId", tournament._id))
    .unique();
  return row?.expiresAt ?? 0;
}

// Delete the expiry marker last so an interrupted pass is always resumable.
export async function purgeConductBatch(
  ctx: MutationCtx,
  tournamentId: Id<"tournaments">,
) {
  let count = 0;
  for (const table of [
    "conductEntries",
    "conductAccess",
    "conductSubjects",
    "conductRetention",
  ] as const) {
    const rows = await ctx.db
      .query(table)
      .withIndex("by_tournamentId", (q) => q.eq("tournamentId", tournamentId))
      .take(64 - count);
    for (const row of rows) await ctx.db.delete(table, row._id);
    count += rows.length;
    if (count === 64) return { done: false, count };
  }
  return { done: true, count };
}
