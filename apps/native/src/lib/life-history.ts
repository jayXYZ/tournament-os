import { STARTING_LIFE } from "@paper-pairings/shared/live-game";

export const startingLife = STARTING_LIFE;
export const groupWindow = 2000;

export type LifeTotals = { top: number; bottom: number };
export type Side = keyof LifeTotals;

export type LifeChange = {
  side: Side;
  delta: number;
  taps: number[];
  // Older saves only grouped same-direction taps and omit this field.
  directions?: (1 | -1)[];
  // Older games can include a single tap reversing a whole group.
  undo?: true;
  // The broadcast desk changed the total, not a player.
  correction?: true;
};

export type LifeGame = {
  startedAt: number;
  opening: LifeTotals;
  changes: LifeChange[];
  // Only in games for a broadcast.
  players?: { top: string; bottom: string };
};

export function newGame(
  opening = { top: startingLife, bottom: startingLife },
): LifeGame {
  return { opening, startedAt: Date.now(), changes: [] };
}

export function remainingWindow(change: LifeChange, now = Date.now()) {
  const elapsed = now - change.taps.at(-1)!;
  if (change.undo || change.correction || elapsed < 0) return 0;
  return Math.max(0, groupWindow - elapsed);
}

export function recordTap(
  game: LifeGame,
  side: Side,
  amount: 1 | -1,
): LifeGame {
  const now = Date.now();
  const changes = game.changes.slice();
  // Batches keep their first tap's place even when both players tap at once.
  const index = changes.findLastIndex((change) => change.side === side);
  const last = changes[index];
  if (last && remainingWindow(last, now) > 0) {
    const directions =
      last.directions ?? last.taps.map(() => (last.delta > 0 ? 1 : -1));
    changes[index] = {
      side,
      delta: last.delta + amount,
      taps: [...last.taps, now],
      directions: [...directions, amount],
    };
  } else {
    changes.push({ side, delta: amount, taps: [now], directions: [amount] });
  }
  return { ...game, changes };
}

export function recordCorrection(
  game: LifeGame,
  side: Side,
  delta: number,
): LifeGame {
  const change = { side, delta, taps: [Date.now()], correction: true as const };
  return { ...game, changes: [...game.changes, change] };
}

const otherSide = { top: "bottom", bottom: "top" } as const;

// The same game with the players at opposite ends of the device.
export function switchEnds(game: LifeGame): LifeGame {
  const swap = <T>({ top, bottom }: { top: T; bottom: T }) => ({
    top: bottom,
    bottom: top,
  });
  return {
    ...game,
    opening: swap(game.opening),
    changes: game.changes.map((change) => ({
      ...change,
      side: otherSide[change.side],
    })),
    ...(game.players && { players: swap(game.players) }),
  };
}

// An untouched game is not worth keeping.
export function wasPlayed({ changes, opening }: LifeGame) {
  return (
    opening.top !== startingLife ||
    opening.bottom !== startingLife ||
    changes.some((change) => change.delta !== 0)
  );
}

// Replaying the saved changes gives every row both players' totals, including
// the starting row. There is no separate balance to fall out of sync.
export function ledger(game: LifeGame) {
  let totals = game.opening;
  const rows: { totals: LifeTotals; change?: LifeChange }[] = [{ totals }];
  for (const change of game.changes) {
    // Keep canceled taps for batching, but omit them from the visible ledger.
    if (change.delta === 0) continue;
    totals = { ...totals, [change.side]: totals[change.side] + change.delta };
    rows.push({ totals, change });
  }
  return rows;
}

export type LifeRow = ReturnType<typeof ledger>[number];

export function isTotals(value: unknown): value is LifeTotals {
  return (
    typeof value === "object" &&
    value !== null &&
    "top" in value &&
    Number.isSafeInteger(value.top) &&
    "bottom" in value &&
    Number.isSafeInteger(value.bottom)
  );
}

function isNames(value: unknown) {
  return (
    typeof value === "object" &&
    value !== null &&
    "top" in value &&
    typeof value.top === "string" &&
    "bottom" in value &&
    typeof value.bottom === "string"
  );
}

export function isGame(value: unknown): value is LifeGame {
  if (
    !value ||
    typeof value !== "object" ||
    !("opening" in value) ||
    !isTotals(value.opening) ||
    !("startedAt" in value) ||
    !Number.isSafeInteger(value.startedAt) ||
    !("changes" in value) ||
    !Array.isArray(value.changes) ||
    ("players" in value && !isNames(value.players))
  )
    return false;
  return value.changes.every((change: LifeChange, index, changes) => {
    if (
      !change ||
      (change.side !== "top" && change.side !== "bottom") ||
      !Number.isSafeInteger(change.delta) ||
      !Array.isArray(change.taps) ||
      !change.taps.length ||
      !change.taps.every(Number.isSafeInteger)
    )
      return false;
    if (change.correction !== undefined)
      return (
        change.correction === true &&
        change.undo === undefined &&
        change.directions === undefined &&
        change.taps.length === 1
      );
    if (change.directions !== undefined) {
      const { directions } = change;
      return (
        change.undo === undefined &&
        Array.isArray(directions) &&
        directions.length === change.taps.length &&
        directions.every((amount) => amount === 1 || amount === -1) &&
        directions.reduce<number>((sum, amount) => sum + amount, 0) ===
          change.delta
      );
    }
    if (change.undo === undefined)
      return Math.abs(change.delta) === change.taps.length;
    const previous = changes[index - 1];
    return (
      change.undo === true &&
      change.taps.length === 1 &&
      previous &&
      !previous.undo &&
      previous.side === change.side &&
      previous.delta === -change.delta
    );
  });
}
