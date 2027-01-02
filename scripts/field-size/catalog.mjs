import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { gzipSync } from "node:zlib";
import { runnerImport } from "vite";
import { internal } from "../../packages/backend/convex/_generated/api.js";

// A made-up card catalog about as large as the real one, so importing it and
// looking up its names cost about the same.
const CARDS = 32000;
// Cards that see play. Real fields share far fewer names than exist.
const PLAYED = 400;
export const UNKNOWN = "Unlisted Synthetic Card";
const LAND = "Synthetic Basic Land";
const cardName = (i) => `Synthetic Card Name ${String(i).padStart(5, "0")}`;

const load = async (path) =>
  (
    await runnerImport(resolve(path), {
      configFile: false,
      envFile: false,
      logLevel: "error",
    })
  ).module;

export async function syntheticCatalog(now = Date.now()) {
  const { constructedFormats, previewJson } = await load(
    "packages/shared/src/decklist-coverage.ts",
  );
  const { cardEntries } = await load(
    "packages/backend/convex/model/scryfall.ts",
  );
  const legality = constructedFormats.map(() => "L").join("");
  const rows = [[LAND, legality, 0]];
  for (let i = 0; i < CARDS; i++) rows.push([cardName(i), legality, 4]);
  return {
    release: {
      source: "synthetic",
      version: "field-size",
      updatedAt: now,
      counts: constructedFormats.map(() => CARDS),
      contentHash: createHash("sha256").update(previewJson(rows)).digest("hex"),
      // Only previews read this, and no probe opens one.
      gzip: new Uint8Array(gzipSync("synthetic")).buffer,
    },
    entries: cardEntries(rows),
  };
}

// Stage and publish in the same batches and with the same pause as the real
// import in catalogRefresh.ts.
export async function publishCatalog(owner, { release, entries }) {
  let generation;
  for (let i = 0; i < entries.length; i += 2000) {
    if (i) await sleep(250);
    generation = await owner.mutation(internal.cardCatalog.stage, {
      generation,
      entries: entries.slice(i, i + 2000),
    });
  }
  await owner.mutation(internal.cardCatalog.publish, {
    ...release,
    generation,
  });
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
