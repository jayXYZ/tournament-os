import {
  bucketCount,
  bucketFor,
  constructedFormats,
  type CatalogRow,
  type ConstructedFormat,
} from "@paper-pairings/shared/decklist-coverage";
import { cardNameKey } from "@paper-pairings/shared/decklist";
import { cardImageUrl, type CardImageRow } from "./cardImages";

// Scryfall asks every client to name itself.
export const SCRYFALL_HEADERS = {
  "User-Agent": "PaperPairings/1.0 (tournament decklist checks)",
};

type Face = {
  name?: string;
  printed_name?: string;
  flavor_name?: string;
  oracle_text?: string;
  image_uris?: { png?: string };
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
  // Every export has these. They are optional for the legality tests.
  id?: string;
  cmc?: number;
  released_at?: string;
  set_name?: string;
  collector_number?: string;
  frame?: string;
  border_color?: string;
  promo?: boolean;
  oversized?: boolean;
  image_status?: string;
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

// Whether a printing has a usable picture, and of how many sides.
export function printingSides(
  card: Pick<
    Card,
    "id" | "games" | "oversized" | "image_status" | "image_uris" | "card_faces"
  >,
) {
  const front = card.image_uris ?? card.card_faces?.[0]?.image_uris;
  if (
    !card.id ||
    card.oversized ||
    !card.games.includes("paper") ||
    !["lowres", "highres_scan"].includes(card.image_status ?? "") ||
    // The address is worked out from the id, so check that it still can be.
    !front?.png?.startsWith(cardImageUrl(card.id, "front", "card"))
  )
    return 0;
  const back = card.image_uris ? null : card.card_faces?.[1]?.image_uris;
  return back?.png?.startsWith(cardImageUrl(card.id, "back", "card")) ? 2 : 1;
}

// The desk takes a request that is unanswered for five seconds as a lost
// connection and locks its controls (UNANSWERED_MS in broadcast-desk.tsx), so
// give up well before that.
const PRINTINGS_TIMEOUT_MS = 3000;

// The newest printings of a card, or null when Scryfall does not answer. One
// page of 175, which only basic lands go past.
export async function fetchPrintings(name: string) {
  // A name can hold one kind of quotation mark, as "Ach! Hans, Run!" does.
  const quote = name.includes('"') ? "'" : '"';
  const url = `https://api.scryfall.com/cards/search?${new URLSearchParams({
    q: `!${quote}${name}${quote} game:paper`,
    unique: "prints",
    order: "released",
    dir: "desc",
  })}`;
  try {
    const response = await fetch(url, {
      headers: { ...SCRYFALL_HEADERS, Accept: "application/json" },
      signal: AbortSignal.timeout(PRINTINGS_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`Scryfall returned ${response.status}`);
    const { data } = (await response.json()) as { data: Card[] };
    return data.flatMap((card) => {
      const sides = printingSides(card);
      if (!sides || cardNameKey(card.name) !== cardNameKey(name)) return [];
      return [
        {
          printingId: card.id!,
          label: `${card.set_name} #${card.collector_number} (${card.released_at?.slice(0, 4)})`,
          twoSided: sides === 2,
        },
      ];
    });
  } catch (error) {
    console.error("Printing lookup failed", error);
    return null;
  }
}

// The first regular English printing with a black border and a frame from 2003
// or later, whose name stays readable at the size a deck shows it. Lower comes
// first.
function printingOrder(card: Card) {
  return [
    card.lang === "en" ? 0 : 1,
    card.promo ? 1 : 0,
    card.border_color === "black" && Number(card.frame) >= 2003 ? 0 : 1,
    card.released_at,
    // Showcase and borderless versions are numbered after the regular one.
    /\d+/.exec(card.collector_number ?? "")?.[0].padStart(6, "0"),
    card.id,
  ].join(" ");
}

// This printing's picture, if it can be used. Null for a card whose picture
// fields are not as expected, so that it still counts for legality.
function catalogImage(card: Card): { order: string; row: CardImageRow } | null {
  try {
    const sides = printingSides(card);
    if (!sides) return null;
    return {
      order: printingOrder(card),
      row: [
        card.name,
        (card.type_line ?? "").split(" // ")[0],
        card.cmc ?? 0,
        card.id!,
        sides === 2 ? 1 : 0,
      ],
    };
  } catch {
    return null;
  }
}

// The full bulk export is larger than the action's memory budget.
export async function buildCatalog(lines: AsyncIterable<string>) {
  const cards = new Map<
    string,
    {
      row: CatalogRow;
      aliases: Set<string>;
      paper: boolean;
      image?: { order: string; row: CardImageRow };
    }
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
    const image = catalogImage(card);
    if (image && (!entry.image || image.order < entry.image.order))
      entry.image = image;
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
  // Two cards can share a name. Keep the picture of the one that kept it.
  const images = [...cards.values()].flatMap(({ image, row }) =>
    image && rows.get(cardNameKey(row[0])) === row ? [image.row] : [],
  );
  const buckets: CatalogRow[][] = Array.from({ length: bucketCount }, () => []);
  const counts = constructedFormats.map(() => 0);
  // Stable code-unit order across hosts, independent of printing order.
  const sorted = [...rows.values()].sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  for (const row of sorted) {
    buckets[bucketFor(row[0])].push(row);
    if (!row[3])
      counts.forEach((_, i) => {
        if (row[1][i] === "L") counts[i]++;
      });
  }
  return {
    parts: buckets.map((bucket) => JSON.stringify(bucket)),
    counts,
    sorted,
    images: images.sort(([a], [b]) => (a < b ? -1 : 1)),
  };
}
