import type { Infer } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import type {
  manualClockActionValidator,
  manualEventValidator,
} from "../validators";
import { cleanOverlayText, requireSameEvent } from "./broadcasts";
import { userError } from "./errors";
import {
  adjustedClock,
  pausedClock,
  resumedClock,
  runningClock,
} from "./timer";

// The event a producer types in when it is not run here (CONTEXT.md "Manual
// Event"). It stands in for the tournament's name, round, match length and
// clock on every overlay. model/featureTables.ts seats its matches.

type ManualEvent = Infer<typeof manualEventValidator>;

const NOTHING_TYPED: ManualEvent = {
  name: "",
  round: "",
  bestOf: 3,
  timer: null,
};

export function manualEvent({ manualEvent }: Doc<"broadcasts">): ManualEvent {
  return manualEvent ?? NOTHING_TYPED;
}

// The event's name on every overlay and in every list of broadcasts.
export function shownEventName(
  broadcast: Doc<"broadcasts">,
  tournament: Doc<"tournaments"> | null,
) {
  return tournament ? tournament.name : manualEvent(broadcast).name || null;
}

async function save(
  ctx: MutationCtx,
  broadcast: Doc<"broadcasts">,
  changes: Partial<ManualEvent>,
) {
  requireSameEvent(broadcast, null);
  await ctx.db.patch("broadcasts", broadcast._id, {
    manualEvent: { ...manualEvent(broadcast), ...changes },
    updatedAt: Date.now(),
  });
}

export async function setManualEvent(
  ctx: MutationCtx,
  broadcast: Doc<"broadcasts">,
  { bestOf, name, round }: Omit<ManualEvent, "timer">,
) {
  await save(ctx, broadcast, {
    name: cleanOverlayText(name),
    round: cleanOverlayText(round),
    bestOf,
  });
}

export async function changeManualClock(
  ctx: MutationCtx,
  broadcast: Doc<"broadcasts">,
  action: Infer<typeof manualClockActionValidator>,
) {
  const { timer } = manualEvent(broadcast);
  await save(ctx, broadcast, { timer: nextTimer(timer, action, Date.now()) });
}

function nextTimer(
  timer: ManualEvent["timer"],
  action: Infer<typeof manualClockActionValidator>,
  now: number,
): ManualEvent["timer"] {
  switch (action.kind) {
    case "start":
      // A second press, or another producer's, would lose the time already run.
      if (timer) throw userError("The clock was already started");
      return runningClock(action.durationMs, now);
    case "pause":
      return pausedClock(timer, now);
    case "resume":
      return resumedClock(timer, now);
    case "adjust":
      return adjustedClock(timer, action.deltaMs);
    case "clear":
      return null;
  }
}
