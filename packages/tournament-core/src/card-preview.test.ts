import "fake-indexeddb/auto";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { gzipSync, strToU8 } from "fflate";
import { afterEach, expect, test, vi } from "vitest";
import { createPreviewCache, webPreview } from "./card-preview";

function preview(name: string) {
  const json = strToU8(JSON.stringify([[name, "LLLLLL", 0]]));
  const hash = bytesToHex(sha256(json));
  const bytes = gzipSync(json);
  return { hash, bytes, download: vi.fn(async () => bytes.slice().buffer) };
}
const island = preview("Island");
const plains = preview("Plains");
afterEach(() => {
  vi.useRealTimers();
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
  vi.useFakeTimers();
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
