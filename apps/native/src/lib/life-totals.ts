import { newGame, recordTap, type Side } from "./life-history";
import { createLifeStore } from "./life-store";

// The player's own game. A tracker connected to a broadcast counts in another
// store (table-tracker.ts), so this one waits unchanged until it disconnects.
const store = createLifeStore({
  name: "life-totals",
  archive: "life-game",
  empty: undefined,
  read: () => ({ extra: undefined }),
});

export const useLifeTotals = store.useStore;
export const readArchive = store.readArchive;

export function changeLife(side: Side, amount: 1 | -1) {
  store.update(recordTap(store.snapshot().current, side, amount), undefined);
}

export function resetLife() {
  store.startGame(newGame(), undefined);
}
