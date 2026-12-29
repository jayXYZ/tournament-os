import assert from "node:assert/strict";

// Count what happened to one mutation inside Convex. A client sees a write
// conflict only when the last internal retry fails, so client results alone
// cannot show how close a burst came to that limit.
//
// Each attempt logs one line under its request ID. Conflicts number from
// zero, and a socket client's resend keeps the ID and starts again at zero.
// Reject repeated lines and gaps in that numbering. A lost line directly
// before a commit leaves no gap, so callers must also compare `exhausted`
// with the failures or disconnects their clients saw.
export function tally(entries, identifier) {
  const runs = entries.filter(
    (e) => e.kind === "Completion" && e.identifier === identifier,
  );
  const requests = new Map();
  const seen = new Set();
  const tables = {};
  let exhausted = 0,
    conflicts = 0;
  for (const run of runs) {
    const { requestId, executionId, occInfo } = run;
    if (seen.has(executionId)) throw Error("Function log repeats an attempt");
    seen.add(executionId);
    const request = requests.get(requestId) ?? { attempts: 0, next: 0 };
    requests.set(requestId, request);
    if (request.state === "committed" || request.state === "refused")
      throw Error("Function log continues a finished request");
    request.attempts++;
    if (occInfo) {
      if (occInfo.retryCount !== request.next)
        throw Error("Function log is missing an attempt");
      conflicts++;
      const table = occInfo.tableName ?? "unknown";
      tables[table] = (tables[table] ?? 0) + 1;
      request.state = run.willRetry ? "retrying" : "exhausted";
      request.next = run.willRetry ? request.next + 1 : 0;
      if (!run.willRetry) exhausted++;
    } else request.state = run.error ? "refused" : "committed";
  }
  const byAttempts = {};
  const states = { committed: 0, refused: 0, exhausted: 0, retrying: 0 };
  for (const { attempts, state } of requests.values()) {
    byAttempts[attempts] = (byAttempts[attempts] ?? 0) + 1;
    states[state]++;
  }
  return {
    requests: requests.size,
    committed: states.committed,
    refused: states.refused,
    // Requests whose last logged attempt was not a final answer.
    unanswered: states.exhausted,
    retrying: states.retrying,
    // Includes exhausted requests that a client then resent.
    exhausted,
    conflicts,
    byAttempts,
    tables,
  };
}

// Whether the log has every final answer the clients received. An exhausted
// request that a client resent is not final until its next attempt appears.
export function settled(result, calls, failed) {
  return (
    result.requests === calls &&
    result.retrying === 0 &&
    result.committed === calls - failed &&
    result.unanswered === failed
  );
}

export function isConflict(error) {
  return String(error).includes("OptimisticConcurrencyControlFailure");
}

// Client options that count reconnects. The client stays silent when a
// socket closes without a reason or never opens, then recovers. Count every
// socket it creates and explain each extra one by a reported conflict.
export function watchSocket(Socket = WebSocket) {
  let created = 0,
    resent = 0;
  return {
    options: {
      webSocketConstructor: class extends Socket {
        constructor(...args) {
          super(...args);
          created++;
        }
      },
      onServerDisconnectError: (message) => {
        if (isConflict(message)) resent++;
      },
    },
    counts: () => ({ resent, dropped: Math.max(created - 1, 0) - resent }),
  };
}

// The same IDs the same number of times. A bare count or a set would miss a
// duplicate that hides a missing ID.
export function sameIds(actual, expected) {
  assert.deepEqual([...actual].sort(), [...expected].sort());
}

// Follow the log while a burst runs. The backend keeps a bounded history,
// so reading it only at the end could miss early attempts.
export async function follow(functionLogs) {
  const stop = new AbortController();
  const entries = [];
  // Start after everything already logged.
  let cursor = (await functionLogs(0, AbortSignal.timeout(5000))).newCursor;
  let failure;
  const polling = (async () => {
    while (!stop.signal.aborted) {
      const page = await functionLogs(cursor, stop.signal);
      entries.push(...page.entries);
      cursor = page.newCursor;
    }
  })().catch((error) => {
    if (!stop.signal.aborted) failure = error;
  });
  return {
    // Wait until the log accounts for every request, then stop reading.
    async finish(settled, wait = 10000) {
      const deadline = Date.now() + wait;
      while (!failure && !settled(entries) && Date.now() < deadline)
        await new Promise((resolve) => setTimeout(resolve, 20));
      stop.abort();
      await polling;
      if (failure) throw failure;
      if (!settled(entries)) throw Error("Function log is incomplete");
      return entries;
    },
  };
}
