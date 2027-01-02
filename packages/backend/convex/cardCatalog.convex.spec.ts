import { createHash } from "node:crypto";
import { gzipSync, gunzipSync } from "node:zlib";
import { afterEach, expect, test, vi } from "vitest";
import {
  addCards,
  constructedFormats,
} from "@paper-pairings/shared/decklist-coverage";
import { checkDecklist } from "@paper-pairings/shared/decklist-legality";
import { parseDecklist } from "@paper-pairings/shared/decklist";
import { api, internal } from "./_generated/api";
import { createConvexTest } from "./specHelpers.runtime";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const source =
  "https://data.scryfall.io/default-cards/default-cards-20261212220627.jsonl.gz";
const legalities = Object.fromEntries(
  constructedFormats.map((format) => [format, "legal"]),
);
function card(name: string, overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    name,
    oracle_id: name,
    layout: "normal",
    games: ["paper"],
    lang: "en",
    legalities,
    ...overrides,
  });
}
function archive() {
  return gzipSync(
    [
      ...Array.from({ length: 1000 }, (_, i) => card("Test " + i)),
      card("Island", { type_line: "Basic Land — Island", keywords: [] }),
      card("Nine", {
        oracle_text: "A deck can have up to nine cards named Nine.",
      }),
      card("Hélice", {
        games: ["mtgo"],
        flavor_name: "Alternate",
        keywords: ["Companion"],
        oracle_text: "Companion — Test rule. (Reminder.)\nOther ability.",
      }),
      card("Hélice", {
        legalities,
        keywords: ["Companion"],
        oracle_text: "Companion — Test rule. (Reminder.)\nOther ability.",
      }),
      card("New (Name)"),
      card("Front // Back", {
        card_faces: [{ name: "Front" }, { name: "Back" }],
        flavor_name: "Shared alias",
      }),
      card("Left // Right", {
        card_faces: [{ name: "Left" }, { name: "Right" }],
        printed_name: "Shared alias",
      }),
      card("Conflicting"),
      card("Conflicting", {
        oracle_text: "A deck can have any number of cards named Conflicting.",
      }),
      card("Prize", {
        legalities: {
          ...legalities,
          standard: "banned",
          vintage: "restricted",
        },
      }),
      card("Digital", { games: ["arena"] }),
      card("Token", { layout: "token" }),
      card("Combined", {
        layout: "meld",
        all_parts: [{ name: "Combined", component: "meld_result" }],
      }),
    ].join("\n"),
  );
}

