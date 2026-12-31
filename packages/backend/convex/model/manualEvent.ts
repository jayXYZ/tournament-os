import { endGame, isDecided } from "@paper-pairings/shared/live-game";
import { DEFAULT_BEST_OF } from "@paper-pairings/shared/match-structure";
import type { Infer } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import type {
  manualClockActionValidator,
  manualEventValidator,
  tablePlayerIdValidator,
} from "../validators";
import {
  broadcastTables,
  cleanOverlayText,
  liveGameFor,
  requireSameEvent,
} from "./broadcasts";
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
type TablePlayerId = Infer<typeof tablePlayerIdValidator>;

const NOTHING_TYPED: ManualEvent = {
  name: "",
  round: "",
  bestOf: DEFAULT_BEST_OF,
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

// Takes only what a producer changed, so two of them keep each other's edits.
export async function setManualEvent(
  ctx: MutationCtx,
  broadcast: Doc<"broadcasts">,
  { bestOf, name, round }: Partial<Omit<ManualEvent, "timer">>,
) {
  const before = manualEvent(broadcast).bestOf;
  await save(ctx, broadcast, {
    ...(name !== undefined && { name: cleanOverlayText(name) }),
    ...(round !== undefined && { round: cleanOverlayText(round) }),
    ...(bestOf !== undefined && { bestOf }),
  });
  if (bestOf === undefined || bestOf === before) return;
  for (const table of await broadcastTables(ctx, broadcast._id)) {
    const game = await liveGameFor(ctx, table._id);
    if (!game) continue;
    const wasDecided = isDecided(before, game.players);
    const decided = isDecided(bestOf, game.players);
    // It would end a match nobody has won yet, or show two winners.
    const bothWon = game.players.every((line) => isDecided(bestOf, [line]));
    if (bothWon || (decided && !wasDecided))
      throw userError(
        `The game wins on ${table.label} do not fit that length. Clear its match or change its wins first.`,
      );
    // A finished match that is no longer long enough goes on with its next
    // game. Left on the last one, a repeated press would count that game twice.
    if (wasDecided && !decided)
      await ctx.db.patch("liveGames", game._id, {
        ...endGame(game, bestOf, null as TablePlayerId | null),
        updatedAt: Date.now(),
      });
  }
}

export async function changeManualClock(
  ctx: MutationCtx,
  broadcast: Doc<"broadcasts">,
  action: Infer<typeof manualClockActionValidator>,
) {
  requireSameEvent(broadcast, null);
  const { timer } = manualEvent(broadcast);
  await save(ctx, broadcast, { timer: nextTimer(timer, action, Date.now()) });
}

function nextTimer(
  timer: ManualEvent["timer"],
  action: Infer<typeof manualClockActionValidator>,
  now: number,
): ManualEvent["timer"] {
  if (action.kind === "start") {
    // A second press, or another producer's, would lose the time already run.
    if (timer) throw userError("The clock was already started");
    return runningClock(action.durationMs, now);
  }
  // Already removed, by this producer or another.
  if (!timer && action.kind === "clear") return null;
  if (timer?.startedAt !== action.startedAt)
    throw userError("The clock changed. Check it and try again.");
  switch (action.kind) {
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
