import { cardNameKey, type Boards } from "./decklist";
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
export const bucketCount = 128;
export function bucketFor(name: string, count = bucketCount) {
  let hash = 0;
  for (const character of cardNameKey(name))
    hash = (Math.imul(hash, 31) + character.charCodeAt(0)) | 0;
  return (hash >>> 0) % count;
}

export function bucketNumbers(lists: Boards[], companionHeader?: string) {
  const numbers = new Set<number>();
  if (companionHeader) numbers.add(bucketFor(companionHeader));
  for (const list of lists)
    for (const { name } of [...list.maindeck, ...list.sideboard])
      numbers.add(bucketFor(name));
  return [...numbers];
}

export function readCards(parts: string[]) {
  const cards = new Map<string, CatalogRow>();
  for (const part of parts) {
    for (const row of JSON.parse(part) as CatalogRow[])
      cards.set(cardNameKey(row[0]), row);
  }
  return cards;
}

export function readCatalog(release: {
  version: string;
  updatedAt: number;
  delayed?: boolean;
  parts: string[];
}): Catalog {
  return {
    version: release.version,
    updatedAt: release.updatedAt,
    delayed: release.delayed,
    cards: readCards(release.parts),
  };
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
