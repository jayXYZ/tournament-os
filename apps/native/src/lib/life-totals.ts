import { File, Paths } from "expo-file-system";
import { useSyncExternalStore } from "react";

export const startingLife = 20;
const initial = { top: startingLife, bottom: startingLife };
export type LifeTotals = typeof initial;

function totalsFile() {
  return new File(Paths.document, "life-totals.json");
}

function readLifeTotals(): LifeTotals {
  try {
    const file = totalsFile();
    if (file.exists) {
      const { top, bottom } = JSON.parse(file.textSync());
      if (Number.isSafeInteger(top) && Number.isSafeInteger(bottom)) {
        return { top, bottom };
      }
    }
  } catch {
    // A missing or corrupt save shouldn't block a new game.
  }
  return initial;
}

// A notification can open another tracker above a game already on the
// navigation stack. Both screens must read and update the same device game.
type Game = { totals: LifeTotals; saved: boolean; resetCount: number };
let game: Game | undefined;
const listeners = new Set<() => void>();

function snapshot(): Game {
  return (game ??= { totals: readLifeTotals(), saved: true, resetCount: 0 });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size && game?.saved) game = undefined;
  };
}

export function useLifeTotals() {
  return useSyncExternalStore(subscribe, snapshot);
}

function update(totals: LifeTotals, resetCount: number) {
  let saved = false;
  try {
    const file = totalsFile();
    if (!file.exists) file.create();
    file.write(JSON.stringify(totals));
    saved = true;
  } catch {
    // Keep counting in memory and retry persistence on the next change.
  }
  game = { totals, saved, resetCount };
  for (const notify of listeners) notify();
}

export function changeLife(side: keyof LifeTotals, amount: number) {
  const { totals, resetCount } = snapshot();
  update({ ...totals, [side]: totals[side] + amount }, resetCount);
}

export function resetLife() {
  update(initial, snapshot().resetCount + 1);
}
