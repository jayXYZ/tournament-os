import { api } from "@paper-pairings/backend/convex/_generated/api";
import { reportError } from "./report-error";
import type { ConvexClient } from "convex/browser";
import type { FunctionReturnType } from "convex/server";

import type { OutputKind, OutputRoute } from "./route";

type Outputs = typeof api.broadcasts.outputs;
export type DataOf<TKind extends OutputKind> = NonNullable<
  FunctionReturnType<Outputs[TKind]>
>;
export type MatchData = DataOf<"match">;
export type TimerData = DataOf<"timer">;
export type CommentaryData = DataOf<"commentary">;
export type StandingsData = DataOf<"standings">;
export type BracketData = DataOf<"bracket">;
export type DeckData = DataOf<"deck">;
export type CardData = DataOf<"card">;
export type OutputData = DataOf<OutputKind>;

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
  // The picture stays, but a source that no longer follows the desk must stop
  // renewing its saved copy and reporting that it is connected.
  const fail = (error: Error) => {
    live = undefined;
    reportError(error);
  };
  const stop = client.onUpdate(
    api.broadcasts.outputs[kind],
    { code },
    update,
    fail,
  );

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
