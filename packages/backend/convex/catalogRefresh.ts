"use node";
import { createHash } from "node:crypto";
import { createGunzip, gzipSync } from "node:zlib";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import { api, internal } from "./_generated/api";
import { maxPreviewBytes } from "@paper-pairings/shared/decklist-coverage";
import { imageBuckets } from "./model/cardImages";
import { buildCatalog, SCRYFALL_HEADERS } from "./model/scryfall";

// Well under the 30,000 there are. Fewer means Scryfall changed something.
const MIN_IMAGES = 1000;
// Buckets for each mutation, about 400 KB.
const IMAGE_PART = 256;

const headers = {
  ...SCRYFALL_HEADERS,
  Accept: "application/json, application/gzip",
};
async function get(url: string) {
  const response = await fetch(url, {
    headers,
    redirect: "error",
    signal: AbortSignal.timeout(180000),
  });
  if (!response.ok) throw new Error("Scryfall returned " + response.status);
  return response;
}

// Relative delays keep transient Thursday failures from lasting all week.
// The normal cron and manual invocation always start at attempt zero.
const retryHours = [1, 6, 24];
export const refresh = internalAction({
  args: { retry: v.optional(v.number()) },
  returns: v.string(),
  handler: async (ctx, { retry = 0 }): Promise<string> => {
    const previous = await ctx.runQuery(api.cardCatalog.latest, {});
    // A successful manual run or another job may have recovered the feed.
    if (retry && previous && !previous.delayed) return previous.version;
    // Set when the catalog is up to date and only its pictures are missing.
    let picturesFor: string | null = null;
    try {
      const metadata = await (
        await get("https://api.scryfall.com/bulk-data/default-cards")
      ).json();
      const { jsonl_download_uri: source, compressed_size: size } = metadata;
      const updatedAt = Date.parse(metadata.updated_at);
      if (
        metadata.type !== "default_cards" ||
        typeof source !== "string" ||
        !/^https:\/\/data\.scryfall\.io\/default-cards\/default-cards-\d{14}\.jsonl\.gz$/.test(
          source,
        ) ||
        !Number.isSafeInteger(size) ||
        size <= 0 ||
        !Number.isFinite(updatedAt) ||
        updatedAt > Date.now()
      )
        throw new Error("Invalid Scryfall bulk metadata");
      if (previous && updatedAt < previous.updatedAt)
        throw new Error("Scryfall release moved backwards");
      if (previous?.contentHash && updatedAt === previous.updatedAt) {
        if (previous.delayed)
          await ctx.runMutation(internal.cardCatalog.setDelayed, {
            version: previous.version,
            contentHash: previous.contentHash,
            delayed: false,
          });
        picturesFor = previous.version;
        if (await ctx.runQuery(internal.cardImages.published, { updatedAt }))
          return previous.version;
      }
      const response = await get(source);
      if (!response.body) throw new Error("Missing Scryfall archive");
      const digest = createHash("sha256");
      let bytes = 0;
      const stream = response.body;
      async function* chunks() {
        const reader = stream.getReader();
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            bytes += value.length;
            if (bytes > size) throw new Error("Oversized Scryfall archive");
            digest.update(value);
            yield value;
          }
        } finally {
          await reader.cancel();
        }
      }
      const { parts, counts, images, sorted } = await pipeline(
        Readable.from(chunks()),
        createGunzip().setEncoding("utf8"),
        async (source) => buildCatalog(lines(source)),
      );
      if (bytes !== size || counts.some((count) => count < 1000))
        throw new Error("Incomplete Scryfall catalog");
      const json = Buffer.from(JSON.stringify(sorted));
      if (json.length > maxPreviewBytes)
        throw new Error("Oversized card preview");
      const contentHash = createHash("sha256").update(json).digest("hex");
      const gzip = new Uint8Array(gzipSync(json, { level: 9 })).buffer;
      const version =
        "scryfall-" + updatedAt + "-" + digest.digest("hex").slice(0, 16);
      const published = await ctx.runMutation(internal.cardCatalog.publish, {
        updatedAt,
        source,
        version,
        contentHash,
        gzip,
        parts,
        counts,
      });
      // Deck checks matter more than pictures, so a problem here keeps the old
      // pictures and never delays the catalog. The next refresh tries again.
      try {
        if (images.length < MIN_IMAGES) throw new Error("Too few card images");
        const buckets = imageBuckets(images);
        for (let start = 0; start < buckets.length; start += IMAGE_PART)
          await ctx.runMutation(internal.cardImages.publish, {
            updatedAt,
            start,
            parts: buckets.slice(start, start + IMAGE_PART),
          });
      } catch (error) {
        console.error("Card images were not published", error);
      }
      return published;
    } catch (error) {
      if (picturesFor) {
        console.error("Card images were not published", error);
        return picturesFor;
      }
      if (previous)
        await ctx.runMutation(internal.cardCatalog.setDelayed, {
          version: previous.version,
          contentHash: previous.contentHash,
          delayed: true,
        });
      if (retry < retryHours.length) {
        await ctx.scheduler.runAfter(
          retryHours[retry] * 60 * 60 * 1000,
          internal.catalogRefresh.refresh,
          { retry: retry + 1 },
        );
      }
      throw error;
    }
  },
});

// Consume through the end of gzip so CRC and truncation errors propagate
// before we publish. A chunk can end halfway through a JSON record.
async function* lines(stream: AsyncIterable<string>) {
  let tail = "";
  for await (const chunk of stream) {
    const rows = (tail + chunk).split("\n");
    tail = rows.pop()!;
    yield* rows;
  }
  if (tail) yield tail;
}
