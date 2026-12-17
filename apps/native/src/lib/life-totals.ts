import { File, Paths } from "expo-file-system";
import { useSyncExternalStore } from "react";

import {
  isGame,
  isTotals,
  newGame,
  recordTap,
  startingLife,
  type LifeGame,
  type Side,
} from "./life-history";

type Save = { current: LifeGame; archives: number[]; revision: number };
type Snapshot = Save & { saved: boolean; resetCount: number };

// Alternate slots so even an interrupted write leaves the last successful
// game and its complete archive index intact. Odd revisions use the original file.
function totalsFile(odd: boolean) {
  return new File(
    Paths.document,
    odd ? "life-totals.json" : "life-totals-backup.json",
  );
}

function archiveFile(id: number) {
  return new File(Paths.document, `life-game-${id}.json`);
}

function readSlot(odd: boolean): Save | undefined {
  try {
    const file = totalsFile(odd);
    if (file.exists) {
      const data = JSON.parse(file.textSync());
      // A tracker from before history was added can only tell us its last score.
      if (odd && isTotals(data))
        return { current: newGame(data), archives: [], revision: 1 };
      const revision = data.revision ?? 1;
      if (
        Number.isSafeInteger(revision) &&
        revision > 0 &&
        (revision % 2 === 1) === odd &&
        isGame(data.current) &&
        Array.isArray(data.archives) &&
        data.archives.every(Number.isSafeInteger)
      )
        return { current: data.current, archives: data.archives, revision };
    }
  } catch {
    // Ignore an incomplete write and try the other slot.
  }
}

function readSave(): Save {
  const primary = readSlot(true);
  const backup = readSlot(false);
  if (backup && (!primary || backup.revision > primary.revision)) return backup;
  return primary ?? { current: newGame(), archives: [], revision: 0 };
}

// A notification can open another tracker above an existing one. Both
// screens must read and update the same device game.
let game: Snapshot | undefined;
const listeners = new Set<() => void>();
const pendingArchives = new Map<number, LifeGame>();

function snapshot(): Snapshot {
  return (game ??= { ...readSave(), saved: true, resetCount: 0 });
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

export function readArchive(id: number): LifeGame | null {
  const pending = pendingArchives.get(id);
  if (pending) return pending;
  try {
    const data = JSON.parse(archiveFile(id).textSync());
    return isGame(data) ? data : null;
  } catch {
    return null;
  }
}

function write(file: File, data: Save | LifeGame) {
  if (!file.exists) file.create();
  const encoded = JSON.stringify(data);
  file.write(encoded);
  return encoded;
}

function update(current: LifeGame, archives: number[], resetCount: number) {
  let { revision } = snapshot();
  let saved = false;
  try {
    // Save completed games once, before publishing their IDs. Ordinary
    // taps never rewrite previous ledgers, even after hundreds of games.
    for (const [id, completed] of pendingArchives) {
      const file = archiveFile(id);
      const encoded = write(file, completed);
      // The archive is the only permanent copy once the save slots rotate.
      if (file.textSync() !== encoded)
        throw new Error("Incomplete life archive");
      pendingArchives.delete(id);
    }
    write(totalsFile(revision % 2 === 0), {
      current,
      archives,
      revision: revision + 1,
    });
    revision++;
    saved = true;
  } catch {
    // Keep counting in memory and retry persistence on the next change.
  }
  game = { current, archives, saved, revision, resetCount };
  for (const notify of listeners) notify();
}

export function changeLife(side: Side, amount: 1 | -1) {
  const { current, archives, resetCount } = snapshot();
  update(recordTap(current, side, amount), archives, resetCount);
}

export function resetLife() {
  const { current, archives, resetCount } = snapshot();
  if (
    current.opening.top === startingLife &&
    current.opening.bottom === startingLife &&
    !current.changes.some((change) => change.delta !== 0)
  ) {
    update(newGame(), archives, resetCount + 1);
    return;
  }
  const id = Math.max(Date.now(), (archives.at(-1) ?? 0) + 1);
  pendingArchives.set(id, current);
  update(newGame(), [...archives, id], resetCount + 1);
}
