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
  companionId?: number;
  rawText?: string;
};

// Snapshot only on an explicit edit or copy. The revision always belongs to
// the destination. Only editing its own list can retain paste provenance.
export function beginDeckEntry(
  saved: PlayerDeck,
  source?: Boards & { deckName?: string },
): DeckEntry {
  const list = source ?? saved.decklist;
  return {
    expectedRevision: saved.revision,
    deckName: list?.deckName ?? "",
    ...deckRows(list, source ? undefined : saved.decklist?.rawText),
  };
}

export function deckRows(list: Boards | null, rawText?: string) {
  let nextId = 0;
  const board = (key: Board) =>
    (list?.[key] ?? []).map(({ name, quantity }) => ({
      id: nextId++,
      name,
      quantity: String(quantity),
    }));
  const maindeck = board("maindeck");
  const sideboard = board("sideboard");
  return {
    maindeck,
    sideboard,
    nextId,
    rawText,
    companionId: sideboard.find((row) => row.name === list?.companion)?.id,
  };
}

export function addCard(entry: DeckEntry, board: Board): DeckEntry {
  return {
    ...entry,
    rawText: undefined,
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
    rawText: undefined,
    companionId:
      change === null && entry.companionId === row.id
        ? undefined
        : entry.companionId,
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
