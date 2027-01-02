import type { Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

type OwnerId = Id<"tournaments"> | Id<"conventions">;

async function detailsRow(ctx: QueryCtx, ownerId: OwnerId) {
  return await ctx.db
    .query("eventDetails")
    .withIndex("by_ownerId", (q) => q.eq("ownerId", ownerId))
    .unique();
}

export async function detailsMarkdown(ctx: QueryCtx, ownerId: OwnerId) {
  return (await detailsRow(ctx, ownerId))?.markdown;
}

// Undefined removes them (validDetailsMarkdown returns it for blank text).
export async function setDetailsMarkdown(
  ctx: MutationCtx,
  ownerId: OwnerId,
  markdown: string | undefined,
) {
  const row = await detailsRow(ctx, ownerId);
  if (markdown === undefined) {
    if (row) await ctx.db.delete("eventDetails", row._id);
  } else if (row) await ctx.db.patch("eventDetails", row._id, { markdown });
  else await ctx.db.insert("eventDetails", { ownerId, markdown });
}
