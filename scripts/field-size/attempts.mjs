// Count what happened to one mutation inside Convex. A client sees a write
// conflict only when the last internal retry fails, so client results alone
// cannot show how close a burst came to that limit.
export function tally(entries, identifier) {
  const runs = entries.filter(
    (e) => e.kind === "Completion" && e.identifier === identifier,
  );
  // Each request logs one line per attempt under a single request ID.
  const attempts = new Map();
  const tables = {};
  let committed = 0,
    refused = 0,
    exhausted = 0,
    conflicts = 0;
  for (const run of runs) {
    attempts.set(run.requestId, (attempts.get(run.requestId) ?? 0) + 1);
    if (run.occInfo) {
      conflicts++;
      const table = run.occInfo.tableName ?? "unknown";
      tables[table] = (tables[table] ?? 0) + 1;
      if (!run.willRetry) exhausted++;
    } else if (run.error) refused++;
    else committed++;
  }
  const byAttempts = {};
  for (const n of attempts.values()) byAttempts[n] = (byAttempts[n] ?? 0) + 1;
  return {
    requests: attempts.size,
    committed,
    refused,
    exhausted,
    conflicts,
    byAttempts,
    tables,
  };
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
