import { timedPage } from "@paper-pairings/shared/broadcast-pages";
import { useLayoutEffect, useState } from "react";
import type { StandingsData } from "./output";

type PageTimer = NonNullable<StandingsData["standings"]>["timer"];

// Which of the pages received to draw. Always worked out from the time, since
// OBS slows timers in hidden sources.
export function usePage(timer: PageTimer, pageCount: number) {
  const pageNow = () => (timer ? timedPage(timer, pageCount, Date.now()) : 0);
  const [page, setPage] = useState(pageNow);
  const seconds = timer?.seconds;
  const startedAt = timer?.startedAt;
  useLayoutEffect(() => {
    const update = () => setPage(pageNow());
    update();
    if (!timer) return;
    const interval = setInterval(update, 250);
    return () => clearInterval(interval);
    // The timer is a new object with every update from the server.
  }, [seconds, startedAt, pageCount]);
  // The page count can shrink before the effect above has run.
  return Math.min(page, pageCount - 1);
}
