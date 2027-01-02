import assert from "node:assert/strict";
import test from "node:test";
import {
  METRICS,
  amplification,
  answered,
  arrivals,
  byFunction,
  caughtUp,
  metered,
  mib,
  quantiles,
  runCost,
  tightest,
  usageTable,
} from "./usage.mjs";

const MATCHES = "tournaments/publicResults:getPublicMatches";
const RECORD = "tournaments/rounds:recordMatchResult";
const entry = (identifier, extra = {}) => ({
  kind: "Completion",
  udfType: "Query",
  identifier,
  cachedResult: false,
  error: null,
  occInfo: null,
  executionTime: 0.01,
  userExecutionTime: 0.004,
  returnBytes: 100,
  logLines: [],
  ...extra,
  usageStats: {
    databaseReadBytes: 0,
    databaseReadDocuments: 0,
    databaseWriteBytes: 0,
    ...extra.usageStats,
  },
});
const read = (bytes, extra) =>
  entry(MATCHES, {
    caller: "SyncWorker",
    usageStats: { databaseReadBytes: bytes, databaseReadDocuments: 2 },
    ...extra,
  });
const write = (extra) =>
  entry(RECORD, {
    udfType: "Mutation",
    usageStats: { databaseWriteBytes: 50, databaseReadBytes: 10 },
    ...extra,
  });
// Convex logs each console argument as a quoted string.
const metrics = (values) =>
  `[LOG] '${METRICS}' ` + JSON.stringify(JSON.stringify(values));
const used = (used, remaining) => ({ used, remaining });

test("quantiles use the nearest rank and leave the samples in order", () => {
  const values = [30, 10, 20.4];
  assert.deepEqual(quantiles(values), { p50: 20, p95: 30, max: 30 });
  assert.deepEqual(values, [30, 10, 20.4]);
  const hundred = Array.from({ length: 100 }, (_, i) => i + 1);
  assert.deepEqual(quantiles(hundred), { p50: 50, p95: 95, max: 100 });
  assert.equal(quantiles([]), null);
});

test("bytes print as binary megabytes", () => {
  assert.equal(mib(1024 * 1024 * 1.5), 1.5);
  assert.equal(mib(0), 0);
});

test("a cached answer is not a run, and a conflict still counts what it read", () => {
  const rows = byFunction([
    read(100),
    read(300, { executionTime: 0.2 }),
    read(900, { cachedResult: true }),
    write({ occInfo: { tableName: "tournamentMatches" }, error: "changed" }),
    write(),
    { kind: "Progress", identifier: MATCHES },
  ]);
  const matches = rows[MATCHES];
  assert.equal(matches.runs, 2);
  assert.equal(matches.cached, 1);
  assert.equal(matches.readBytes, 400);
  assert.equal(matches.readDocuments, 4);
  assert.equal(matches.largestReadBytes, 300);
  assert.equal(matches.slowestMs, 200);
  assert.equal(rows[RECORD].runs, 2);
  assert.equal(rows[RECORD].failed, 1);
  assert.equal(rows[RECORD].readBytes, 20);
});

test("the usage table puts the heaviest reader first", () => {
  const table = usageTable([write(), read(4096), read(4096)]);
  assert.deepEqual(Object.keys(table), [
    "publicResults:getPublicMatches",
    "rounds:recordMatchResult",
  ]);
});

test("amplification counts only the subscriptions a committed write reran", () => {
  assert.deepEqual(
    amplification([
      write(),
      write({ error: "changed", occInfo: {} }),
      read(100),
      read(200),
      read(100),
      read(100, { cachedResult: true }),
      // A one-off HTTP read is not a subscriber.
      read(5000, { caller: "HttpApi" }),
    ]),
    {
      writes: 1,
      writtenBytes: 50,
      queries: 3,
      cached: 1,
      readBytes: 400,
      queriesPerWrite: 3,
    },
  );
  assert.equal(amplification([read(1)]).queriesPerWrite, null);
});

test("the closest limit is the one with the largest share used", () => {
  const line = metrics({
    databaseQueries: used(2048, 2048),
    bytesRead: used(4_000_000, 12_000_000),
  });
  assert.deepEqual(tightest({ logLines: ["[LOG] 'unrelated'", line] }), {
    calls: 2048,
    name: "databaseQueries",
    share: 0.5,
  });
  assert.equal(tightest({ logLines: [] }), null);
  assert.equal(tightest({}), null);
});