test("scheduled refresh streams JSONL, skips unchanged data and recovers from a broken download", async () => {
  const t = createConvexTest(true);
  const bytes = archive();
  const updatedAt = Date.now() - 60000;
  const metadata = (at: number, size = bytes.length) =>
    Response.json({
      type: "default_cards",
      updated_at: new Date(at).toISOString(),
      jsonl_download_uri: source,
      compressed_size: size,
    });
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(metadata(updatedAt))
    .mockResolvedValueOnce(new Response(new Uint8Array(bytes)));
  vi.stubGlobal("fetch", fetchMock);
  const refresh = () => t.action(internal.catalogRefresh.refresh, {});
  const version = await refresh();
  expect(fetchMock).toHaveBeenCalledTimes(2);
  const latest = () => t.query(api.cardCatalog.latest, {});
  const release = (await latest())!;
  const preview = () =>
    t.query(api.cardCatalog.preview, { contentHash: release.contentHash! });
  const gzip = (await preview())!;
  const json = gunzipSync(new Uint8Array(gzip)).toString();
  expect(createHash("sha256").update(json).digest("hex")).toBe(
    release.contentHash,
  );
  const names = JSON.parse(json).map(([name]: string[]) => name);
  expect(names).toEqual([...names].sort());
  const cards = addCards(new Map(), JSON.parse(json));
  const catalog = { ...release, cards };
  // The server's rows are the ones clients download.
  const stored = async () => {
    const rows = await t.run((ctx) => ctx.db.query("cardEntries").collect());
    return new Map(rows.map((row) => [row.nameKey, row]));
  };
  const entries = await stored();
  expect([...entries.keys()].sort()).toEqual([...cards.keys()].sort());
  expect(entries.get("alternate")).toMatchObject({
    name: "Alternate",
    legality: "LLLLLLC",
    limit: 4,
    canonical: "Hélice",
    companionRestriction: "Test rule.",
  });
  expect(catalog.version).toBe(version);
  expect(catalog.cards.get("front")?.[3]).toBe("Front // Back");
  expect(catalog.cards.get("left")?.[3]).toBe("Left // Right");
  expect(catalog.cards.has("back")).toBe(false);
  expect(catalog.cards.has("shared alias")).toBe(false);
  expect(catalog.cards.has("digital")).toBe(false);
  expect(catalog.cards.has("token")).toBe(false);
  expect(catalog.cards.get("combined")?.[1]).toBe("NNNNNN");
  expect(catalog.cards.get("nine")?.[2]).toBe(9);
  expect(catalog.cards.get("conflicting")?.[2]).toBe(-1);
  expect(catalog.cards.get("alternate")?.[4]).toBe("Test rule.");
  expect(catalog.cards.get("alternate")?.[1]).toBe("LLLLLLC");
  expect(catalog.cards.get("island")?.[1]).toBe("LLLLLL-");
  expect(catalog.cards.get("alternate")?.[3]).toBe("Hélice");
  expect(catalog.cards.get("helice")?.[3]).toBe("Hélice");
  expect(parseDecklist("1 New (Name)", catalog.cards).errors).toEqual([]);
  const boards = parseDecklist("60 Island\n1 Prize");
  const check = (data: typeof catalog) =>
    checkDecklist(
      boards,
      { format: "standard", enforceDecklistLegality: true },
      1,
      Date.now(),
      data,
    );
  expect(check(catalog).status).toBe("illegal");
  fetchMock.mockResolvedValueOnce(metadata(updatedAt));
  expect(await refresh()).toBe(version);
  expect(fetchMock).toHaveBeenCalledTimes(3);
  // The metadata length matches, but gzip is missing its trailer.
  vi.useFakeTimers();
  const broken = new Uint8Array(bytes.subarray(0, -4));
  fetchMock
    .mockResolvedValueOnce(metadata(updatedAt + 1000, broken.length))
    .mockResolvedValueOnce(new Response(broken));
  await expect(refresh()).rejects.toThrow();
  const stale = await latest();
  expect(await preview()).toEqual(gzip);
  expect(stale).toEqual({
    ...release,
    delayed: true,
    missed: updatedAt + 1000,
  });
  expect(check({ ...stale!, cards }).status).toBe("unverified");
  // A new archive with different prices and order still has identical gameplay.
  const reordered = gzipSync(
    gunzipSync(bytes)
      .toString()
      .split("\n")
      .reverse()
      .map((line) =>
        JSON.stringify({ ...JSON.parse(line), prices: { usd: "2.00" } }),
      )
      .join("\n"),
  );
  fetchMock
    .mockResolvedValueOnce(metadata(updatedAt + 1000, reordered.length))
    .mockResolvedValueOnce(new Response(new Uint8Array(reordered)));
  expect(await refresh()).not.toBe(version);
  const fresh = (await latest())!;
  expect(fresh.contentHash).toBe(release.contentHash);
  expect(await preview()).toEqual(gzip);
  expect(check({ ...fresh, cards }).status).toBe("illegal");

  // Compare independent publications as well. Reusing the previous
  // document above would hide nondeterministic gzip headers.
  const other = createConvexTest(true);
  fetchMock
    .mockResolvedValueOnce(metadata(updatedAt + 1000, reordered.length))
    .mockResolvedValueOnce(new Response(new Uint8Array(reordered)));
  await other.action(internal.catalogRefresh.refresh, {});
  const repeated = await other.query(api.cardCatalog.preview, {
    contentHash: release.contentHash!,
  });
  expect(new Uint8Array(repeated!)).toEqual(new Uint8Array(gzip));

  const changed = gzipSync(
    gunzipSync(bytes).toString().replace('"banned"', '"legal"'),
  );
  fetchMock
    .mockResolvedValueOnce(metadata(updatedAt + 2000, changed.length))
    .mockResolvedValueOnce(new Response(new Uint8Array(changed)));
  await refresh();
  expect((await latest())!.contentHash).not.toBe(release.contentHash);
  expect(await preview()).toBeNull();
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  const replaced = await stored();
  expect(replaced.size).toBe(entries.size);
  expect(replaced.get("prize")?.legality).toBe("LLLLRL");
  // A manual recovery makes the scheduled retry a no-op.
  fetchMock.mockClear();
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(fetchMock).not.toHaveBeenCalled();
  // Nor does a retry fetch again once its own export is in place.
  const retry = (missed: number) =>
    t.action(internal.catalogRefresh.refresh, { retry: 1, missed });
  await retry(updatedAt + 2000);
  expect(fetchMock).not.toHaveBeenCalled();
  // An overlapping import of an older export must not cancel it. This one is
  // too small to publish, so nothing is staged either.
  const small = gzipSync(
    Array.from({ length: 1000 }, (_, i) => card("Test " + i)).join("\n"),
  );
  await t.run(async (ctx) => {
    const current = (await ctx.db.query("cardReleases").first())!;
    await ctx.db.patch("cardReleases", current._id, {
      counts: current.counts.map(() => 5000),
    });
  });
  fetchMock
    .mockResolvedValueOnce(metadata(updatedAt + 3000, small.length))
    .mockResolvedValueOnce(new Response(new Uint8Array(small)));
  await expect(retry(updatedAt + 3000)).rejects.toThrow("Incomplete");
  expect((await stored()).size).toBe(entries.size);
  // An older import that finishes later must not hide the missing export.
  const publishAt = async (at: number, contentHash: string) => {
    const {
      version: _version,
      delayed: _delayed,
      ...current
    } = (await latest())!;
    const { rechecking: _rechecking, missed: _missed, ...row } = current;
    await t.mutation(internal.cardCatalog.publish, {
      ...row,
      updatedAt: at,
      contentHash,
      version: `test-${at}`,
      gzip,
      generation:
        contentHash === row.contentHash
          ? undefined
          : await t.mutation(internal.cardCatalog.stage, { entries: [] }),
    });
  };
  expect((await latest())?.delayed).toBe(true);
  const unchanged = (await latest())!.contentHash!;
  await publishAt(updatedAt + 2400, unchanged);
  expect((await latest())?.delayed).toBe(true);
  await publishAt(updatedAt + 2500, "b".repeat(64));
  expect((await latest())?.delayed).toBe(true);
  // Nor may a refresh that finds only that older release.
  fetchMock.mockResolvedValueOnce(metadata(updatedAt + 2500));
  await expect(refresh()).rejects.toThrow("backwards");
  expect((await latest())?.delayed).toBe(true);
  await t.mutation(internal.cardCatalog.setDelayed, {
    version: `test-${updatedAt + 2500}`,
    contentHash: "b".repeat(64),
    delayed: false,
  });
  expect((await latest())?.delayed).toBe(true);
  // The missing export itself ends the delay.
  await publishAt(updatedAt + 3000, "b".repeat(64));
  expect((await latest())?.delayed).toBeUndefined();
});

