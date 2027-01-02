import {
  isMainThread,
  parentPort,
  Worker,
  workerData,
} from "node:worker_threads";
import { anyApi } from "convex/server";
import { connect } from "./local.mjs";

// Browsers decode their own updates. One Node thread would decode all of
// them in turn and report its own queue as Convex latency, so each worker
// holds a share of the sockets. Workers reduce every result to the few values
// a step waits for.
const reduce = {
  "tournaments/lifecycle:getPublicTournament": (v) => ({
    timer: v?.tournament.roundTimer?.kind ?? null,
  }),
  "tournaments/publicResults:getPublicMatches": (v) => ({
    roundId: v?.round?.roundId ?? null,
    matches: v?.matches.length ?? 0,
    scored: v?.matches.filter((m) => m.matchStatus === "completed").length ?? 0,
  }),
  "tournaments/publicResults:getPublicStandings": (v) => ({
    round: v?.standings?.roundNumber ?? null,
    rows: v?.standings?.rows.length ?? 0,
  }),
  "tournaments/player:getMyStanding": (v) => ({ rank: v?.rank ?? null }),
  "tournaments/player:getMyCurrentMatch": (v) => ({
    kind: v?.kind ?? null,
    status: v?.match?.matchStatus ?? null,
  }),
  "tournaments/rounds:getPairingsBoard": (v) => ({
    timer: v?.tournament.roundTimer?.kind ?? null,
    step: v?.nextStep.kind ?? null,
  }),
  "tournaments/rounds:listRoundPairings": (v) => ({
    scored:
      v?.filter((row) => row.match.matchStatus === "completed").length ?? 0,
  }),
  "tournaments/decklists:listMissingDecklists": (v) => ({
    missing: v?.length ?? null,
  }),
};
// A page shows a sliced round once every slice has loaded, so its watcher
// reports the slices together.
const combine = {
  "tournaments/publicResults:getPublicMatches": (parts) => ({
    roundId: parts.every((part) => part.roundId === parts[0].roundId)
      ? parts[0].roundId
      : null,
    matches: total(parts, "matches"),
    scored: total(parts, "scored"),
  }),
  "tournaments/rounds:listRoundPairings": (parts) => ({
    scored: total(parts, "scored"),
  }),
};
const total = (parts, key) => parts.reduce((sum, part) => sum + part[key], 0);
// Worker and main clocks start at different times.
const clock = () => performance.timeOrigin + performance.now();
export const now = clock;

const reference = (name) => {
  const [path, fn] = name.split(":");
  return path.split("/").reduce((at, part) => at[part], anyApi)[fn];
};

if (!isMainThread && workerData?.fieldSubscribers) {
  const { access, watchers } = workerData.fieldSubscribers;
  const open = [];
  const clients = watchers.map(({ id, subject, queries }) => {
    const client = connect(access, subject, { logger: false });
    const loaded = {};
    for (const [query, args] of queries) {
      const parts = (loaded[query] ??= []);
      const part = parts.push(undefined) - 1;
      const unsubscribe = client.onUpdate(
        reference(query),
        args,
        (value) => {
          const at = clock();
          parts[part] = (reduce[query] ?? (() => ({})))(value);
          if (parts.includes(undefined)) return;
          const state = combine[query]?.(parts) ?? parts[0];
          parentPort.postMessage({ watcher: id, query, at, state });
        },
        (error) =>
          parentPort.postMessage({ watcher: id, query, error: String(error) }),
      );
      open.push({ query, unsubscribe });
    }
    return client;
  });
  parentPort.on("message", async ({ drop }) => {
    if (drop) {
      for (const { query, unsubscribe } of open)
        if (query === drop) unsubscribe();
      return parentPort.postMessage({ dropped: drop });
    }
    await Promise.all(clients.map((client) => client.close()));
    parentPort.close();
  });
}

// Open every watcher and collect what it sees. Each watcher is
// { id, subject, queries: [[name, args]] }.
export function subscribe(access, watchers, threads = 4) {
  const updates = [];
  let failure,
    closing = false;
  const workers = Array.from(
    { length: Math.min(threads, watchers.length) },
    (_, thread) => {
      const worker = new Worker(new URL(import.meta.url), {
        workerData: {
          fieldSubscribers: {
            access,
            watchers: watchers.filter((_, i) => i % threads === thread),
          },
        },
      });
      worker.on("message", (update) => {
        if (update.dropped) return;
        if (update.error) failure ??= Error(update.query + " " + update.error);
        else updates.push(update);
      });
      worker.on("error", (error) => (failure ??= error));
      // Listen from the start. A worker that has already died never exits
      // again, and waiting for it would keep the backend running.
      const exited = new Promise((resolve) =>
        worker.once("exit", (code) => {
          if (!closing) failure ??= Error("A subscriber exited with " + code);
          resolve();
        }),
      );
      return { worker, exited };
    },
  );
  return {
    updates,
    async until(ready, label, wait = 60000) {
      const deadline = Date.now() + wait;
      for (;;) {
        if (failure) throw failure;
        const result = ready(updates);
        if (result) return result;
        if (Date.now() > deadline) throw Error(label + " never arrived");
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    },
    // Stop holding one query, as a page does when it closes a panel. Resolves
    // once every worker has unsubscribed, or has died.
    async drop(query) {
      await Promise.all(
        workers.map(({ worker, exited }) => {
          const dropped = new Promise((resolve) =>
            worker.on("message", (update) => {
              if (update.dropped === query) resolve();
            }),
          );
          worker.postMessage({ drop: query });
          return Promise.race([dropped, exited]);
        }),
      );
      if (failure) throw failure;
    },
    async close() {
      closing = true;
      for (const { worker } of workers) worker.postMessage({});
      await Promise.all(workers.map(({ exited }) => exited));
    },
  };
}
