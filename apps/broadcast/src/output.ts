import { api } from "@paper-pairings/backend/convex/_generated/api";
import { reportError } from "./report-error";
import type { ConvexClient } from "convex/browser";
import type { FunctionReturnType } from "convex/server";

import type { OutputRoute } from "./route";

export type MatchData = NonNullable<
  FunctionReturnType<typeof api.broadcasts.outputs.match>
>;
export type TimerData = NonNullable<
  FunctionReturnType<typeof api.broadcasts.outputs.timer>
>;
export type OutputData = MatchData | TimerData;

// Long enough for a venue's internet to come back, short enough that a source
// opened later never starts on an earlier match.
export const SAVED_DATA_LIMIT_MS = 10 * 60_000;
const RENEW_INTERVAL_MS = 15_000;
const REPORT_INTERVAL_MS = 60_000;

const storageKey = ({ code, kind }: OutputRoute) => `output:1:${kind}:${code}`;

// OBS can run with storage disabled. The overlay then works without a saved
// copy.
export function readSaved(route: OutputRoute): OutputData | null {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey(route)) ?? "null");
    const age = Date.now() - saved?.at;
    return age >= 0 && age < SAVED_DATA_LIMIT_MS ? saved.data : null;
  } catch {
    return null;
  }
}

export function writeSaved(route: OutputRoute, data: OutputData | null) {
  try {
    if (data)
      localStorage.setItem(
        storageKey(route),
        JSON.stringify({ at: Date.now(), data }),
      );
    else localStorage.removeItem(storageKey(route));
  } catch {
    // Nothing to do: see readSaved.
  }
}

// Calls onData with the saved copy, if it is recent enough, and then with
// every live update. A dropped connection calls nothing, so the last picture
// stays up.
export function openOutput(
  client: ConvexClient,
  route: OutputRoute,
  onData: (data: OutputData | null) => void,
) {
  const saved = readSaved(route);
  if (saved) onData(saved);

  let live: OutputData | null | undefined;
  const update = (data: OutputData | null) => {
    live = data;
    writeSaved(route, data);
    onData(data);
  };
  const { code, kind } = route;
  const query =
    kind === "match"
      ? api.broadcasts.outputs.match
      : api.broadcasts.outputs.timer;
  // The picture stays, but a source that no longer follows the desk must stop
  // renewing its saved copy and reporting that it is connected.
  const fail = (error: Error) => {
    live = undefined;
    reportError(error);
  };
  const stop = client.onUpdate(query, { code }, update, fail);

  const connected = () => client.connectionState().isWebSocketConnected;
  // An unchanged overlay hears nothing new, so its saved copy would age out
  // during a long match without this.
  const renew = setInterval(() => {
    if (live && connected()) writeSaved(route, live);
  }, RENEW_INTERVAL_MS);

  // Only OBS counts as connected, not a producer looking in a browser tab.
  const report = () => {
    if (live && "obsstudio" in window && connected())
      client
        .mutation(api.broadcasts.outputs.reportConnected, { code, kind })
        .catch(reportError);
  };
  const first = setTimeout(report, 5000);
  const reports = setInterval(report, REPORT_INTERVAL_MS);

  return () => {
    stop();
    clearInterval(renew);
    clearTimeout(first);
    clearInterval(reports);
  };
}
