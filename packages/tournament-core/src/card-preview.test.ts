import "fake-indexeddb/auto";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { gzipSync, strToU8 } from "fflate";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  maxPreviewBytes,
  previewJson,
  type CatalogRow,
} from "@paper-pairings/shared/decklist-coverage";
import { createPreviewCache, webPreview } from "./card-preview";

function preview(...names: string[]) {
  const json = strToU8(
    previewJson(names.map((name): CatalogRow => [name, "LLLLLL", 0])),
  );
  const hash = bytesToHex(sha256(json));
  const bytes = gzipSync(json);
  return { hash, bytes, download: vi.fn(async () => bytes.slice().buffer) };
}
const island = preview("Island");
const plains = preview("Plains");
const uncached = { read: async () => undefined, write: async () => {} };
// Node's streams need real immediates. Only the storage timeout is under test.
const fakeTimeouts = () =>
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

test("concurrent reads share one request and a cold app recovers the gzip from IndexedDB", async () => {
  const results = await Promise.all([
    webPreview(island.hash, island.download),
    webPreview(island.hash, island.download),
  ]);
  expect(results[0]?.has("island")).toBe(true);
  expect(results[1]).toBe(results[0]);
  vi.resetModules();
  const cold = await import("./card-preview");
  expect(
    (await cold.webPreview(island.hash, island.download))?.has("island"),
  ).toBe(true);
  expect(island.download).toHaveBeenCalledOnce();
});

test.each([new Uint8Array(0), new Uint8Array(50), plains.bytes])(
  "a corrupt or stale cache is replaced only after verification",
  async (bytes) => {
    const write = vi.fn(async () => {});
    const load = createPreviewCache({ read: async () => bytes, write });
    expect(await load(island.hash, plains.download)).toBeNull();
    expect(await load(island.hash, async () => null)).toBeNull();
    expect(write).not.toHaveBeenCalled();
    expect((await load(island.hash, island.download))?.has("island")).toBe(
      true,
    );
    expect(write).toHaveBeenCalledWith(island.bytes);
  },
);

test("denied storage falls back to memory and a failed request can be retried", async () => {
  const denied = async () => {
    throw new Error("disabled");
  };
  const load = createPreviewCache({ read: denied, write: denied });
  expect(await load(island.hash, denied)).toBeNull();
  const result = await load(island.hash, island.download);
  expect(result?.has("island")).toBe(true);
  expect(await load(island.hash, denied)).toBe(result);
});

test("blocked storage cannot stall a preview", async () => {
  fakeTimeouts();
  const load = createPreviewCache({
    read: () => new Promise(() => {}),
    write: () => new Promise(() => {}),
  });
  const result = load(island.hash, island.download);
  await vi.advanceTimersByTimeAsync(2000);
  expect((await result)?.has("island")).toBe(true);
});

test("late downloads cannot overwrite a newer index", async () => {
  let finish!: (bytes: ArrayBuffer) => void;
  const slow = new Promise<ArrayBuffer>((resolve) => {
    finish = resolve;
  });
  const write = vi.fn(async () => {});
  const load = createPreviewCache({ read: async () => undefined, write });
  const first = load(island.hash, () => slow);
  const next = await load(plains.hash, plains.download);
  finish(island.bytes.slice().buffer);
  await first;
  expect(await load(plains.hash, plains.download)).toBe(next);
  expect(plains.download).toHaveBeenCalledOnce();
  expect(write).toHaveBeenCalledOnce();
  expect(write).toHaveBeenCalledWith(plains.bytes);
});

describe.each(["native streams", "the JS fallback"])("with %s", (mode) => {
  beforeEach(() => {
    if (mode === "native streams") return;
    vi.stubGlobal("DecompressionStream", undefined);
    vi.stubGlobal("crypto", {});
  });

  test("a full catalog keeps every row and lets other work run between pieces", async () => {
    const names = Array.from(
      { length: 36_000 },
      (_, i) => `Æther "Línea"\n ${i}`,
    );
    const { hash, download } = preview(...names);
    let turns = 0;
    const ticker = setInterval(() => turns++, 0);
    const cards = await createPreviewCache(uncached)(hash, download);
    clearInterval(ticker);
    expect(cards?.size).toBe(names.length);
    expect(cards?.get('æther "línea" 0')?.[0]).toBe(names[0]);
    expect(cards?.get('æther "línea" 35999')?.[0]).toBe(names[35_999]);
    expect(turns).toBeGreaterThan(2);
  });

  test("a single-line catalog and an empty one still decode", async () => {
    const line = strToU8('[["Island","LLLLLL",0],["Plains","LLLLLL",0]]');
    for (const [json, size] of [
      [line, 2],
      [strToU8("[]"), 0],
    ] as const) {
      const cards = await createPreviewCache(uncached)(
        bytesToHex(sha256(json)),
        async () => gzipSync(json).slice().buffer,
      );
      expect(cards?.size).toBe(size);
    }
  });

  test("rejects a wrong hash, a truncated file and a dishonest size", async () => {
    const withSize = (size: number) => {
      const bytes = island.bytes.slice();
      new DataView(bytes.buffer).setUint32(bytes.length - 4, size, true);
      return bytes;
    };
    for (const bytes of [
      plains.bytes,
      island.bytes.slice(0, -9),
      withSize(1),
      withSize(1000),
      withSize(maxPreviewBytes + 1),
    ]) {
      const load = createPreviewCache(uncached);
      expect(await load(island.hash, async () => bytes.slice().buffer)).toBe(
        null,
      );
    }
  });
});
