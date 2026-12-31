import { timedPage } from "@paper-pairings/shared/broadcast-pages";
import { formatTimer } from "@paper-pairings/shared/timer-utils";
import { ConvexClient } from "convex/browser";

import { followData } from "./follow";
import { parseRoute } from "./route";
import type { MatchData, OutputData } from "@paper-pairings/broadcast-renderer";

// The script an organization's own web page loads, built as /overlay.js. Pages
// we never see depend on these exports and on the fields in
// docs/broadcast-own-page.md: add to them, but do not remove any.

type Fields<TData> = TData extends unknown ? Omit<TData, "palette"> : never;
export type OwnPageData = Fields<OutputData>;

let client: ConvexClient | undefined;

// Calls onChange with everything the output shows, now and after each change.
// Null means the link was replaced. Returns what stops it.
export function followOutput(
  link: string,
  onChange: (data: OwnPageData | null) => void,
) {
  const route = URL.canParse(link) && parseRoute(new URL(link).pathname);
  if (!route)
    throw new Error("followOutput needs an output link from Broadcasts.");
  client ??= new ConvexClient(import.meta.env.VITE_CONVEX_URL, {
    unsavedChangesWarning: false,
  });
  let stopped = false;
  const stop = followData(client, route, {
    data: (data) => {
      // Which built-in look the link has says nothing about someone's own page.
      const { palette: _, ...fields } = data ?? { palette: null };
      const shown = data && (fields as OwnPageData);
      // On its own, so a mistake in the page cannot stop the connection.
      queueMicrotask(() => {
        if (!stopped) onChange(shown);
      });
    },
    error: console.error,
  });
  return () => {
    if (!stopped) stop();
    stopped = true;
  };
}

type Clock = NonNullable<MatchData["match"]>["clock"];

// What a clock reads now, such as "12:34", or "+0:15" in overtime.
export const clockText = (clock: Clock) =>
  clock
    ? formatTimer(
        clock.kind === "running"
          ? clock.endsAt - Date.now()
          : clock.remainingMs,
      )
    : "";

// Which of several pages is up now, counted from 0.
export const pageIndex = (
  timer: Parameters<typeof timedPage>[0] | null,
  pageCount: number,
) => (timer && pageCount > 0 ? timedPage(timer, pageCount, Date.now()) : 0);
