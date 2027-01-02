import { createPreviewCache } from "@paper-pairings/core/card-catalog";

async function cacheFile() {
  const { File, Paths } = await import("expo-file-system");
  return new File(Paths.cache, "card-preview-v1.gz");
}

// Hash in native code. It may still run on the JS thread, but takes far less
// of it than hashing in JS.
async function nativeDigest(bytes: Uint8Array<ArrayBuffer>) {
  const { CryptoDigestAlgorithm, digest } = await import("expo-crypto");
  const hash = await digest(CryptoDigestAlgorithm.SHA256, bytes);
  return Array.from(new Uint8Array(hash), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

export const nativePreview = createPreviewCache(
  {
    async read() {
      const file = await cacheFile();
      return file.exists ? file.bytes() : undefined;
    },
    async write(bytes) {
      const file = await cacheFile();
      file.create({ overwrite: true });
      file.write(bytes);
    },
  },
  nativeDigest,
);
