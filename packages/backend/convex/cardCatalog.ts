import { v } from "convex/values";
import {
  maxCompressedBytes,
  type Catalog,
  type CatalogRow,
} from "@paper-pairings/shared/decklist-coverage";
import { cardNameKey, type Boards } from "@paper-pairings/shared/decklist";
import { internal } from "./_generated/api";
import { internalMutation, query, type QueryCtx } from "./_generated/server";
import { DATABASE_IO_BATCH_SIZE, mapAsyncInBatches } from "./model/batching";
import { completeCounts } from "./model/scryfall";
import { cardEntry } from "./validators";

const release = {
  source: v.string(),
  counts: v.array(v.number()),
  contentHash: v.optional(v.string()),
  delayed: v.optional(v.boolean()),
  version: v.string(),
  updatedAt: v.number(),
};

export async function currentRelease(ctx: QueryCtx) {
  return ctx.db.query("cardReleases").unique();
}
// Lightweight public provenance for organizers and refresh comparisons.
export const latest = query({
  args: {},
  returns: v.union(
    v.object({
      ...release,
      missed: v.optional(v.number()),
      rechecking: v.optional(v.boolean()),
    }),
    v.null(),
  ),
  handler: async (ctx) => {
    const row = await currentRelease(ctx);
    return (
      row && {
        contentHash: row.contentHash,
        version: row.version,
        delayed: row.delayed,
        missed: row.missed,
        rechecking: row.rechecking,
        updatedAt: row.updatedAt,
        source: row.source,
        counts: row.counts,
      }
    );
  },
});

// A failed download must never make a previous release authoritative for
// refusals. Check both identifiers because the first preview publication
// can upgrade a release without changing the archive version. Another import
// may have published meanwhile. That release is fine unless it is older than
// the export that failed.
export const setDelayed = internalMutation({
  args: {
    version: v.optional(v.string()),
    contentHash: v.optional(v.string()),
    delayed: v.boolean(),
    missed: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, { version, contentHash, delayed, ...args }) => {
    const row = await currentRelease(ctx);
    if (!row) return null;
    const missed = Math.max(args.missed ?? 0, row.missed ?? 0);
    const behind = missed > row.updatedAt;
    const same = row.version === version && row.contentHash === contentHash;
    if (delayed ? same || behind : same && !behind)
      await ctx.db.patch("cardReleases", row._id, {
        delayed: delayed || undefined,
        missed: behind ? missed : undefined,
      });
    return null;
  },
});

// Writes one batch of an import. Nothing reads it until publish switches to
// its generation. The first batch omits the generation and claims the next
// one. Concurrent imports conflict on that read, so they never share one.
export const stage = internalMutation({
  args: { generation: v.optional(v.number()), entries: v.array(cardEntry) },
  returns: v.number(),
  handler: async (ctx, { generation, entries }) => {
    if (generation === undefined) {
      const newest = await ctx.db
        .query("cardEntries")
        .withIndex("by_generation_and_nameKey")
        .order("desc")
        .first();
      const current = await currentRelease(ctx);
      generation =
        Math.max(newest?.generation ?? 0, current?.generation ?? 0) + 1;
    }
    for (const entry of entries)
      await ctx.db.insert("cardEntries", { ...entry, generation });
    return generation;
  },
});

export const publish = internalMutation({
  args: {
    ...release,
    contentHash: v.string(),
    gzip: v.bytes(),
    // The staged rows. Omit when the gameplay content is unchanged.
    generation: v.optional(v.number()),
  },
  returns: v.string(),
  handler: async (ctx, { generation, gzip, ...next }) => {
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
      !completeCounts(next.counts, previous?.counts)
    )
      throw new Error("Incomplete card release");
    const missed = previous?.missed ?? 0;
    const behind = missed > next.updatedAt && { delayed: true, missed };
    // A price-only export advances provenance and keeps the same rows.
    if (previous && previous.contentHash === next.contentHash) {
      await ctx.db.replace("cardReleases", previous._id, {
        ...next,
        ...behind,
        generation: previous.generation,
        rechecking: previous.rechecking,
      });
      return next.version;
    }
    // Another import finished first and may already have cleared these rows.
    if (
      generation === undefined ||
      (previous && generation <= previous.generation)
    )
      throw new Error("Superseded card release");
    const preview = await ctx.db.query("cardPreviews").unique();
    const data = { contentHash: next.contentHash, gzip };
    if (preview) await ctx.db.replace("cardPreviews", preview._id, data);
    else await ctx.db.insert("cardPreviews", data);
    const row = { ...next, ...behind, generation, rechecking: true };
    if (previous) await ctx.db.replace("cardReleases", previous._id, row);
    else await ctx.db.insert("cardReleases", row);
    await ctx.scheduler.runAfter(0, internal.cardCatalog.clearStale, {});
    await ctx.scheduler.runAfter(
      0,
      internal.tournaments.decklists.recheckActive,
      { lifecycle: "upcoming", cursor: null, generation },
    );
    return next.version;
  },
});

// Drops replaced rows and any left by an import that never published. Newer
// generations may belong to an import still in progress, so if one is
// abandoned it stays unread until the next release with new content.
const clearBatch = 2000;
export const clearStale = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const current = await currentRelease(ctx);
    if (!current) return null;
    const rows = await ctx.db
      .query("cardEntries")
      .withIndex("by_generation_and_nameKey", (q) =>
        q.lt("generation", current.generation),
      )
      .take(clearBatch);
    for (const row of rows) await ctx.db.delete("cardEntries", row._id);
    // Leave room for other writes: see stagePauseMs in catalogRefresh.ts.
    if (rows.length === clearBatch)
      await ctx.scheduler.runAfter(250, internal.cardCatalog.clearStale, {});
    return null;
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

// Every card name these lists can look up, each once.
export function submittedKeys(lists: Boards[], companionHeader?: string) {
  const keys = new Set(
    lists.flatMap(({ maindeck, sideboard }) =>
      [...maindeck, ...sideboard].map(({ name }) => cardNameKey(name)),
    ),
  );
  if (companionHeader) keys.add(cardNameKey(companionHeader));
  return keys;
}

// The catalog limited to the submitted names, read at one instant with the
// release it belongs to. A name with no row is unknown.
export async function catalogFor(
  ctx: QueryCtx,
  lists: Boards[],
  companionHeader?: string,
): Promise<Catalog | null> {
  const release = await currentRelease(ctx);
  if (!release) return null;
  const { version, updatedAt, delayed, generation } = release;
  const rows = await mapAsyncInBatches(
    [...submittedKeys(lists, companionHeader)],
    DATABASE_IO_BATCH_SIZE,
    (nameKey) =>
      ctx.db
        .query("cardEntries")
        .withIndex("by_generation_and_nameKey", (q) =>
          q.eq("generation", generation).eq("nameKey", nameKey),
        )
        .unique(),
  );
  const cards = new Map<string, CatalogRow>();
  for (const row of rows)
    if (row)
      cards.set(row.nameKey, [
        row.name,
        row.legality,
        row.limit,
        row.canonical,
        row.companionRestriction,
      ]);
  return { version, updatedAt, delayed, cards };
}