test("a run's cost names the function that is missing from the log", () => {
  assert.throws(
    () => runCost([read(1)], RECORD),
    /recordMatchResult is missing/,
  );
  // A cached answer alone has no cost to report.
  assert.throws(
    () => runCost([read(1, { cachedResult: true })], MATCHES),
    /getPublicMatches is missing/,
  );
  const line = metrics({ databaseQueries: used(1024, 3072) });
  const cost = runCost(
    [read(1024 * 1024, { logLines: [line], executionTime: 0.25 })],
    MATCHES,
  );
  assert.equal(cost["server ms"], 250);
  assert.equal(cost["read MiB"], 1);
  assert.equal(cost.calls, 1024);
  assert.equal(cost["closest limit"], "databaseQueries 25%");
});

test("costs over several runs are each the largest, never an average", () => {
  const usage = (reads, documents, writes) => ({
    usageStats: {
      databaseReadBytes: reads * 1024 * 1024,
      databaseReadDocuments: documents,
      databaseWriteBytes: writes * 1024 * 1024,
    },
  });
  const cost = runCost(
    [write(usage(1, 90, 4)), write(usage(3, 10, 2)), write(usage(1, 2, 0))],
    RECORD,
  );
  assert.equal(cost["read MiB"], 3);
  assert.equal(cost.documents, 90);
  assert.equal(cost["written MiB"], 4);
});

test("the most calls and the closest limit can come from different runs", () => {
  const run = (calls, bytes) =>
    write({
      logLines: [
        metrics({
          databaseQueries: used(calls, 4096 - calls),
          bytesRead: used(bytes, 16_000_000 - bytes),
        }),
      ],
    });
  const cost = runCost([run(2000, 0), run(10, 10_000_000)], RECORD);
  assert.equal(cost.calls, 2000);
  assert.equal(cost["closest limit"], "bytesRead 63%");
});

// A log whose pages arrive after the given delays, then stays silent.
const delayed = (...pages) => {
  let cursor = 0;
  return async (from, signal) => {
    if (from === 0) return { entries: [], newCursor: 1 };
    const [ms, entries] = pages[cursor++] ?? [60000, []];
    await new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, ms);
      signal.addEventListener("abort", () => {
        clearTimeout(timer);
        reject(signal.reason);
      });
    });
    return { entries, newCursor: cursor + 1 };
  };
};

test("a slow log entry is waited for when the step still needs it", async () => {
  const log = () => delayed([5, [read(1)]], [250, [read(2)]]);
  const options = { quiet: 50 };
  const both = (entries) => answered(entries, { [MATCHES]: 2 });
  const waited = await metered(log(), async () => "done", {
    ...options,
    ready: both,
  });
  assert.equal(waited.result, "done");
  assert.equal(waited.entries.length, 2);
  // Silence alone would have ended it too early.
  const cut = await metered(log(), async () => "done", options);
  assert.equal(cut.entries.length, 1);
});

test("entries right after the last needed one are still included", async () => {
  const { entries } = await metered(
    delayed([5, [read(1)]], [30, [read(2)]]),
    async () => {},
    { quiet: 200, ready: (entries) => entries.length > 0 },
  );
  assert.equal(entries.length, 2);
});

test("failed work reports its own error, not the log's", async () => {
  await assert.rejects(
    metered(delayed(), async () => {
      throw Error("refused");
    }),
    /refused/,
  );
});

test("an arrival is the first update after the write that shows its state", () => {
  const update = (watcher, at, done, query = MATCHES) => ({
    watcher,
    query,
    at,
    state: { done },
  });
  const { times, missing } = arrivals(
    [
      // Already true before the write: an echo, not an arrival.
      update("a", 90, 1),
      update("a", 120, 0),
      update("a", 150, 1),
      update("a", 180, 1),
      update("b", 130, 1, "other"),
      update("c", 140, 1),
      // Not a watcher this step waits for.
      update("z", 110, 1),
    ],
    ["a", "b", "c"],
    MATCHES,
    (state) => state.done === 1,
    100,
  );
  assert.deepEqual(times, [
    ["a", 50],
    ["c", 40],
  ]);
  assert.deepEqual(missing, ["b"]);
});

test("a watcher is caught up when its slowest query arrives", () => {
  const standings = {
    times: [
      ["a", 400],
      ["b", 90],
    ],
  };
  const places = {
    times: [
      ["a", 20],
      ["b", 120],
    ],
  };
  assert.deepEqual(caughtUp([standings, places]), [400, 120]);
  assert.deepEqual(caughtUp([]), []);
});

test("a log is incomplete until every holder has an answer", () => {
  const two = [read(1), read(1, { cachedResult: true })];
  assert(answered(two, { [MATCHES]: 2 }));
  assert(!answered(two, { [MATCHES]: 3 }));
  assert(!answered(two, { [MATCHES]: 1, [RECORD]: 1 }));
  assert(answered(two, {}));
});
