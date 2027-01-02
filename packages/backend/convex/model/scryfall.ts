import type { Infer } from "convex/values";
import {
  constructedFormats,
  type CatalogRow,
  type ConstructedFormat,
} from "@paper-pairings/shared/decklist-coverage";
import { cardNameKey } from "@paper-pairings/shared/decklist";
import type { cardEntry } from "../validators";

type Face = {
  name?: string;
  printed_name?: string;
  flavor_name?: string;
  oracle_text?: string;
};
type Card = Face & {
  name: string;
  oracle_id?: string;
  layout: string;
  lang: string;
  games: string[];
  type_line?: string;
  keywords?: string[];
  legalities: Record<ConstructedFormat, string>;
  card_faces?: Face[];
  all_parts?: { name: string; component: string }[];
};
const codes = new Map([
  ["legal", "L"],
  ["not_legal", "N"],
  ["banned", "B"],
  ["restricted", "R"],
]);
const numbers = new Map([
  ["seven", 7],
  ["nine", 9],
]);
function copyLimit(card: Card) {
  if (/^Basic (?:Snow )?Land\b/.test(card.type_line ?? "")) return 0;
  const text = [
    card.oracle_text,
    ...(card.card_faces ?? []).map((f) => f.oracle_text),
  ].join("\n");
  if (/A deck can have any number of cards named /i.test(text)) return 0;
  const special = /A deck can have up to (\w+) cards named /i.exec(text);
  if (special) return numbers.get(special[1]) ?? -1;
  // Unknown card-specific limits need review instead of a false four-copy refusal.
  return /deck can have/i.test(text) ? -1 : 4;
}

const ignored = new Set([
  "token",
  "double_faced_token",
  "art_series",
  "emblem",
  "minigame",
]);
const plain = (name: string) => name.normalize("NFD").replace(/\p{M}/gu, "");

// Keep only the restriction for staff to read. Reminder text and the
// creature's other abilities are irrelevant to the deck check.
function companionRestriction(card: Card) {
  const line = /^Companion — (.+)$/m.exec(card.oracle_text ?? "")?.[1];
  return line?.split(" (")[0].trim();
}

// A short or shrunken export is more likely broken than true.
export function completeCounts(counts: number[], previous?: number[]) {
  return (
    counts.length === constructedFormats.length &&
    counts.every(
      (count, i) => count >= 1000 && (!previous || count >= previous[i] * 0.6),
    )
  );
}

// The full bulk export is larger than the action's memory budget.
export async function buildCatalog(lines: AsyncIterable<string>) {
  const cards = new Map<
    string,
    { row: CatalogRow; aliases: Set<string>; paper: boolean }
  >();
  for await (const line of lines) {
    const card = JSON.parse(line) as Card;
    if (!card.oracle_id || ignored.has(card.layout)) continue;
    const meld =
      card.layout === "meld" &&
      card.all_parts?.some(
        (p) => p.component === "meld_result" && p.name === card.name,
      );
    const flags = constructedFormats
      .map((format) => {
        const code = codes.get(card.legalities[format]);
        if (!code)
          throw new Error("Unexpected Scryfall legality for " + format);
        return meld ? "N" : code;
      })
      .join("");
    const keyword = card.keywords
      ? card.keywords.includes("Companion")
        ? "C"
        : "-"
      : "";
    const restriction =
      keyword === "C" ? companionRestriction(card) : undefined;
    const limit = copyLimit(card);
    let entry = cards.get(card.oracle_id);
    if (!entry) {
      entry = {
        row: restriction
          ? [card.name, flags + keyword, limit, null, restriction]
          : [card.name, flags + keyword, limit],
        aliases: new Set(),
        paper: false,
      };
      cards.set(card.oracle_id, entry);
    }
    if (
      entry.row[0] !== card.name ||
      entry.row[1].slice(0, constructedFormats.length) !== flags
    )
      throw new Error("Inconsistent Oracle identity: " + card.name);
    // Conflicting printings need review regardless of their export order.
    if (entry.row[1] !== flags + keyword) entry.row[1] = flags;
    if (entry.row[4] !== restriction) entry.row.length = 3;
    if (entry.row[2] !== limit) entry.row[2] = -1;
    entry.paper ||= card.games.includes("paper");
    const front = card.card_faces?.[0];
    for (const alias of [
      front?.name,
      ...(card.lang === "en"
        ? [
            card.flavor_name,
            card.printed_name,
            front?.flavor_name,
            front?.printed_name,
          ]
        : []),
    ])
      if (alias && alias !== card.name) entry.aliases.add(alias);
  }

  const rows = new Map<string, CatalogRow>();
  const aliases = new Map<string, CatalogRow | null>();
  function aliasFor(name: string, row: CatalogRow) {
    const key = cardNameKey(name);
    const previous = aliases.get(key);
    aliases.set(
      key,
      previous === undefined || previous?.[3] === row[0]
        ? row[4]
          ? [name, row[1], row[2], row[0], row[4]]
          : [name, row[1], row[2], row[0]]
        : null,
    );
  }
  // Resolve normalized-name collisions in a stable order as well.
  for (const id of [...cards.keys()].sort()) {
    const { row, aliases: names, paper } = cards.get(id)!;
    if (!paper) continue;
    const key = cardNameKey(row[0]);
    const previous = rows.get(key);
    if (!previous || !/[LBR]/.test(previous[1])) rows.set(key, row);
    else if (/[LBR]/.test(row[1]) && previous[1] !== row[1])
      throw new Error("Conflicting names: " + row[0]);
    for (const name of [row[0], ...names].sort()) {
      if (name !== row[0]) aliasFor(name, row);
      if (plain(name) !== name) aliasFor(plain(name), row);
    }
  }
  for (const [key, row] of aliases)
    if (row && !rows.has(key)) rows.set(key, row);
  const counts = constructedFormats.map(() => 0);
  // Stable code-unit order across hosts, independent of printing order.
  const sorted = [...rows.values()].sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  for (const row of sorted) {
    if (!row[3])
      counts.forEach((_, i) => {
        if (row[1][i] === "L") counts[i]++;
      });
  }
  return { counts, sorted };
}

export function cardEntries(rows: CatalogRow[]): Infer<typeof cardEntry>[] {
  return rows.map(
    ([name, legality, limit, canonical, companionRestriction]) => ({
      nameKey: cardNameKey(name),
      name,
      legality,
      limit,
      canonical: canonical ?? undefined,
      companionRestriction,
    }),
  );
}
