import { useCallback, useSyncExternalStore } from "react";

import type { Clock } from "./clock";

// A minute is coarse enough that every client asking for the same screen in
// the same minute shares one Convex query-cache entry, and fine enough for
// the states it drives (an event leaving the upcoming list, a sale window
// opening, a refund deadline passing).
export const CLIENT_CLOCK_RESOLUTION_MS = 60_000;

export type ClientClockOptions = {
  resolutionMs?: number;
  // Which side of the resolution bucket to report. `down` (the default) is
  // the cache-friendly choice for public listings. `up` reports a time at or
  // after the real one, so a server verdict computed from it is never more
  // generous than the one a mutation run right now would reach — the
  // choice for anything that reads as a promise, like a refund outcome.
  round?: "down" | "up";
  // False stops the ticks, so a surface whose only time-dependent query is
  // skipped (a free event's join screen, a signed-out viewer's) does not
  // re-render once a minute for nothing. Default true.
  enabled?: boolean;
};

export function roundedClock(
  at: number,
  resolutionMs: number,
  round: "down" | "up",
) {
  return (
    (round === "up" ? Math.ceil : Math.floor)(at / resolutionMs) * resolutionMs
  );
}

// The client's clock, rounded to `resolutionMs`, for time-dependent queries.
// Convex does not rerun a query merely because time advances, so a handler
// that read Date.now() would hand back a stale verdict until some unrelated
// write re-executed it; passing `now` as an argument makes the client
// responsible for refreshing it instead.
//
// The value changes the moment the real clock crosses a bucket boundary, and
// catches up as soon as a hidden app is visible again (see clock.ts). It
// changes, and re-renders, at most once per bucket. Each app passes its own
// clock in a thin wrapper.
export function useClientClock(
  clock: Clock,
  {
    resolutionMs = CLIENT_CLOCK_RESOLUTION_MS,
    round = "down",
    enabled = true,
  }: ClientClockOptions = {},
) {
  const subscribe = useCallback(
    (notify: () => void) =>
      enabled
        ? clock.subscribe(
            // Rounded up, the time still reads as the boundary on the boundary
            // itself and changes just after it.
            (at) =>
              round === "up"
                ? roundedClock(at, resolutionMs, "up")
                : roundedClock(at, resolutionMs, "down") + resolutionMs,
            notify,
          )
        : () => {},
    [clock, enabled, resolutionMs, round],
  );
  const read = () => roundedClock(Date.now(), resolutionMs, round);
  return useSyncExternalStore(subscribe, read, read);
}

// Whether an instant has passed. Re-renders once, when it does.
export function useHasPassed(clock: Clock, instant: number) {
  const read = () => Date.now() > instant;
  const passed = read();
  const subscribe = useCallback(
    (notify: () => void) =>
      clock.subscribe((at) => (at > instant ? Infinity : instant), notify),
    // A device clock can step back after the instant has passed. A render that
    // notices waits for it again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [clock, instant, passed],
  );
  return useSyncExternalStore(subscribe, read, read);
}
