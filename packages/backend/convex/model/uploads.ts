import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

// Deleting a file deletes its upload, so two owners never share one.
export async function requireUnusedUpload(
  ctx: QueryCtx,
  storageId: Id<"_storage">,
) {
  const taken =
    (await ctx.db
      .query("broadcastFiles")
      .withIndex("by_storageId", (q) => q.eq("storageId", storageId))
      .first()) ??
    (await ctx.db
      .query("organizations")
      .withIndex("by_profileImageStorageId", (q) =>
        q.eq("profileImageStorageId", storageId),
      )
      .first());
  if (taken) throw new Error("This upload was already added");
}
