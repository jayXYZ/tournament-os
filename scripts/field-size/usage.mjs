import { follow } from "./attempts.mjs";

// What a measured step cost, from Convex's own function log and the times its
// subscribers reported. Nothing here instruments the application.

export const mib = (bytes) => Math.round((bytes / 1024 / 1024) * 100) / 100;

// Nearest rank, like the other field-size probes.
export function quantiles(values) {
  if (!values.length) return null;
  const sorted = values.toSorted((a, b) => a - b);
  const at = (q) => Math.round(sorted[Math.ceil(sorted.length * q) - 1]);
  return { p50: at(0.5), p95: at(0.95), max: at(1) };
}

// One row per function. A conflict or a refusal still read what it read, so
// it counts as a run. A cached answer ran nothing and is counted apart.
export function byFunction(entries) {
  const rows = {};
  for (const entry of entries) {
    if (entry.kind !== "Completion") continue;
    const row = (rows[entry.identifier] ??= {
      runs: 0,
      cached: 0,
      failed: 0,
      readBytes: 0,
      readDocuments: 0,
      writtenBytes: 0,
      returnedBytes: 0,
      slowestMs: 0,
      slowestUserMs: 0,
      largestReadBytes: 0,
      largestReadDocuments: 0,
      largestWrittenBytes: 0,
    });
    if (entry.cachedResult) {
      row.cached++;
      continue;
    }
    const { usageStats: usage } = entry;
    row.runs++;
    if (entry.error || entry.occInfo) row.failed++;
    row.readBytes += usage.databaseReadBytes;
    row.readDocuments += usage.databaseReadDocuments;
    row.writtenBytes += usage.databaseWriteBytes;
    row.returnedBytes += entry.returnBytes ?? 0;
    row.largestReadBytes = Math.max(
      row.largestReadBytes,
      usage.databaseReadBytes,
    );
    row.largestReadDocuments = Math.max(
      row.largestReadDocuments,
      usage.databaseReadDocuments,
    );
    row.largestWrittenBytes = Math.max(
      row.largestWrittenBytes,
      usage.databaseWriteBytes,
    );
    row.slowestMs = Math.max(row.slowestMs, entry.executionTime * 1000);
    row.slowestUserMs = Math.max(
      row.slowestUserMs,
      (entry.userExecutionTime ?? 0) * 1000,
    );
  }
  return rows;
}

// Marks the line `logMetrics` in steps.mjs adds to a disposable copy.
export const METRICS = "transaction metrics";

// How close a run came to whichever transaction limit it came closest to.
// The value is null for a run without that line, such as a refused one.
export function tightest({ logLines = [] }) {
  const line = logLines.findLast((text) => text.includes(METRICS));
  if (!line) return null;
  // Convex logs each argument as a quoted string.
  const json = line.slice(line.indexOf("{"), line.lastIndexOf("}") + 1);
  const metrics = JSON.parse(json.replaceAll('\\"', '"'));
  const [name, share] = Object.entries(metrics)
    .map(([name, { used, remaining }]) => [
      name,
      used + remaining > 0 ? used / (used + remaining) : 0,
    ])
    .toSorted(([, a], [, b]) => b - a)[0];
  return { calls: metrics.databaseQueries.used, name, share };
}

// The largest value of each cost over the runs of one function. With more
// than one run they can come from different ones.
export function runCost(entries, name) {
  const row = byFunction(entries)[name];
  if (!row?.runs) throw Error(name + " is missing from the function log");
  const limits = entries
    .filter((entry) => entry.identifier === name && entry.kind === "Completion")
    .map(tightest)
    .filter(Boolean);
  const [closest] = limits.toSorted((a, b) => b.share - a.share);
  return {
    "server ms": Math.round(row.slowestMs),
    "JavaScript ms": Math.round(row.slowestUserMs),
    "read MiB": mib(row.largestReadBytes),
    "written MiB": mib(row.largestWrittenBytes),
    documents: row.largestReadDocuments,
    calls: closest ? Math.max(...limits.map(({ calls }) => calls)) : null,
    "closest limit": closest
      ? `${closest.name} ${Math.round(closest.share * 100)}%`
      : null,
  };
}

