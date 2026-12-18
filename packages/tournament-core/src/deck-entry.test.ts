import { expect, test } from "vitest";
import {
  addCard,
  beginDeckEntry,
  editCard,
  reviewBoard,
  type PlayerDeck,
} from "./deck-entry";

test("structured edits preserve both boards and the reviewed revision independently of staff changes", () => {
  const saved = {
    revision: 3,
    decklist: {
      deckName: "Elves",
      maindeck: [{ name: "Forest", quantity: 60 }],
      sideboard: [],
    },
  } as unknown as PlayerDeck;
  let draft = beginDeckEntry(saved);
  saved.revision++;
  draft = addCard(draft, "sideboard");
  draft = editCard(draft, "sideboard", draft.sideboard[0], {
    name: " Island ",
    quantity: "4",
  });
  draft = editCard(draft, "maindeck", draft.maindeck[0], { quantity: "61" });
  expect(draft.expectedRevision).toBe(3);
  expect(saved.decklist?.maindeck[0].quantity).toBe(60);
  expect(reviewBoard(draft.maindeck)?.total).toBe(61);
  expect(reviewBoard(draft.sideboard)).toEqual({
    total: 4,
    cards: [{ name: "Island", quantity: 4 }],
  });
  draft = editCard(draft, "sideboard", draft.sideboard[0], null);
  expect(draft.sideboard).toEqual([]);
});
test.each(["", "0", "1.5", "1e2", "-1", "9007199254740992"])(
  "keeps incomplete quantities (%s) out of the payload",
  (quantity) => {
    expect(reviewBoard([{ name: "Plains", id: 1, quantity }])).toBeNull();
  },
);

test("a copy keeps only the destination revision and maps the declaration to an existing sideboard row", () => {
  const saved = {
    revision: 7,
    decklist: {
      rawText: "60 Island",
      maindeck: [{ name: "Island", quantity: 60 }],
      sideboard: [],
    },
  } as unknown as PlayerDeck;
  const companion = "Keruga, the Macrosage";
  const source = {
    revision: 2,
    rawText: "Private paste",
    deckName: "Travel",
    maindeck: [{ name: "Forest", quantity: 60 }],
    sideboard: [
      { name: "Island", quantity: 1 },
      { name: companion, quantity: 2 },
    ],
    companion,
  };
  expect(beginDeckEntry(saved).rawText).toBe("60 Island");
  const copy = beginDeckEntry(saved, source);
  expect(copy.expectedRevision).toBe(7);
  expect(copy.rawText).toBeUndefined();
  expect(copy.companionId).toBe(copy.sideboard[1].id);
  expect(reviewBoard(copy.sideboard)).toEqual({
    total: 3,
    cards: source.sideboard,
  });
  expect(
    beginDeckEntry(saved, { ...source, companion: undefined }).companionId,
  ).toBeUndefined();
});
