import { api } from "@paper-pairings/backend/convex/_generated/api";
import type { OutputData } from "@paper-pairings/broadcast-renderer";
import type { ConvexClient } from "convex/browser";

import type { OutputRoute } from "./route";

const REPORT_INTERVAL_MS = 60_000;

// Follows what an output shows and, inside OBS, tells the desk that it does. A
// dropped connection calls nothing. Null means the link shows nothing any more.
export function followData(
  client: ConvexClient,
  { code, kind }: OutputRoute,
  on: {
    data: (data: OutputData | null) => void;
    // The query failed, so no more data comes.
    end?: () => void;
    error: (error: unknown) => void;
  },
) {
  let live = false;
  const stop = client.onUpdate(
    api.broadcasts.outputs[kind],
    { code },
    (data: OutputData | null) => {
      live = data !== null;
      on.data(data);
    },
    // The picture stays, but a page that no longer follows the desk must stop
    // reporting that it is connected.
    (error) => {
      live = false;
      on.end?.();
      on.error(error);
    },
  );
  // Only OBS counts as connected, not a producer looking in a browser tab.
  const report = () => {
    if (
      live &&
      "obsstudio" in window &&
      client.connectionState().isWebSocketConnected
    )
      client
        .mutation(api.broadcasts.outputs.reportConnected, { code, kind })
        .catch(on.error);
  };
  const first = setTimeout(report, 5000);
  const reports = setInterval(report, REPORT_INTERVAL_MS);
  return () => {
    stop();
    clearTimeout(first);
    clearInterval(reports);
  };
}
