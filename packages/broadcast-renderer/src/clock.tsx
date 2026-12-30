import { formatTimer } from "@paper-pairings/shared/timer-utils";
import { useLayoutEffect, useState } from "react";

import type { MatchData } from "./data";
import type { Palette } from "./palettes";

export type ClockData = NonNullable<MatchData["match"]>["clock"];

// Always worked out from the deadline. OBS slows timers in hidden sources, so
// counting ticks would drift.
export function clockText(clock: NonNullable<ClockData>, now: number) {
  const remainingMs =
    clock.kind === "running" ? clock.endsAt - now : clock.remainingMs;
  return { text: formatTimer(remainingMs), overtime: remainingMs < 0 };
}

export function useClock(clock: ClockData) {
  const [now, setNow] = useState(Date.now);
  // Before painting, or a clock resumed after a pause would first show the time
  // from when it stopped.
  useLayoutEffect(() => {
    const update = () => setNow(Date.now());
    update();
    if (clock?.kind !== "running") return;
    const interval = setInterval(update, 250);
    return () => clearInterval(interval);
  }, [clock]);
  return clock && clockText(clock, now);
}

export function Clock({
  clock,
  palette,
}: {
  clock: ClockData;
  palette: Palette;
}) {
  const shown = useClock(clock);
  if (!shown) return null;
  const { overtime, text } = shown;
  return (
    <span
      style={{
        color: overtime ? palette.accent : palette.text,
        fontVariantNumeric: "tabular-nums",
      }}
    >
      {text}
    </span>
  );
}
