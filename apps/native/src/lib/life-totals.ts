import { File, Paths } from "expo-file-system";
import { useSyncExternalStore } from "react";
import { AppState } from "react-native";

import {
  inProgress,
  isGame,
  isTotals,
  newGame,
  recordTap,
  type LifeGame,
  type Side,
} from "./life-history";

type Save = { current: LifeGame; archives: number[]; revision: number };
// `saved` is false only after a write failed, not while one is waiting.
type Snapshot = Omit<Save, "revision"> & {
  saved: boolean;
  resetCount: number;
};

// Encoding and writing the game on every tap would hold up the next one. Save
// once the taps pause, or after this long when they don't.
const SAVE_PAUSE_MS = 300;
const SAVE_LIMIT_MS = 2000;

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
// The last revision on disk.
let revision = 0;
const listeners = new Set<() => void>();
const pendingArchives = new Map<number, LifeGame>();
let saveTimer: ReturnType<typeof setTimeout> | undefined;
// When the oldest tap still waiting to be saved happened.
let unsavedSince: number | undefined;

function snapshot(): Snapshot {
  if (!game) {
    const { current, archives, revision: last } = readSave();
    revision = last;
    game = { current, archives, saved: true, resetCount: 0 };
  }
  return game;
}

// The system can end a backgrounded app without another word. iOS can also
// end an inactive one from the app switcher, so save on leaving either way.
let appState: ReturnType<typeof AppState.addEventListener> | undefined;

function subscribe(listener: () => void) {
  listeners.add(listener);
  appState ??= AppState.addEventListener("change", (state) => {
    if (state !== "active") saveNow();
  });
  return () => {
    listeners.delete(listener);
    if (listeners.size) return;
    saveNow();
    appState?.remove();
    appState = undefined;
    if (game?.saved) game = undefined;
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
  file.writeSync(encoded);
  return encoded;
}

function publish(next: Snapshot) {
  game = next;
  for (const notify of listeners) notify();
}

function update(change: Partial<Snapshot>) {
  const now = Date.now();
  unsavedSince ??= now;
  publish({ ...snapshot(), ...change });
  clearTimeout(saveTimer);
  const wait = Math.min(SAVE_PAUSE_MS, unsavedSince + SAVE_LIMIT_MS - now);
  saveTimer = setTimeout(saveNow, Math.max(0, wait));
}

// The write itself is synchronous, so a save can never overlap the next one
// or be cut short by the app suspending.
function saveNow() {
  clearTimeout(saveTimer);
  if (unsavedSince === undefined) return;
  const last = snapshot();
  const { current, archives } = last;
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
    unsavedSince = undefined;
    saved = true;
  } catch {
    // Keep counting in memory. The next tap, or leaving the app, tries again.
  }
  if (saved !== last.saved) publish({ ...last, saved });
}

export function changeLife(side: Side, amount: 1 | -1) {
  update({ current: recordTap(snapshot().current, side, amount) });
}

export function resetLife() {
  const { current, archives, resetCount } = snapshot();
  const next = { current: newGame(), resetCount: resetCount + 1 };
  if (inProgress(current)) {
    const id = Math.max(Date.now(), (archives.at(-1) ?? 0) + 1);
    pendingArchives.set(id, current);
    update({ ...next, archives: [...archives, id] });
  } else update(next);
  // A finished game is never left waiting.
  saveNow();
}
