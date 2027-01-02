import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { expect, test, vi } from "vitest";

const files = vi.hoisted(() => new Map<string, Uint8Array>());
vi.mock("expo-file-system", () => ({
  Paths: { cache: "cache" },
  File: class {
    readonly path: string;
    constructor(directory: string, name: string) {
      this.path = directory + "/" + name;
    }
    get exists() {
      return files.has(this.path);
    }
    create() {
      files.set(this.path, new Uint8Array());
    }
    write(bytes: Uint8Array) {
      files.set(this.path, bytes);
    }
    async bytes() {
      return files.get(this.path);
    }
  },
}));

// Hermes has no stream decompression. Hashing goes through native code.
const { digest } = vi.hoisted(() => ({ digest: vi.fn() }));
vi.mock("expo-crypto", () => ({
  CryptoDigestAlgorithm: { SHA256: "SHA-256" },
  digest: digest.mockImplementation(
    async (algorithm: string, bytes: Uint8Array) =>
      new Uint8Array(
        createHash(algorithm.replace("-", "")).update(bytes).digest(),
      ).buffer,
  ),
}));
vi.stubGlobal("DecompressionStream", undefined);

test("the native adapter reuses public gzip bytes after restart and recovers from a partial write", async () => {
  const json = JSON.stringify([["Island", "LLLLLL", 0]]);
  const hash = createHash("sha256").update(json).digest("hex");
  const gzip = new Uint8Array(gzipSync(json));
  const download = vi.fn(async () => gzip.buffer);
  const restart = async () => {
    vi.resetModules();
    const { nativePreview } = await import("@/lib/card-preview");
    expect((await nativePreview(hash, download))?.has("island")).toBe(true);
  };
  await restart();
  const path = "cache/card-preview-v1.gz";
  await vi.waitFor(() => expect(files.get(path)).toEqual(gzip));
  await restart();
  expect(download).toHaveBeenCalledOnce();
  files.set(path, gzip.slice(0, 8));
  await restart();
  expect(download).toHaveBeenCalledTimes(2);
  // The partial file fails before hashing, so only its replacement is hashed.
  expect(digest).toHaveBeenCalledTimes(3);
});
