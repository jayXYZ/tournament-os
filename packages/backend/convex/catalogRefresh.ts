"use node";
import { createHash } from "node:crypto";
import { createGunzip, gzipSync } from "node:zlib";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { setTimeout } from "node:timers/promises";
import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import { api, internal } from "./_generated/api";
import {
  maxPreviewBytes,
  previewJson,
} from "@paper-pairings/shared/decklist-coverage";
import { buildCatalog, cardEntries, completeCounts } from "./model/scryfall";

const headers = {
  "User-Agent": "PaperPairings/1.0 (tournament decklist checks)",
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
// Well under the 8,192 array items and 16,000 writes one mutation allows.
const stageBatch = 2000;
// A deployment may write only 4 MiB per second. Back to back, these batches
// can pass that, and every retry would fail the same way.
const stagePauseMs = 250;
export const refresh = internalAction({
  args: {
    retry: v.optional(v.number()),
    // The export whose import failed.
    missed: v.optional(v.number()),
  },
  returns: v.string(),
  handler: async (ctx, { retry = 0, missed = 0 }): Promise<string> => {
    const previous = await ctx.runQuery(api.cardCatalog.latest, {});
    // A successful manual run or another job may have recovered the feed. An
    // overlapping import of an older export has not.
    if (retry && previous && !previous.delayed && previous.updatedAt >= missed)
      return previous.version;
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
      missed = Math.max(missed, updatedAt);
      if (updatedAt < Math.max(missed, previous?.updatedAt ?? 0))
        throw new Error("Scryfall release moved backwards");
      if (previous?.contentHash && updatedAt === previous.updatedAt) {
        if (previous.delayed)
          await ctx.runMutation(internal.cardCatalog.setDelayed, {
            version: previous.version,
            contentHash: previous.contentHash,
            delayed: false,
          });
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
      const { counts, sorted } = await pipeline(
        Readable.from(chunks()),
        createGunzip().setEncoding("utf8"),
        async (source) => buildCatalog(lines(source)),
      );
      if (bytes !== size || !completeCounts(counts, previous?.counts))
        throw new Error("Incomplete Scryfall catalog");
      const json = Buffer.from(previewJson(sorted));
      if (json.length > maxPreviewBytes)
        throw new Error("Oversized card preview");
      const contentHash = createHash("sha256").update(json).digest("hex");
      const gzip = new Uint8Array(gzipSync(json, { level: 9 })).buffer;
      const version =
        "scryfall-" + updatedAt + "-" + digest.digest("hex").slice(0, 16);
      let generation: number | undefined;
      if (previous?.contentHash !== contentHash) {
        const entries = cardEntries(sorted);
        for (let i = 0; i < entries.length; i += stageBatch) {
          if (i) await setTimeout(stagePauseMs);
          generation = await ctx.runMutation(internal.cardCatalog.stage, {
            generation,
            entries: entries.slice(i, i + stageBatch),
          });
        }
      }
      return await ctx.runMutation(internal.cardCatalog.publish, {
        updatedAt,
        source,
        version,
        contentHash,
        gzip,
        generation,
        counts,
      });
    } catch (error) {
      // Another job may have published since. That release is fine unless it
      // is older than the export this one failed to import.
      const current = await ctx.runQuery(api.cardCatalog.latest, {});
      if (
        current &&
        (current.updatedAt < missed ||
          (current.version === previous?.version &&
            current.contentHash === previous.contentHash))
      )
        await ctx.runMutation(internal.cardCatalog.setDelayed, {
          version: current.version,
          contentHash: current.contentHash,
          delayed: true,
        });
      if (retry < retryHours.length) {
        await ctx.scheduler.runAfter(
          retryHours[retry] * 60 * 60 * 1000,
          internal.catalogRefresh.refresh,
          { retry: retry + 1, missed },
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
