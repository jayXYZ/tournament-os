import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { Gunzip, strFromU8 } from "fflate";
import { get, set } from "idb-keyval";
import {
  maxCompressedBytes,
  maxPreviewBytes,
  addCards,
  type Catalog,
  type CatalogRow,
} from "@paper-pairings/shared/decklist-coverage";

type Cards = Catalog["cards"];
type Bytes = Uint8Array<ArrayBuffer>;
type Store = {
  read(): Promise<Bytes | undefined>;
  write(bytes: Bytes): Promise<void>;
};

// SHA-256 as lowercase hex. Each app supplies its platform's native one.
type Digest = (bytes: Bytes) => Promise<string>;

// A catalog holds about 36,000 rows. Decoding it in one go froze the screen,
// so the JS parts below work in small pieces and let input and rendering in
// whenever they have held the thread for this long.
const busyMs = 8;
type Pause = () => Promise<void>;
function pacer(): Pause {
  let since = performance.now();
  return async () => {
    if (performance.now() - since < busyMs) return;
    await new Promise((resolve) => setTimeout(resolve, 0));
    since = performance.now();
  };
}

function* slices(bytes: Bytes, size = 8 * 1024) {
  for (let at = 0; at < bytes.length; at += size)
    yield bytes.subarray(at, at + size);
}

// Inflates into exactly `size` bytes, so a lying header cannot grow memory.
async function inflate(bytes: Bytes, size: number, pause: Pause) {
  const json = new Uint8Array(size);
  let length = 0;
  const append = (chunk: Uint8Array) => {
    if (length + chunk.length > size) throw new Error("Oversized card catalog");
    json.set(chunk, length);
    length += chunk.length;
  };
  if (typeof DecompressionStream === "function") {
    // A browser may inflate each chunk on this thread, so keep them small.
    const gzip = new DecompressionStream("gzip");
    const writer = gzip.writable.getWriter();
    const feed = async () => {
      for (const chunk of slices(bytes)) {
        await writer.write(chunk);
        await pause();
      }
      await writer.close();
    };
    // Reading reports any failure.
    void feed().catch(() => {});
    const reader = gzip.readable.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        append(value);
      }
    } finally {
      // A finished stream ignores this. Otherwise it stops the inflater.
      void reader.cancel().catch(() => {});
    }
  } else {
    // React Native and older browsers.
    const gunzip = new Gunzip(append);
    for (const chunk of slices(bytes)) {
      gunzip.push(chunk);
      await pause();
    }
    gunzip.push(new Uint8Array(0), true);
  }
  if (length !== size) throw new Error("Truncated card catalog");
  return json;
}

// previewJson puts a newline between rows. Each piece runs to one of them, so
// it never splits a row or a character.
async function parse(json: Uint8Array, pause: Pause): Promise<Cards> {
  const cards = new Map<string, CatalogRow>();
  const step = 32 * 1024;
  for (let start = 0; start < json.length;) {
    const newline = json.indexOf(10, start + step);
    const end = newline < 0 ? json.length : newline + 1;
    // Drop the comma after the last row, or the array's own bracket.
    const rows = strFromU8(json.subarray(start, end)).trimEnd().slice(0, -1);
    addCards(cards, JSON.parse(`${start ? "[" : ""}${rows}]`));
    start = end;
    await pause();
  }
  return cards;
}

async function decode(bytes: Bytes, hash: string, digest: Digest) {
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
  const pause = pacer();
  const json = await inflate(bytes, size, pause);
  if ((await digest(json)) !== hash) throw new Error("Card catalog changed");
  return await parse(json, pause);
}

// Web Crypto hashes off the main thread. Browsers withhold it from pages
// served over plain HTTP, such as a phone opening a development server.
async function webDigest(bytes: Bytes) {
  if (globalThis.crypto?.subtle)
    return bytesToHex(
      new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    );
  const hash = sha256.create();
  const pause = pacer();
  for (const chunk of slices(bytes, 64 * 1024)) {
    hash.update(chunk);
    await pause();
  }
  return bytesToHex(hash.digest());
}

async function cachedCards(store: Store, hash: string, digest: Digest) {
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
    return bytes && (await decode(bytes, hash, digest));
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

// One decoded index per app, shared by concurrent editors. Keep only public
// card bytes on disk. The release subscription always supplies freshness.
export function createPreviewCache(store: Store, digest: Digest = webDigest) {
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
      let cards = await cachedCards(store, hash, digest);
      if (!cards) {
        const data = await download();
        if (!data) return null;
        const bytes = new Uint8Array(data);
        cards = await decode(bytes, hash, digest);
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
  read: () => get<Bytes>(key),
  async write(bytes) {
    await set(key, bytes);
  },
});
