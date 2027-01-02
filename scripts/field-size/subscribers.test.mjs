import assert from "node:assert/strict";
import test from "node:test";
import { subscribe } from "./subscribers.mjs";
import {
  BOARD,
  EVENT,
  eventPage,
  holders,
  pairingsPage,
  playerView,
  UNPAIRED,
} from "./watchers.mjs";

const at = { tournamentId: "t", publicCode: "CODE", roundId: "r" };

test("a subscriber that has already died fails the step and still closes", async () => {
  // Nothing listens there. The worker dies on the missing query list first.
  const access = { url: "http://127.0.0.1:9", key: "none" };
  const audience = subscribe(access, [{ id: "a", queries: null }]);
  await assert.rejects(
    audience.until(() => false, "An update", 10000),
    /not iterable/,
  );
  await new Promise((resolve) => setTimeout(resolve, 200));
  await audience.close();
});

test("dropping a query waits for every worker, and fails if one has died", async () => {
  // No backend listens there, so the clients keep trying to connect.
  const access = { url: "http://127.0.0.1:9", key: "none" };
  const queries = [[UNPAIRED, { roundId: "r" }]];
  const audience = subscribe(access, [
    { id: "a", queries },
    { id: "b", queries },
  ]);
  await audience.drop(UNPAIRED);
  // An acknowledgement is not something a watcher saw.
  assert.deepEqual(audience.updates, []);
  await audience.close();

  const broken = subscribe(access, [{ id: "a", queries: null }]);
  await assert.rejects(broken.drop(UNPAIRED), /not iterable/);
  await broken.close();
});

test("holders counts each page's queries once per watcher", () => {
  const counts = holders([
    { queries: playerView(at) },
    { queries: playerView(at) },
    { queries: eventPage(at) },
    { queries: pairingsPage(at) },
  ]);
  assert.equal(counts[EVENT], 3);
  assert.equal(counts[BOARD], 1);
  assert.equal(counts["tournaments/player:getMyAlerts"], 3);
  assert.equal(counts[UNPAIRED], 1);
});

test("no page holds the same query twice", () => {
  for (const page of [playerView, eventPage, pairingsPage]) {
    const names = page(at).map(([name]) => name);
    assert.equal(new Set(names).size, names.length);
  }
});
