import assert from "node:assert/strict";
import test from "node:test";
import { follow, sameIds, tally } from "./attempts.mjs";

const name = "tournaments/registrations:registerSelf";
let executions = 0;
const run = (requestId, extra = {}) => ({
  kind: "Completion",
  identifier: name,
  requestId,
  executionId: executions++,
  error: null,
  occInfo: null,
  willRetry: false,
  ...extra,
});
const conflict = (requestId, retryCount, willRetry = true, tableName) =>
  run(requestId, {
    error: "changed while this mutation was being run",
    occInfo: { tableName: tableName ?? "tournaments", retryCount },
    willRetry,
  });

test("an absorbed conflict is separate from an exhausted one", () => {
  const result = tally(
    [
      run("first"),
      conflict("recovered", 0),
      conflict("lost", 0),
      conflict("recovered", 1),
      run("recovered"),
      conflict("lost", 1, false),
    ],
    name,
  );
  assert.deepEqual(result, {
    requests: 3,
    committed: 2,
    refused: 0,
    unanswered: 1,
    retrying: 0,
    exhausted: 1,
    conflicts: 4,
    byAttempts: { 1: 1, 2: 1, 3: 1 },
    tables: { tournaments: 4 },
  });
});

test("a resent request commits but still counts as exhausted", () => {
  const result = tally(
    [
      conflict("a", 0),
      conflict("a", 1, false),
      conflict("a", 0, true, "appCounters"),
      run("a"),
    ],
    name,
  );
  assert.equal(result.requests, 1);
  assert.equal(result.committed, 1);
  assert.equal(result.unanswered, 0);
  assert.equal(result.exhausted, 1);
  assert.deepEqual(result.tables, { tournaments: 2, appCounters: 1 });
});

test("application refusals are not conflicts and other functions are ignored", () => {
  const result = tally(
    [
      run("full", { error: "Tournament is at capacity" }),
      conflict("busy", 0),
      { ...run("query"), identifier: "tournaments/rounds:getPairingsBoard" },
      { ...run("progress"), kind: "Progress" },
    ],
    name,
  );
  assert.equal(result.requests, 2);
  assert.equal(result.refused, 1);
  assert.equal(result.retrying, 1);
  assert.equal(result.exhausted, 0);
});

test("repeated and missing attempts are errors", () => {
  const once = run("a");
  assert.throws(() => tally([once, once], name), /repeats an attempt/);
  assert.throws(() => tally([run("a"), run("a")], name), /finished request/);
  assert.throws(() => tally([conflict("a", 1)], name), /missing an attempt/);
  assert.throws(
    () => tally([conflict("a", 0), conflict("a", 2, false)], name),
    /missing an attempt/,
  );
});

test("matching IDs rejects duplicate, missing and unexpected entries", () => {
  sameIds(["b", "a"], ["a", "b"]);
  for (const actual of [["a", "a"], ["a"], ["a", "b", "b"], ["a", "b", "c"]])
    assert.throws(() => sameIds(actual, ["a", "b"]));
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
    log([[run("before")], [conflict("a", 0)], [run("a")]]),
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
