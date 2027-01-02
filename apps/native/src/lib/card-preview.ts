import { createPreviewCache } from "@paper-pairings/core/card-catalog";

async function cacheFile() {
  const { File, Paths } = await import("expo-file-system");
  return new File(Paths.cache, "card-preview-v1.gz");
}

export const nativePreview = createPreviewCache({
  async read() {
    const file = await cacheFile();
    return file.exists ? file.bytes() : undefined;
  },
  async write(bytes) {
    const file = await cacheFile();
    file.create({ overwrite: true });
    file.write(bytes);
  },
});
