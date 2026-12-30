import { formatTimer } from "@paper-pairings/shared/timer-utils";
import { useLayoutEffect, useState } from "react";

import type { MatchData } from "./output";
import type { Palette } from "./palettes";

type ClockData = NonNullable<MatchData["match"]>["clock"];

// Always worked out from the deadline. OBS slows timers in hidden sources, so
// counting ticks would drift.
export function clockText(clock: NonNullable<ClockData>, now: number) {
  const remainingMs =
    clock.kind === "running" ? clock.endsAt - now : clock.remainingMs;
  return { text: formatTimer(remainingMs), overtime: remainingMs < 0 };
}

export function Clock({
  clock,
  palette,
}: {
  clock: ClockData;
  palette: Palette;
}) {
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
  if (!clock) return null;
  const { overtime, text } = clockText(clock, now);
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
