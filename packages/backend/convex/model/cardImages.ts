import { cardNameKey } from "@paper-pairings/shared/decklist";
import { bucketFor } from "@paper-pairings/shared/decklist-coverage";

import type { QueryCtx } from "../_generated/server";

// What an overlay needs to draw a card, kept apart from the legality catalog.
// Built with it from the same weekly export (model/scryfall.ts), so nothing
// asks Scryfall's API about a card during a show.

export type CardImageRow = [
  name: string,
  // The front's type, which decides where a card goes in a deck.
  type: string,
  manaValue: number,
  printingId: string,
  // 1 when the back has a picture of its own.
  twoSided: 0 | 1,
];
export type CardFace = "front" | "back";

// A deck reads one bucket per card name, so they hold about 15 cards each.
export const IMAGE_BUCKETS = 2048;

// Whole cards only, with the artist and copyright line
// (https://scryfall.com/docs/api/images). The largest has clear corners, for a
// card on its own. The other is a tenth of the size, for a deck.
const SIZES = { card: ["png", "png"], deck: ["display", "webp"] } as const;

export function cardImageUrl(
  printingId: string,
  face: CardFace,
  size: keyof typeof SIZES,
) {
  const [folder, extension] = SIZES[size];
  return `https://cards.scryfall.io/${folder}/${face}/${printingId[0]}/${printingId[1]}/${printingId}.${extension}`;
}

export function imageBuckets(rows: CardImageRow[]) {
  const buckets: CardImageRow[][] = Array.from(
    { length: IMAGE_BUCKETS },
    () => [],
  );
  for (const row of rows) buckets[bucketFor(row[0], IMAGE_BUCKETS)].push(row);
  return buckets.map((bucket) => JSON.stringify(bucket));
}

// By cardNameKey. A name that is missing has no picture.
export async function cardImages(ctx: QueryCtx, names: string[]) {
  const numbers = new Set(names.map((name) => bucketFor(name, IMAGE_BUCKETS)));
  const buckets = await Promise.all(
    [...numbers].map((number) =>
      ctx.db
        .query("cardImageBuckets")
        .withIndex("by_number", (q) => q.eq("number", number))
        .unique(),
    ),
  );
  return new Map(
    buckets
      .flatMap((bucket): CardImageRow[] => JSON.parse(bucket?.contents ?? "[]"))
      .map((row) => [cardNameKey(row[0]), row]),
  );
}
