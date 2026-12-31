import { api } from "@paper-pairings/backend/convex/_generated/api";
import { BUILT_IN, LONGEST_WAIT_MS } from "@paper-pairings/broadcast-renderer";
import { reportError } from "./report-error";
import type { ConvexClient } from "convex/browser";
import type { Look, OutputData } from "@paper-pairings/broadcast-renderer";

import type { OutputRoute } from "./route";

// What an output shows, and how it looks.
export type Opened = { data: OutputData; look: Look };

// Long enough for a venue's internet to come back, short enough that a source
// opened later never starts on an earlier match.
export const SAVED_DATA_LIMIT_MS = 10 * 60_000;
const RENEW_INTERVAL_MS = 15_000;
const REPORT_INTERVAL_MS = 60_000;

const storageKey = ({ code, kind }: OutputRoute) => `output:1:${kind}:${code}`;

// OBS can run with storage disabled. The overlay then works without a saved
// copy.
export function readSaved(route: OutputRoute): Opened | null {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey(route)) ?? "null");
    const age = Date.now() - saved?.at;
    return age >= 0 && age < SAVED_DATA_LIMIT_MS
      ? { data: saved.data, look: saved.look ?? BUILT_IN }
      : null;
  } catch {
    return null;
  }
}

function writeSaved(route: OutputRoute, opened: Opened | null, at: number) {
  try {
    if (opened)
      localStorage.setItem(
        storageKey(route),
        JSON.stringify({ at, ...opened }),
      );
    else localStorage.removeItem(storageKey(route));
  } catch {
    // Nothing to do: see readSaved.
  }
}

// Calls onUpdate with the saved copy, if it is recent enough, and then with
// every live update. A dropped connection calls nothing, so the last picture
// stays up. The page calls keepLook with each look it draws.
export function openOutput(
  client: ConvexClient,
  route: OutputRoute,
  onUpdate: (opened: Opened | null) => void,
) {
  const saved = readSaved(route);
  if (saved) onUpdate(saved);

  let live: OutputData | null | undefined;
  // When the data was last known to be current. A design that finishes loading
  // without internet must not make an old match look recent.
  let liveAt = 0;
  let look = saved?.look;
  // A new design is drawn once its files are here. Until then, a refresh
  // without internet goes back to the one that is up.
  let drawn = look ?? BUILT_IN;
  // Before its first look arrives, a source has nothing right to draw.
  const opened = () => (live && look ? { data: live, look } : null);
  // What to draw is saved at once, for a refresh while waiting for the look.
  const save = () =>
    writeSaved(route, live ? { data: live, look: drawn } : null, liveAt);
  const changed = () => {
    save();
    const next = opened();
    if (next || !live) onUpdate(next);
  };
  const withoutLook = () => {
    if (look) return;
    look = BUILT_IN;
    if (live) changed();
  };
  // The connection can drop between the first data and the first look.
  let lookLimit: ReturnType<typeof setTimeout> | undefined;
  const update = (data: OutputData | null) => {
    live = data;
    liveAt = Date.now();
    if (live && !look) lookLimit ??= setTimeout(withoutLook, LONGEST_WAIT_MS);
    changed();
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
  // On its own, so a life total does not send a whole design again.
  const stopLook = client.onUpdate(
    api.broadcasts.outputs.look,
    { code, kind },
    (next) => {
      if (!next) return;
      look = next;
      if (live) changed();
    },
    (error) => {
      reportError(error);
      withoutLook();
    },
  );

  const connected = () => client.connectionState().isWebSocketConnected;
  // An unchanged overlay hears nothing new, so its saved copy would age out
  // during a long match without this.
  const renew = setInterval(() => {
    if (!live || !connected()) return;
    liveAt = Date.now();
    save();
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

  return {
    keepLook: (shown: Look) => {
      drawn = shown;
      if (live) save();
    },
    close: () => {
      stop();
      stopLook();
      clearInterval(renew);
      clearTimeout(lookLimit);
      clearTimeout(first);
      clearInterval(reports);
    },
  };
}
