import { api } from "@paper-pairings/backend/convex/_generated/api";
import type { Id } from "@paper-pairings/backend/convex/_generated/dataModel";
import {
  useConvex,
  useQuery_experimental as useObservation,
} from "convex/react";
import { useEffect, useState } from "react";

import { usePlayerConnection } from "@/lib/player-connection";
import {
  numberNextAction,
  receiveTable,
  refuseTable,
  useTableTracker,
} from "@/lib/table-tracker";

const REPORT_INTERVAL_MS = 60_000;
const RETRY_MS = 2_000;

// Keeps a connected tracker and its Feature Table in step while the app is
// open, on any tab.
export function TableTrackerSync() {
  const { extra: connection } = useTableTracker();
  return connection ? (
    <Sync key={connection.trackerId} trackerId={connection.trackerId} />
  ) : null;
}

// Player writes refuse to run after a dropped connection. Life must not be
// lost that way, so it has a queue of its own (lib/table-tracker.ts). One
// change is on its way at a time.
function Sync({ trackerId }: { trackerId: Id<"tableTrackers"> }) {
  const convex = useConvex();
  const { live } = usePlayerConnection();
  const next = useTableTracker().extra?.queue[0];
  const [attempt, setAttempt] = useState(0);
  const result = useObservation({
    query: api.broadcasts.tracker.state,
    args: live ? { trackerId } : "skip",
  });
  const server = result.status === "success" ? result.data : undefined;
  const refused = result.status === "error";
  const last = server?.lastSequence;

  useEffect(() => {
    if (server !== undefined) receiveTable(trackerId, server);
  }, [trackerId, server]);
  useEffect(() => {
    if (refused) refuseTable(trackerId);
  }, [trackerId, refused]);

  useEffect(() => {
    if (last === undefined || !next) return;
    const { sequence } = next;
    // This answer already includes it, and removes it from the queue.
    if (sequence !== undefined && sequence <= last) return;
    if (sequence !== last + 1) {
      numberNextAction(trackerId, last + 1);
      return;
    }
    let retry: ReturnType<typeof setTimeout> | undefined;
    let current = true;
    convex
      .mutation(api.broadcasts.tracker.send, { trackerId, ...next, sequence })
      .catch(() => {
        if (current)
          retry = setTimeout(() => setAttempt((n) => n + 1), RETRY_MS);
      });
    return () => {
      current = false;
      clearTimeout(retry);
    };
  }, [convex, trackerId, last, next, attempt]);

  const connected = last !== undefined;
  useEffect(() => {
    if (!connected) return;
    const report = () =>
      void convex
        .mutation(api.broadcasts.tracker.reportConnected, { trackerId })
        .catch(() => {});
    report();
    const timer = setInterval(report, REPORT_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [convex, trackerId, connected]);
  return null;
}
