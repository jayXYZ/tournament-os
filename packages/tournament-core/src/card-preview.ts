import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { gunzipSync, strFromU8 } from "fflate";
import { get, set } from "idb-keyval";
import {
  maxCompressedBytes,
  maxPreviewBytes,
  readCards,
  type Catalog,
} from "@paper-pairings/shared/decklist-coverage";

type Cards = Catalog["cards"];
type Store = {
  read(): Promise<Uint8Array | undefined>;
  write(bytes: Uint8Array): Promise<void>;
};

function decode(bytes: Uint8Array, hash: string) {
  // Check gzip ISIZE before the inflater allocates its output. Trust neither
  // persisted data nor a response from a competing publication.
  if (
    !(bytes instanceof Uint8Array) ||
    bytes.length < 18 ||
    bytes.length > maxCompressedBytes
  )
    throw new Error("Invalid catalog size");
  const size = new DataView(
    bytes.buffer,
    bytes.byteOffset,
    bytes.byteLength,
  ).getUint32(bytes.length - 4, true);
  if (size > maxPreviewBytes) throw new Error("Oversized card catalog");
  const json = gunzipSync(bytes);
  if (json.length !== size || bytesToHex(sha256(json)) !== hash)
    throw new Error("Card catalog changed");
  return readCards([strFromU8(json)]);
}

async function cachedCards(store: Store, hash: string) {
  // Private browsing, storage quotas and a blocked IndexedDB open must
  // never prevent the one-shot query.
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const bytes = await Promise.race([
      store.read(),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), 1500);
      }),
    ]);
    return bytes && decode(bytes, hash);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

// One decoded index per app, shared by concurrent editors. Keep only public
// card bytes on disk. The release subscription always supplies freshness.
export function createPreviewCache(store: Store) {
  const pending = new Map<string, Promise<Cards | null>>();
  let current: string;
  let memory: { hash: string; cards: Cards } | undefined;

  return function load(
    hash: string,
    download: () => Promise<ArrayBuffer | null>,
  ) {
    current = hash;
    if (memory?.hash === hash) return Promise.resolve(memory.cards);
    const existing = pending.get(hash);
    if (existing) return existing;
    const request = (async () => {
      let cards = await cachedCards(store, hash);
      if (!cards) {
        const data = await download();
        if (!data) return null;
        const bytes = new Uint8Array(data);
        cards = decode(bytes, hash);
        if (current === hash) void store.write(bytes).catch(() => {});
      }
      if (current === hash) memory = { hash, cards };
      return cards;
    })()
      .catch(() => null)
      .finally(() => pending.delete(hash));
    pending.set(hash, request);
    return request;
  };
}

const key = "paper-pairings.card-preview.v1";
export const webPreview = createPreviewCache({
  read: () => get<Uint8Array>(key),
  async write(bytes) {
    await set(key, bytes);
  },
});
