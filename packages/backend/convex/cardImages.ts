import { v } from "convex/values";

import type { QueryCtx } from "./_generated/server";
import { internalMutation, internalQuery } from "./_generated/server";
import { IMAGE_BUCKETS } from "./model/cardImages";

const currentRelease = async (ctx: QueryCtx) =>
  await ctx.db.query("cardImageReleases").unique();

// Whether every picture of this export, or a later one, is in place.
export const published = internalQuery({
  args: { updatedAt: v.number() },
  returns: v.boolean(),
  handler: async (ctx, { updatedAt }) => {
    const release = await currentRelease(ctx);
    return !!release?.complete && release.updatedAt >= updatedAt;
  },
});

// One part of an export, since all of it is close to what a small deployment
// may write in a second. The first part shuts out an older export that is
// still being published, so the parts of two never mix.
export const publish = internalMutation({
  args: {
    updatedAt: v.number(),
    start: v.number(),
    parts: v.array(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, { parts, start, updatedAt }) => {
    const end = start + parts.length;
    if (end > IMAGE_BUCKETS) throw new Error("Too many card images");
    const release = await currentRelease(ctx);
    if (
      release &&
      (release.updatedAt > updatedAt ||
        // Another refresh of this export has already finished.
        (release.updatedAt === updatedAt && release.complete))
    )
      return null;
    const existing = await ctx.db
      .query("cardImageBuckets")
      .withIndex("by_number", (q) => q.gte("number", start).lt("number", end))
      .take(parts.length);
    const byNumber = new Map(existing.map((row) => [row.number, row]));
    for (const [index, contents] of parts.entries()) {
      const number = start + index;
      const old = byNumber.get(number);
      if (!old) await ctx.db.insert("cardImageBuckets", { number, contents });
      // An overlay showing a card in an unchanged bucket is left alone.
      else if (old.contents !== contents)
        await ctx.db.patch("cardImageBuckets", old._id, { contents });
    }
    const next = { updatedAt, complete: end === IMAGE_BUCKETS };
    if (release) await ctx.db.replace("cardImageReleases", release._id, next);
    else await ctx.db.insert("cardImageReleases", next);
    return null;
  },
});