test("an existing release without a preview can be initialized at the same timestamp", async () => {
  const t = createConvexTest(true);
  const updatedAt = Date.now() - 1000;
  await t.run((ctx) =>
    ctx.db.insert("cardReleases", {
      version: "previous",
      generation: 0,
      updatedAt,
      source,
      counts: constructedFormats.map(() => 1000),
    }),
  );
  const bytes = archive();
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          type: "default_cards",
          updated_at: new Date(updatedAt).toISOString(),
          jsonl_download_uri: source,
          compressed_size: bytes.length,
        }),
      )
      .mockResolvedValueOnce(new Response(new Uint8Array(bytes))),
  );
  await t.action(internal.catalogRefresh.refresh, {});
  const release = (await t.query(api.cardCatalog.latest, {}))!;
  expect(release.updatedAt).toBe(updatedAt);
  // A concurrent failed bootstrap only saw the archive version.
  await t.mutation(internal.cardCatalog.setDelayed, {
    version: release.version,
    delayed: true,
  });
  expect((await t.query(api.cardCatalog.latest, {}))?.delayed).toBeUndefined();
  expect(
    await t.query(api.cardCatalog.preview, {
      contentHash: release.contentHash!,
    }),
  ).toBeInstanceOf(ArrayBuffer);
});

test("a scheduled retry restores a delayed release without downloading unchanged data", async () => {
  vi.useFakeTimers();
  const t = createConvexTest(true);
  const bytes = archive();
  const metadata = {
    type: "default_cards",
    updated_at: new Date().toISOString(),
    jsonl_download_uri: source,
    compressed_size: bytes.length,
  };
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(Response.json(metadata))
    .mockResolvedValueOnce(new Response(new Uint8Array(bytes)))
    .mockRejectedValueOnce(new Error("Offline"))
    .mockResolvedValueOnce(Response.json(metadata));
  vi.stubGlobal("fetch", fetchMock);
  const version = await t.action(internal.catalogRefresh.refresh, {});
  await expect(t.action(internal.catalogRefresh.refresh, {})).rejects.toThrow(
    "Offline",
  );
  expect((await t.query(api.cardCatalog.latest, {}))?.delayed).toBe(true);
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  const release = await t.query(api.cardCatalog.latest, {});
  expect(release?.version).toBe(version);
  expect(release?.delayed).toBeUndefined();
  expect(fetchMock).toHaveBeenCalledTimes(4);
});

test("a persistent outage stops after three retries even before the first import", async () => {
  vi.useFakeTimers();
  const t = createConvexTest(true);
  const fetchMock = vi.fn().mockRejectedValue(new Error("Offline"));
  vi.stubGlobal("fetch", fetchMock);
  await expect(t.action(internal.catalogRefresh.refresh, {})).rejects.toThrow(
    "Offline",
  );
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(fetchMock).toHaveBeenCalledTimes(4);
  expect(await t.query(api.cardCatalog.latest, {})).toBeNull();
});

test("a development wipe clears a catalog larger than one transaction", async () => {
  const t = createConvexTest(true);
  let generation: number | undefined;
  for (let batch = 0; batch < 9; batch++)
    generation = await t.mutation(internal.cardCatalog.stage, {
      generation,
      entries: Array.from({ length: 2000 }, (_, i) => ({
        nameKey: `card ${batch}/${i}`,
        name: `Card ${batch}/${i}`,
        legality: "LLLLLL",
        limit: 4,
      })),
    });
  expect(await t.action(internal.maintenance.wipeAll, {})).toEqual({
    deleted: 18_000,
  });
  expect(await t.run((ctx) => ctx.db.query("cardEntries").first())).toBeNull();
}, 20_000);
