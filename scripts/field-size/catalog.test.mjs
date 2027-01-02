import assert from "node:assert/strict";
import test from "node:test";
import { UNKNOWN, deckFor, syntheticRelease } from "./catalog.mjs";

const count = (board) => board.reduce((sum, card) => sum + card.quantity, 0);

test("a seat always brings the same legal-sized deck", () => {
  for (const seat of [0, 1, 2047]) {
    const deck = deckFor(seat);
    assert.deepEqual(deck, deckFor(seat));
    assert.equal(count(deck.maindeck), 60);
    assert.equal(count(deck.sideboard), 15);
    const names = [...deck.maindeck, ...deck.sideboard].map((c) => c.name);
    assert.equal(new Set(names).size, names.length);
  }
  assert.notDeepEqual(deckFor(0).maindeck, deckFor(1).maindeck);
});

test("only the played cards are in decks, and the unknown one is asked for", async () => {
  const release = await syntheticRelease(0);
  assert.equal(release.parts.length, 128);
  const listed = new Set(
    release.parts.flatMap((part) => JSON.parse(part).map(([name]) => name)),
  );
  assert(!listed.has(UNKNOWN));
  for (let seat = 0; seat < 64; seat++) {
    const { maindeck, sideboard } = deckFor(seat);
    for (const { name } of [...maindeck, ...sideboard])
      assert(listed.has(name));
    const names = deckFor(seat, true).maindeck.map((card) => card.name);
    assert.equal(names.filter((name) => name === UNKNOWN).length, 1);
  }
});
