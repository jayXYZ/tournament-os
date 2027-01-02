import assert from "node:assert/strict";
import test from "node:test";
import { DESKS, planBurst, winnerFirst } from "./burst.mjs";

// Table t seats players 2t and 2t + 1.
const sheet = (tables) =>
  Array.from({ length: tables }, (_, t) => ({
    players: [{ playerId: 2 * t }, { playerId: 2 * t + 1 }],
  }));
const plan = (tables, watched, results) => {
  const rows = sheet(tables);
  const on = new Set(watched);
  const made = planBurst(rows, on, results);
  const seen = (row) => row.players.some(({ playerId }) => on.has(playerId));
  // Nothing is entered twice, and nothing watched is lost.
  assert.equal(made.burst.length, results);
  assert.equal(new Set([made.first, ...made.burst]).size, results + 1);
  assert.deepEqual(made.burst.slice(-made.wave.length), made.wave);
  const left = rows.filter(
    (row) => row !== made.first && !made.burst.includes(row) && seen(row),
  );
  assert.deepEqual(made.open, left);
  return made;
};
const range = (count, step = 1) =>
  Array.from({ length: count }, (_, i) => i * step);

test("the small run in the guide fills its last group with other tables", () => {
  const { wave, open } = plan(64, range(8, 2), 16);
  assert.equal(wave.length, 7);
  assert.equal(open.length, 0);
});

test("watched players paired together share a table", () => {
  const { wave } = plan(64, range(8), 16);
  assert.equal(wave.length, 3);
});

test("a full field times eight watched tables and leaves the rest open", () => {
  const { wave, open } = plan(1024, range(64, 2), 64);
  assert.equal(wave.length, DESKS);
  assert.equal(open.length, 64 - 1 - DESKS);
});

test("watched tables fill the burst when there are no others", () => {
  const { wave, open } = plan(64, range(64, 2), 48);
  assert.equal(wave.length, DESKS);
  assert.equal(open.length, 64 - 1 - 48);
});

test("the same player wins whichever seat is listed first", () => {
  const a = { playerId: "z", playerName: "Player001" };
  const b = { playerId: "a", playerName: "Test Player 7" };
  assert.deepEqual(winnerFirst({ players: [a, b] }), [a, b]);
  assert.deepEqual(winnerFirst({ players: [b, a] }), [a, b]);
});

test("plans that cannot be timed are refused", () => {
  assert.throws(() => plan(64, range(8), 10), /groups of 8/);
  assert.throws(() => plan(64, range(8), 0), /groups of 8/);
  assert.throws(() => plan(17, range(8), 16), /Too few tables/);
  assert.throws(() => plan(64, [0, 1], 16), /two or more tables/);
});
