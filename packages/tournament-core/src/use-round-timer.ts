import { useCallback, useSyncExternalStore } from "react";

import {
  extendRoundTimer,
  formatTimer,
  timerRemainingMs,
  timerSnapshot,
  type MatchTimeExtension,
  type TimerSnapshot,
} from "@paper-pairings/shared/timer-utils";

import type { Clock } from "./clock";
import type { RoundTimer } from "./types";

// Ticks a Convex-synced round timer locally. Pass the roundTimer object from
// whatever query the surface already subscribes to (getPublicTournament,
// getPairingsBoard, getMyCurrentMatch, ...); the server only writes anchors on
// organizer actions, so the countdown itself never touches the network.
//
// Pass the viewer's match time extension (the Player View's
// match.timeExtension) to count down to that match's own deadline instead of
// the round's; extensionMs echoes the granted amount for the "+5 min" marker,
// null when no extension applies. Pass `enabled: false` while the countdown is
// mounted but out of sight.
//
// Remaining time compares the server-written endsAt against the client's
// Date.now(); typical clock skew is well under a couple of seconds, which is
// fine for a paper-event round timer.
export function useRoundTimer(
  clock: Clock,
  timer: RoundTimer | null | undefined,
  {
    extension,
    enabled = true,
  }: { extension?: MatchTimeExtension | null; enabled?: boolean } = {},
): TimerSnapshot & { formatted: string; extensionMs: number | null } {
  const adjusted = extendRoundTimer(timer, extension);
  const endsAt =
    enabled && adjusted?.kind === "running" ? adjusted.endsAt : undefined;
  const subscribe = useCallback(
    (notify: () => void) =>
      endsAt === undefined
        ? () => {}
        : clock.subscribe((at) => nextSecond(endsAt, at), notify),
    [clock, endsAt],
  );
  // Re-render only when the shown second changes.
  const read = () =>
    adjusted?.kind === "running"
      ? shownRemainingMs(timerRemainingMs(adjusted, Date.now()))
      : 0;
  const shown = useSyncExternalStore(subscribe, read, read);
  const snapshot =
    adjusted?.kind === "running"
      ? timerSnapshot(adjusted, adjusted.endsAt - shown)
      : timerSnapshot(adjusted, 0);
  return {
    ...snapshot,
    formatted: formatTimer(snapshot.remainingMs),
    extensionMs: extension?.extensionMs ?? null,
  };
}

// The display changes each time a whole number of seconds remain, which is
// rarely on a whole second of the wall clock. Zero itself is the exception:
// overtime starts just after it.
function nextSecond(endsAt: number, at: number) {
  if (at === endsAt) return endsAt;
  return endsAt - (Math.ceil((endsAt - at) / 1000) - 1) * 1000;
}

// One value for every instant formatTimer shows alike, on the same side of
// zero. Overtime starts a millisecond in, so that it still reads as negative.
function shownRemainingMs(ms: number) {
  return ms < 0
    ? -Math.floor(-ms / 1000) * 1000 - 1
    : Math.ceil(ms / 1000) * 1000;
}
