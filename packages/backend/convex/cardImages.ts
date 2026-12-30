import { v } from "convex/values";

import { internalMutation, internalQuery } from "./_generated/server";
import { IMAGE_BUCKETS } from "./model/cardImages";

export const published = internalQuery({
  args: {},
  returns: v.boolean(),
  handler: async (ctx) =>
    (await ctx.db.query("cardImageBuckets").first()) !== null,
});

export const publish = internalMutation({
  args: { parts: v.array(v.string()) },
  returns: v.null(),
  handler: async (ctx, { parts }) => {
    if (parts.length !== IMAGE_BUCKETS)
      throw new Error("Incomplete card images");
    const existing = await ctx.db
      .query("cardImageBuckets")
      .withIndex("by_number")
      .take(IMAGE_BUCKETS);
    const byNumber = new Map(existing.map((row) => [row.number, row]));
    for (const [number, contents] of parts.entries()) {
      const old = byNumber.get(number);
      if (!old) await ctx.db.insert("cardImageBuckets", { number, contents });
      // An overlay showing a card in an unchanged bucket is left alone.
      else if (old.contents !== contents)
        await ctx.db.patch("cardImageBuckets", old._id, { contents });
    }
    return null;
  },
});