// Everything subscriptions read because of the writes in the same step.
export function amplification(entries) {
  let queries = 0,
    cached = 0,
    readBytes = 0,
    writes = 0,
    writtenBytes = 0;
  for (const entry of entries) {
    if (entry.kind !== "Completion") continue;
    if (entry.udfType === "Mutation" && !entry.error && !entry.occInfo) {
      writes++;
      writtenBytes += entry.usageStats.databaseWriteBytes;
    } else if (entry.udfType === "Query" && entry.caller === "SyncWorker") {
      if (entry.cachedResult) cached++;
      else {
        queries++;
        readBytes += entry.usageStats.databaseReadBytes;
      }
    }
  }
  return {
    writes,
    writtenBytes,
    queries,
    cached,
    readBytes,
    queriesPerWrite: writes ? Math.round((queries / writes) * 10) / 10 : null,
  };
}

// When each watcher first showed the awaited state, as [watcher, milliseconds
// after `since`]. Updates from before the write are ignored: a late echo of an
// earlier state must not count, and neither may a state that already held.
export function arrivals(updates, watchers, query, reached, since) {
  const waiting = new Set(watchers);
  const times = [];
  for (const update of updates) {
    if (update.query !== query || update.at < since) continue;
    if (!waiting.has(update.watcher) || !reached(update.state)) continue;
    waiting.delete(update.watcher);
    times.push([update.watcher, update.at - since]);
  }
  return { times, missing: [...waiting] };
}

// One time per watcher: when the last thing it waited for arrived. Counting
// each query instead would let a fast one hide a page that is still stale.
export function caughtUp(results) {
  const latest = new Map();
  for (const { times } of results)
    for (const [watcher, ms] of times)
      latest.set(watcher, Math.max(latest.get(watcher) ?? 0, ms));
  return [...latest.values()];
}

// Whether the log already holds an answer, run or cached, for everyone who
// holds each of these queries.
export function answered(entries, holders) {
  const rows = byFunction(entries);
  return Object.entries(holders).every(([name, count]) => {
    const row = rows[name];
    return row !== undefined && row.runs + row.cached >= count;
  });
}

// The log after `work`. It ends once `ready` accepts the entries and nothing
// more has been logged for `quiet` milliseconds, so the log of a slow rerun is
// not cut off.
export async function metered(
  functionLogs,
  work,
  { quiet = 400, ready = () => true } = {},
) {
  const tail = await follow(functionLogs);
  let result;
  try {
    result = await work();
  } catch (error) {
    await tail.finish(() => true).catch(() => {});
    throw error;
  }
  let seen = -1,
    changed = 0;
  const entries = await tail.finish((entries) => {
    if (entries.length !== seen) {
      seen = entries.length;
      changed = Date.now();
    }
    return Date.now() - changed >= quiet && ready(entries);
  }, 30000);
  return { result, entries };
}

// Rows for console.table, largest total read first.
export function usageTable(entries) {
  return Object.fromEntries(
    Object.entries(byFunction(entries))
      .toSorted(([, a], [, b]) => b.readBytes - a.readBytes)
      .map(([name, row]) => [
        name.replace(/^tournaments\//, ""),
        {
          runs: row.runs,
          cached: row.cached,
          failed: row.failed,
          "read MiB": mib(row.readBytes),
          documents: row.readDocuments,
          "largest read MiB": mib(row.largestReadBytes),
          "written MiB": mib(row.writtenBytes),
          "returned MiB": mib(row.returnedBytes),
          "slowest ms": Math.round(row.slowestMs),
        },
      ]),
  );
}
