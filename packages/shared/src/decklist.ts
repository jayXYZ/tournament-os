import type { Catalog } from "./decklist-coverage";
import { MAX_CARD_NAME_LENGTH } from "./decklist-limits";
import exceptions from "./decklist-parser-exceptions.json";

export function cardNameKey(name: string) {
  return name
    .trim()
    .normalize("NFC")
    .toLowerCase()
    .replace(/’/g, "'")
    .replace(/\s+/g, " ")
    .replace(/ ?\/{2,3} ?/g, " // ");
}

const parserExceptions = new Set(exceptions.map(cardNameKey));

export const MAX_BOARD_ENTRIES = 500;
export const MAX_BOARD_CARDS = 5000;
export const MAX_RAW_TEXT_LENGTH = 64 * 1024;
export type CardEntry = { name: string; quantity: number };
export type Boards = {
  maindeck: CardEntry[];
  sideboard: CardEntry[];
  // Names one copy already included in a sideboard row.
  companion?: string;
};

export function boardCardCount(entries: CardEntry[]) {
  return entries.reduce((sum, entry) => sum + entry.quantity, 0);
}

// Apply the same limits before merging for both structured and pasted lists.
// A bad line never changes the running counts or the spelling of a prior row.
function boardBuilder(label: string) {
  const byName = new Map<string, CardEntry>();
  let rows = 0;
  let count = 0;
  return {
    add(entry: CardEntry) {
      const name = entry.name.trim();
      if (!name) return `${label} contains an entry with an empty card name`;
      if (name.length > MAX_CARD_NAME_LENGTH)
        return `${label} contains a card name that is too long`;
      if (!Number.isInteger(entry.quantity) || entry.quantity < 1)
        return `${label}: card quantities must be positive whole numbers`;
      if (rows >= MAX_BOARD_ENTRIES)
        return `${label} has more than ${MAX_BOARD_ENTRIES} entries`;
      if (count + entry.quantity > MAX_BOARD_CARDS)
        return `${label} has more than ${MAX_BOARD_CARDS} cards`;
      rows++;
      count += entry.quantity;
      const key = name.toLowerCase();
      const previous = byName.get(key);
      if (previous) previous.quantity += entry.quantity;
      else byName.set(key, { name, quantity: entry.quantity });
    },
    entries: () => [...byName.values()],
  };
}

export function normalizeBoard(label: string, entries: CardEntry[]) {
  const board = boardBuilder(label);
  for (const entry of entries) {
    const error = board.add(entry);
    if (error) return { error } as const;
  }
  return { entries: board.entries() } as const;
}

export function parseDecklist(
  text: string,
  catalog?: Catalog["cards"],
): Boards & { errors: { line: number; message: string }[] } {
  const errors: { line: number; message: string }[] = [];
  if (text.length > MAX_RAW_TEXT_LENGTH) {
    return {
      maindeck: [],
      sideboard: [],
      errors: [
        {
          line: 1,
          message: `Decklist text exceeds ${MAX_RAW_TEXT_LENGTH} characters.`,
        },
      ],
    };
  }
  const main = boardBuilder("Maindeck");
  const side = boardBuilder("Sideboard");
  const declaration = boardBuilder("Companion");
  let header: number | undefined;
  let declaredLine = 0;
  let board = main;
  for (const [index, raw] of text.split(/\r\n?|\n/).entries()) {
    const line = raw.trim();
    if (!line) continue;
    if (/^companion:?$/i.test(line)) {
      if (header)
        errors.push({
          line: index + 1,
          message: "Use only one Companion section.",
        });
      else header = index + 1;
      board = declaration;
      continue;
    }
    if (/^(deck|mainboard|maindeck|sideboard):?$/i.test(line)) {
      board = /^sideboard/i.test(line) ? side : main;
      continue;
    }
    const fail = (message: string) => errors.push({ line: index + 1, message });
    const row = /^(\d+)(x?)\s+(.+)$/i.exec(line);
    const printed = row?.[3]
      .replace(/\s\*[fe]\*$/i, "")
      .trimEnd()
      .replace(/\s\([a-z0-9]{2,6}\)\s+(?:[a-z0-9]{2,6}-)?\d+[a-z]?★?$/i, "")
      .trim();
    // Resolve a detached multiplier after stripping printing details. X
    // alone is a card name, including when followed by a finish or set code.
    const name = row?.[2] ? printed : printed?.replace(/^x\s+/i, "");
    const known =
      name &&
      (parserExceptions.has(cardNameKey(name)) ||
        catalog?.has(cardNameKey(name)));
    // A second quantity is ambiguous unless the full name is in the catalog.
    if (
      !row ||
      !name ||
      (/^(?:x\d*|[+-]?\d+(?:\.\d+)?x?)(?:\s|$)/i.test(name) && !known)
    ) {
      fail("Enter one positive quantity followed by a card name.");
      continue;
    }
    if (!known && /[()[\]]|\*[fe]\*/i.test(name)) {
      fail("Check the card name and use (SET) 123 for printing details.");
      continue;
    }
    if (board === declaration) {
      if (declaredLine || Number(row[1]) !== 1) {
        fail("Declare exactly one Companion copy.");
        continue;
      }
      declaredLine = index + 1;
    }
    const error = board.add({ quantity: Number(row[1]), name });
    if (error) fail(error);
  }
  if (header && !declaredLine)
    errors.push({ line: header, message: "Add one card under Companion." });
  const declared = declaration.entries()[0];
  let companion: string | undefined;
  if (declared) {
    // Exports can repeat the declared copy in the full sideboard. Treat
    // the sideboard quantity as inclusive, even under a catalog alias.
    const identity = (name: string) => {
      const key = cardNameKey(name);
      return cardNameKey(catalog?.get(key)?.[3] ?? key);
    };
    const id = identity(declared.name);
    const match = side.entries().find((entry) => identity(entry.name) === id);
    if (match) companion = match.name;
    else {
      const error = side.add(declared);
      if (error) errors.push({ line: declaredLine, message: error });
      companion = declared.name;
    }
  }
  return {
    maindeck: main.entries(),
    sideboard: side.entries(),
    companion,
    errors,
  };
}

export function boardsEqual(a: Boards, b: Boards) {
  return (
    a.companion === b.companion &&
    (["maindeck", "sideboard"] as const).every(
      (board) =>
        a[board].length === b[board].length &&
        a[board].every(
          (entry, i) =>
            entry.name === b[board][i].name &&
            entry.quantity === b[board][i].quantity,
        ),
    )
  );
}
