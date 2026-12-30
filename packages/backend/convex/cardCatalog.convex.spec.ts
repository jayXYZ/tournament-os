import { createHash } from "node:crypto";
import { gzipSync, gunzipSync } from "node:zlib";
import { afterEach, expect, test, vi } from "vitest";
import {
  constructedFormats,
  readCatalog,
} from "@paper-pairings/shared/decklist-coverage";
import { checkDecklist } from "@paper-pairings/shared/decklist-legality";
import { parseDecklist } from "@paper-pairings/shared/decklist";
import { api, internal } from "./_generated/api";
import { cardImages, cardImageUrl, IMAGE_BUCKETS } from "./model/cardImages";
import { rawSeed } from "./specHelpers";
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
    id: "aa000000",
    image_status: "highres_scan",
    image_uris: { png: "https://cards.scryfall.io/png/front/a/a/aa000000.png" },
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
  const parts = [json];
  const catalog = readCatalog({ ...release, parts });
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
  expect(stale).toEqual({ ...release, delayed: true });
  expect(check(readCatalog({ ...stale!, parts })).status).toBe("unverified");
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
  expect(check(readCatalog({ ...fresh, parts })).status).toBe("illegal");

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
  // A manual recovery makes the scheduled retry a no-op.
  fetchMock.mockClear();
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(fetchMock).not.toHaveBeenCalled();
});

