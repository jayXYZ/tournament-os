import assert from "node:assert/strict";
import test from "node:test";
import {
  FLOOR,
  fieldAnswers,
  latencies,
  median,
  playerName,
} from "./pages.mjs";

const MATCHES = "tournaments/publicResults:getPublicMatches";
const PAIRINGS = "tournaments/rounds:listRoundPairings";
const STANDINGS = "tournaments/publicResults:getPublicStandings";
const STAFF = "tournaments/rounds:listRoundStandings";

test("every page gets the same full field each time", () => {
  const answers = fieldAnswers(2048);
  assert.deepEqual(answers, fieldAnswers(2048));
  assert.equal(answers[MATCHES].matches.length, 1024);
  assert.equal(answers[PAIRINGS].length, 1024);
  assert.equal(answers[STANDINGS].standings.rows.length, 2048);
  assert.equal(answers[STAFF].length, 2048);
  const seated = answers[MATCHES].matches.flatMap((match) =>
    match.players.map((player) => player.name),
  );
  assert.equal(new Set(seated).size, 2048);
  assert.deepEqual(
    seated,
    answers[STANDINGS].standings.rows.map((row) => row.name),
  );
  // The round shown is one the page can select.
  const { round, phases } = answers[MATCHES];
  assert(phases[0].rounds.some((row) => row.roundId === round.roundId));
});

test("a full name matches one player, and the words before it match all", () => {
  const names = Array.from({ length: 2048 }, (_, i) => playerName(i));
  const last = names.at(-1);
  assert.equal(names.filter((name) => name.includes(last)).length, 1);
  const prefix = last.slice(0, -4);
  assert(names.every((name) => name.startsWith(prefix)));
});

test("an odd or empty field is refused", () => {
  for (const players of [0, 1, 17, 2.5])
    assert.throws(() => fieldAnswers(players), /even number/);
});

test("a press lasts as long as its slowest event", () => {
  const event = (interactionId, duration) => ({ interactionId, duration });
  assert.deepEqual(
    latencies(
      [
        event(7, 24),
        event(7, 40),
        event(9, 32),
        // Events outside an interaction, such as pointer moves.
        event(0, 500),
        event(undefined, 500),
      ],
      4,
    ),
    [FLOOR, FLOOR, 32, 40],
  );
});

test("more interactions than presses means another input got in", () => {
  assert.throws(
    () =>
      latencies(
        [
          { interactionId: 1, duration: 24 },
          { interactionId: 2, duration: 24 },
        ],
        1,
      ),
    /2 interactions for 1 presses/,
  );
});

test("the median of an even count is the midpoint", () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 2, 3]), 2.5);
  assert.throws(() => median([]), /No samples/);
});
