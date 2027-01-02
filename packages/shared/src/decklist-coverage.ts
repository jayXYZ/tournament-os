import { cardNameKey } from "./decklist";
import type { TournamentFormat } from "./tournament-creation-utils";

// The order is part of the stored catalog format. Each position holds
// L (legal), B (banned), R (restricted), or N (not legal).
export const constructedFormats = [
  "standard",
  "modern",
  "pioneer",
  "legacy",
  "vintage",
  "premodern",
] as const satisfies readonly TournamentFormat[];
export type ConstructedFormat = (typeof constructedFormats)[number];
export function isConstructed(
  format: TournamentFormat,
): format is ConstructedFormat {
  return constructedFormats.some((candidate) => candidate === format);
}

// After the format flags, C indicates Companion, - indicates no Companion.
// Missing keyword data leaves the ability itself for manual review.
export function companionFlag(row: CatalogRow) {
  return row[1][constructedFormats.length];
}

export type CatalogRow = [
  name: string,
  legality: string,
  limit: number,
  canonical?: string | null,
  companionRestriction?: string,
];
export type Catalog = {
  version: string;
  updatedAt: number;
  delayed?: boolean;
  cards: ReadonlyMap<string, CatalogRow>;
};
// Bound decompression on clients, including for untrusted persisted bytes.
export const maxCompressedBytes = 1_000_000;
export const maxPreviewBytes = 4 * 1024 * 1024;

// The published preview. Newlines separate the rows so a client can parse it
// in pieces. JSON escapes newlines inside strings, so there are no others, and
// the whole text is still one JSON array.
export function previewJson(rows: CatalogRow[]) {
  return `[${rows.map((row) => JSON.stringify(row)).join(",\n")}]`;
}

export function addCards(cards: Map<string, CatalogRow>, rows: CatalogRow[]) {
  for (const row of rows) cards.set(cardNameKey(row[0]), row);
  return cards;
}

// Measure from Scryfall's export time. Allow a weekly cycle plus two days
// for bulk publication and scheduling lag. Failed imports flag delay immediately.
export const reviewAfter = 9 * 24 * 60 * 60 * 1000;

export function isCatalogDelayed(
  catalog: Pick<Catalog, "updatedAt" | "delayed">,
  now: number,
) {
  return (
    !!catalog.delayed ||
    now < catalog.updatedAt ||
    now - catalog.updatedAt >= reviewAfter
  );
}
