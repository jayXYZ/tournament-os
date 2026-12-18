import type { Boards } from "@paper-pairings/shared/decklist";
import type { FunctionReturnType } from "convex/server";
import type { api } from "@paper-pairings/backend/convex/_generated/api";

export type PlayerDeck = NonNullable<
  FunctionReturnType<typeof api.tournaments.decklists.getMyDecklist>
>;
export type Board = "maindeck" | "sideboard";
export type CardInput = { id: number; name: string; quantity: string };
export type DeckEntry = {
  expectedRevision: number;
  deckName: string;
  maindeck: CardInput[];
  sideboard: CardInput[];
  nextId: number;
};

// The destination supplies the revision even when the cards come from
// another event. A copy has no original paste.
type DeckSnapshot = {
  revision: number;
  decklist: (Boards & { deckName?: string; rawText?: string }) | null;
};

// Start from a snapshot only on an explicit edit. Incoming revisions never
// replace a draft or silently become the revision it would overwrite.
export function beginDeckEntry(saved: DeckSnapshot): DeckEntry {
  let nextId = 0;
  const board = (key: Board) =>
    (saved.decklist?.[key] ?? []).map(({ name, quantity }) => ({
      id: nextId++,
      name,
      quantity: String(quantity),
    }));
  return {
    expectedRevision: saved.revision,
    deckName: saved.decklist?.deckName ?? "",
    maindeck: board("maindeck"),
    sideboard: board("sideboard"),
    nextId,
  };
}

export function addCard(entry: DeckEntry, board: Board): DeckEntry {
  return {
    ...entry,
    nextId: entry.nextId + 1,
    [board]: [...entry[board], { id: entry.nextId, name: "", quantity: "1" }],
  };
}

export function editCard(
  entry: DeckEntry,
  board: Board,
  row: CardInput,
  change: Partial<Pick<CardInput, "name" | "quantity">> | null,
): DeckEntry {
  return {
    ...entry,
    [board]:
      change === null
        ? entry[board].filter((item) => item.id !== row.id)
        : entry[board].map((item) =>
            item.id === row.id ? { ...item, ...change } : item,
          ),
  };
}

export function reviewBoard(rows: CardInput[]) {
  let total = 0;
  const cards = [];
  for (const row of rows) {
    const name = row.name.trim();
    const quantity = Number(row.quantity);
    if (
      !name ||
      !/^\d+$/.test(row.quantity) ||
      !Number.isSafeInteger(quantity) ||
      quantity < 1
    ) {
      return null;
    }
    total += quantity;
    cards.push({ name, quantity });
  }
  return { cards, total };
}
