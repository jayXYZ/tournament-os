import { v } from "convex/values";
import {
  bucketCount,
  bucketNumbers,
  constructedFormats,
  maxCompressedBytes,
  readCatalog,
} from "@paper-pairings/shared/decklist-coverage";
import type { Boards } from "@paper-pairings/shared/decklist";
import { internalMutation, query, type QueryCtx } from "./_generated/server";

const release = {
  source: v.string(),
  counts: v.array(v.number()),
  contentHash: v.optional(v.string()),
  delayed: v.optional(v.boolean()),
  version: v.string(),
  updatedAt: v.number(),
};

async function currentRelease(ctx: QueryCtx) {
  return ctx.db.query("cardReleases").unique();
}
// Lightweight public provenance for organizers and refresh comparisons.
export const latest = query({
  args: {},
  returns: v.union(v.object(release), v.null()),
  handler: async (ctx) => {
    const row = await currentRelease(ctx);
    return (
      row && {
        contentHash: row.contentHash,
        version: row.version,
        delayed: row.delayed,
        updatedAt: row.updatedAt,
        source: row.source,
        counts: row.counts,
      }
    );
  },
});

// A failed download must never make a previous release authoritative for
// refusals. Check both identifiers because the first preview publication
// can upgrade a release without changing the archive version.
export const setDelayed = internalMutation({
  args: {
    version: v.string(),
    contentHash: v.optional(v.string()),
    delayed: v.boolean(),
  },
  returns: v.null(),
  handler: async (ctx, { version, contentHash, delayed }) => {
    const row = await currentRelease(ctx);
    if (
      row?.version === version &&
      row.contentHash === contentHash &&
      !!row.delayed !== delayed
    )
      await ctx.db.patch("cardReleases", row._id, {
        delayed: delayed || undefined,
      });
    return null;
  },
});

export const publish = internalMutation({
  args: {
    ...release,
    contentHash: v.string(),
    gzip: v.bytes(),
    parts: v.array(v.string()),
  },
  returns: v.string(),
  handler: async (ctx, { parts, gzip, ...next }) => {
    const previous = await currentRelease(ctx);
    if (
      previous &&
      (previous.updatedAt > next.updatedAt ||
        (previous.updatedAt === next.updatedAt && previous.contentHash))
    )
      return previous.version;
    if (
      !/^[0-9a-f]{64}$/.test(next.contentHash) ||
      gzip.byteLength < 18 ||
      gzip.byteLength > maxCompressedBytes ||
      parts.length !== bucketCount ||
      next.counts.length !== constructedFormats.length ||
      next.counts.some(
        (count, i) =>
          count < 1000 || (previous && count < previous.counts[i] * 0.6),
      )
    )
      throw new Error("Incomplete card release");
    // A price-only export advances provenance without touching either index.
    if (previous?.contentHash !== next.contentHash) {
      const preview = await ctx.db.query("cardPreviews").unique();
      const data = { contentHash: next.contentHash, gzip };
      if (preview) await ctx.db.replace("cardPreviews", preview._id, data);
      else await ctx.db.insert("cardPreviews", data);
      const existing = await ctx.db
        .query("cardBuckets")
        .withIndex("by_number")
        .take(bucketCount);
      const byNumber = new Map(existing.map((row) => [row.number, row]));
      for (const [number, contents] of parts.entries()) {
        const old = byNumber.get(number);
        if (!old) await ctx.db.insert("cardBuckets", { number, contents });
        else if (old.contents !== contents)
          await ctx.db.patch("cardBuckets", old._id, { contents });
      }
    }
    if (previous) await ctx.db.replace("cardReleases", previous._id, next);
    else await ctx.db.insert("cardReleases", next);
    return next.version;
  },
});

// One-shot read. If publication raced the metadata subscription, the
// caller must wait for the new hash rather than cache mislabeled bytes.
export const preview = query({
  args: { contentHash: v.string() },
  returns: v.union(v.null(), v.bytes()),
  handler: async (ctx, { contentHash }) => {
    const row = await ctx.db.query("cardPreviews").unique();
    return row?.contentHash === contentHash ? row.gzip : null;
  },
});

// One consistent read per submission or review page. Only fetch buckets
// containing submitted names, without shipping the catalog in player views.
export async function catalogFor(
  ctx: QueryCtx,
  lists: Boards[],
  companionHeader?: string,
) {
  const release = await currentRelease(ctx);
  if (!release) return null;
  const buckets = await Promise.all(
    bucketNumbers(lists, companionHeader).map((number) =>
      ctx.db
        .query("cardBuckets")
        .withIndex("by_number", (q) => q.eq("number", number))
        .unique(),
    ),
  );
  if (buckets.some((bucket) => !bucket)) return null;
  return readCatalog({ ...release, parts: buckets.map((b) => b!.contents) });
}