test("an existing release without a preview can be initialized at the same timestamp", async () => {
  const t = createConvexTest(true);
  const updatedAt = Date.now() - 1000;
  await t.run((ctx) =>
    ctx.db.insert("cardReleases", {
      version: "previous",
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

test("the refresh keeps one usable printing of each card, front type first", async () => {
  const t = createConvexTest(true);
  const picture = (id: string, side: "front" | "back" = "front") => ({
    image_uris: { png: `${cardImageUrl(id, side, "card")}?1` },
  });
  const printing = (
    name: string,
    id: string,
    overrides: Record<string, unknown> = {},
  ) =>
    card(name, {
      id,
      type_line: "Instant",
      cmc: 1,
      released_at: "2010-01-01",
      collector_number: "50",
      border_color: "black",
      frame: "2015",
      ...picture(id),
      ...overrides,
    });
  const faces = { image_uris: undefined, type_line: "Creature // Land" };
  const lines = (moved: boolean) =>
    gzipSync(
      [
        ...Array.from({ length: 1000 }, (_, i) => card("Test " + i)),
        // Each of these but the last loses to it for one reason.
        printing("Bolt", "b0", {
          released_at: "2001-01-01",
          border_color: "white",
        }),
        printing("Bolt", "b1", { released_at: "2001-01-01", frame: "1997" }),
        printing("Bolt", "b2", { released_at: "2001-01-01", promo: true }),
        printing("Bolt", "b3", { released_at: "2001-01-01", lang: "ja" }),
        printing("Bolt", "b4", {
          released_at: "2001-01-01",
          image_status: "placeholder",
        }),
        printing("Bolt", "b5", {
          released_at: "2001-01-01",
          games: ["arena"],
        }),
        printing("Bolt", "b6", { released_at: "2001-01-01", oversized: true }),
        printing("Bolt", "b7", { collector_number: "300" }),
        printing("Bolt", moved ? "b9" : "b8"),
        printing("Day // Night", "d1", {
          ...faces,
          card_faces: [
            { name: "Day", ...picture("d1") },
            { name: "Night", ...picture("d1", "back") },
          ],
        }),
        // Its back has moved, so only its front can be shown.
        printing("Dawn // Dusk", "d2", {
          ...faces,
          card_faces: [
            { name: "Dawn", ...picture("d2") },
            {
              name: "Dusk",
              image_uris: { png: "https://example.com/d2.png" },
            },
          ],
        }),
        // One picture for both halves.
        printing("Fire // Ice", "f1", {
          card_faces: [{ name: "Fire" }, { name: "Ice" }],
        }),
        // Not an address at all. The card still counts for legality.
        printing("Garbled", "a2", { image_uris: { png: 7 } }),
        // The address no longer follows from the id.
        printing("Moved", "a1", {
          image_uris: { png: "https://example.com/a1.png" },
        }),
      ].join("\n"),
    );
  const updatedAt = Date.now() - 60_000;
  const refresh = async (at: number, moved = false) => {
    const bytes = lines(moved);
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(
          Response.json({
            type: "default_cards",
            updated_at: new Date(at).toISOString(),
            jsonl_download_uri: source,
            compressed_size: bytes.length,
          }),
        )
        .mockResolvedValueOnce(new Response(new Uint8Array(bytes))),
    );
    await t.action(internal.catalogRefresh.refresh, {});
  };
  const found = () =>
    t.run(async (ctx) => {
      const names = [
        "Bolt",
        "Day // Night",
        "Dawn // Dusk",
        "Fire // Ice",
        "Moved",
        "Garbled",
      ];
      const images = await cardImages(ctx, names);
      return names.map((name) => images.get(name.toLowerCase()) ?? null);
    });
  await refresh(updatedAt);
  expect(await found()).toEqual([
    ["Bolt", "Instant", 1, "b8", 0],
    ["Day // Night", "Creature", 1, "d1", 1],
    ["Dawn // Dusk", "Creature", 1, "d2", 0],
    ["Fire // Ice", "Instant", 1, "f1", 0],
    null,
    null,
  ]);
  const release = await t.query(api.cardCatalog.latest, {});
  // Legality is unchanged, and the pictures still move.
  await refresh(updatedAt + 1000, true);
  expect((await found())[0]).toEqual(["Bolt", "Instant", 1, "b9", 0]);
  expect((await t.query(api.cardCatalog.latest, {}))?.contentHash).toBe(
    release?.contentHash,
  );
});

test("getting missing pictures again never delays the catalog", async () => {
  const t = createConvexTest(true);
  const bytes = archive();
  const metadata = () =>
    Response.json({
      type: "default_cards",
      updated_at: new Date(updatedAt).toISOString(),
      jsonl_download_uri: source,
      compressed_size: bytes.length,
    });
  const updatedAt = Date.now() - 1000;
  const download = () => new Response(new Uint8Array(bytes));
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(metadata())
    .mockResolvedValueOnce(download());
  vi.stubGlobal("fetch", fetchMock);
  const refresh = () => t.action(internal.catalogRefresh.refresh, {});
  const latest = () => t.query(api.cardCatalog.latest, {});
  const published = () => t.query(internal.cardImages.published, { updatedAt });
  const version = await refresh();
  await rawSeed(t, "stops an upload partway", async (ctx) => {
    const release = (await ctx.db.query("cardImageReleases").unique())!;
    await ctx.db.patch("cardImageReleases", release._id, { complete: false });
  });
  // An earlier refresh failed for another reason.
  const { contentHash } = (await latest())!;
  await t.mutation(internal.cardCatalog.setDelayed, {
    version,
    contentHash,
    delayed: true,
  });
  fetchMock
    .mockResolvedValueOnce(metadata())
    .mockRejectedValueOnce(new Error("Offline"));
  expect(await refresh()).toBe(version);
  expect((await latest())!.delayed).toBeUndefined();
  expect(await published()).toBe(false);
  fetchMock.mockResolvedValueOnce(metadata()).mockResolvedValueOnce(download());
  expect(await refresh()).toBe(version);
  expect((await latest())!.delayed).toBeUndefined();
  expect(await published()).toBe(true);
  // Not even when asking about the pictures fails.
  await rawSeed(t, "makes the lookup throw", (ctx) =>
    ctx.db.insert("cardImageReleases", { updatedAt, complete: true }),
  );
  fetchMock.mockResolvedValueOnce(metadata());
  expect(await refresh()).toBe(version);
  expect((await latest())!.delayed).toBeUndefined();
});

test("parts of an older export never mix with a newer one", async () => {
  const t = createConvexTest(true);
  const publish = (updatedAt: number, start: number, contents: string) =>
    t.mutation(internal.cardImages.publish, {
      updatedAt,
      start,
      parts: Array.from({ length: IMAGE_BUCKETS / 2 }, () => contents),
    });
  const published = (updatedAt: number) =>
    t.query(internal.cardImages.published, { updatedAt });
  await publish(1, 0, "old");
  await publish(2, 0, "new");
  // The older refresh was slower, and finishes last.
  await publish(1, IMAGE_BUCKETS / 2, "old");
  expect(await published(2)).toBe(false);
  await publish(2, IMAGE_BUCKETS / 2, "new");
  expect(await published(2)).toBe(true);
  // Another refresh of the same export starts late.
  await publish(2, 0, "again");
  expect(await published(2)).toBe(true);
  expect(await published(3)).toBe(false);
  const rows = await t.run((ctx) =>
    ctx.db.query("cardImageBuckets").take(IMAGE_BUCKETS + 1),
  );
  expect(rows).toHaveLength(IMAGE_BUCKETS);
  expect(new Set(rows.map(({ contents }) => contents))).toEqual(
    new Set(["new"]),
  );
});
