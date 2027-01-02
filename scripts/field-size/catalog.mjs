import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { runnerImport } from "vite";

// A made-up card catalog about as large as the real one. Submissions and
// reviews read whole buckets, so a handful of fixture cards would hide most
// of what they cost.
const CARDS = 32000;
// Cards that see play. Real fields share far fewer names than exist.
const PLAYED = 400;
export const UNKNOWN = "Unlisted Synthetic Card";
const LAND = "Synthetic Basic Land";
const cardName = (i) => `Synthetic Card Name ${String(i).padStart(5, "0")}`;

export async function syntheticRelease(now = Date.now()) {
  const { module: shared } = await runnerImport(
    resolve("packages/shared/src/decklist-coverage.ts"),
    { configFile: false, envFile: false, logLevel: "error" },
  );
  const buckets = Array.from({ length: shared.bucketCount }, () => []);
  const add = (row) => buckets[shared.bucketFor(row[0])].push(row);
  const legality = shared.constructedFormats.map(() => "L").join("");
  add([LAND, legality, 0]);
  for (let i = 0; i < CARDS; i++) add([cardName(i), legality, 4]);
  const parts = buckets.map((rows) => JSON.stringify(rows));
  return {
    source: "synthetic",
    version: "field-size",
    updatedAt: now,
    counts: shared.constructedFormats.map(() => CARDS),
    contentHash: createHash("sha256").update(parts.join("\n")).digest("hex"),
    // Only previews read this, and no probe opens one.
    gzip: new Uint8Array(gzipSync("synthetic")).buffer,
    parts,
  };
}

// The same legal 60 and 15 for a seat on every run, different between seats.
// `unknown` swaps one playset for a name that staff must review.
export function deckFor(seat, unknown = false) {
  let state = (seat + 1) * 2654435761;
  const names = new Set();
  while (names.size < 17) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    names.add(cardName((state >>> 8) % PLAYED));
  }
  const cards = [...names];
  if (unknown) cards[0] = UNKNOWN;
  const maindeck = [
    ...cards.slice(0, 12).map((name) => ({ name, quantity: 4 })),
    { name: LAND, quantity: 12 },
  ];
  const sideboard = cards.slice(12).map((name) => ({ name, quantity: 3 }));
  const lines = (board) =>
    board.map(({ name, quantity }) => `${quantity} ${name}`).join("\n");
  return {
    deckName: "Deck " + (seat + 1),
    maindeck,
    sideboard,
    rawText: `Deck\n${lines(maindeck)}\n\nSideboard\n${lines(sideboard)}`,
  };
}
