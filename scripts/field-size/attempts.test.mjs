import assert from "node:assert/strict";
import test from "node:test";
import { follow, tally } from "./attempts.mjs";

const name = "tournaments/registrations:registerSelf";
const run = (requestId, extra = {}) => ({
  kind: "Completion",
  identifier: name,
  requestId,
  error: null,
  occInfo: null,
  willRetry: false,
  ...extra,
});
const conflict = (requestId, willRetry, tableName = "tournaments") =>
  run(requestId, {
    error: "changed while this mutation was being run",
    occInfo: { tableName },
    willRetry,
  });

test("an absorbed conflict is separate from an exhausted one", () => {
  const result = tally(
    [
      run("first"),
      conflict("recovered", true),
      conflict("recovered", true),
      run("recovered"),
      conflict("lost", true),
      conflict("lost", false),
    ],
    name,
  );
  assert.deepEqual(result, {
    requests: 3,
    committed: 2,
    refused: 0,
    exhausted: 1,
    conflicts: 4,
    byAttempts: { 1: 1, 2: 1, 3: 1 },
    tables: { tournaments: 4 },
  });
});

test("application refusals are not conflicts and other functions are ignored", () => {
  const result = tally(
    [
      run("full", { error: "Tournament is at capacity" }),
      conflict("other", true, null),
      run("other"),
      { ...run("query"), identifier: "tournaments/rounds:getPairingsBoard" },
      { ...run("progress"), kind: "Progress" },
    ],
    name,
  );
  assert.equal(result.requests, 2);
  assert.equal(result.refused, 1);
  assert.equal(result.exhausted, 0);
  assert.deepEqual(result.tables, { unknown: 1 });
});

// Pages arrive in order, then the endpoint holds the request open.
function log(pages) {
  return (cursor, signal) =>
    cursor < pages.length
      ? Promise.resolve({ entries: pages[cursor], newCursor: cursor + 1 })
      : new Promise((_, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason));
        });
}

test("following skips earlier entries and stops once every request is settled", async () => {
  const tail = await follow(
    log([[run("before")], [conflict("a", true)], [run("a")]]),
  );
  const entries = await tail.finish(
    (seen) => tally(seen, name).committed === 1,
  );
  assert.deepEqual(
    entries.map((e) => [e.requestId, e.willRetry]),
    [
      ["a", true],
      ["a", false],
    ],
  );
});

test("a failed or incomplete log is an error", async () => {
  let calls = 0;
  const broken = await follow(async () => {
    if (calls++) throw Error("Function log 500");
    return { entries: [], newCursor: 1 };
  });
  await assert.rejects(
    broken.finish(() => false),
    /Function log 500/,
  );
  const short = await follow(log([[], [run("a")]]));
  await assert.rejects(
    short.finish((seen) => seen.length === 2, 50),
    /incomplete/,
  );
});
