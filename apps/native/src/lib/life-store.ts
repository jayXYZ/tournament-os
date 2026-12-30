import { File, Paths } from "expo-file-system";
import { useSyncExternalStore } from "react";

import {
  isGame,
  isTotals,
  newGame,
  wasPlayed,
  type LifeGame,
} from "./life-history";

type Save<Extra> = {
  current: LifeGame;
  archives: number[];
  revision: number;
  extra: Extra;
};
type Snapshot<Extra> = Save<Extra> & { saved: boolean; resetCount: number };

function write(file: File, data: unknown) {
  if (!file.exists) file.create();
  const encoded = JSON.stringify(data);
  // Not `write`, which returns before the data is on disk.
  file.writeSync(encoded);
  return encoded;
}

// One device game with its archived games. `Extra` is saved in the same file,
// so it can never disagree with the game after an interrupted write.
export function createLifeStore<Extra>({
  name,
  archive,
  empty,
  read,
}: {
  name: string;
  archive: string;
  empty: Extra;
  // Null when the saved value cannot be used.
  read: (extra: unknown) => { extra: Extra } | null;
}) {
  // Alternate slots so even an interrupted write leaves the last successful
  // game and its complete archive index intact. Odd revisions use the
  // original file.
  function slotFile(odd: boolean) {
    return new File(
      Paths.document,
      odd ? `${name}.json` : `${name}-backup.json`,
    );
  }

  function archiveFile(id: number) {
    return new File(Paths.document, `${archive}-${id}.json`);
  }

  function readSlot(odd: boolean): Save<Extra> | undefined {
    try {
      const file = slotFile(odd);
      if (file.exists) {
        const data = JSON.parse(file.textSync());
        // A tracker from before history was added can only tell us its last
        // score.
        if (odd && isTotals(data))
          return {
            extra: empty,
            current: newGame(data),
            archives: [],
            revision: 1,
          };
        const revision = data.revision ?? 1;
        const valid = read(data.extra);
        if (
          valid &&
          Number.isSafeInteger(revision) &&
          revision > 0 &&
          (revision % 2 === 1) === odd &&
          isGame(data.current) &&
          Array.isArray(data.archives) &&
          data.archives.every(Number.isSafeInteger)
        )
          return {
            ...valid,
            current: data.current,
            archives: data.archives,
            revision,
          };
      }
    } catch {
      // Ignore an incomplete write and try the other slot.
    }
  }

  function readSave(): Save<Extra> {
    const primary = readSlot(true);
    const backup = readSlot(false);
    if (backup && (!primary || backup.revision > primary.revision))
      return backup;
    return (
      primary ?? { extra: empty, current: newGame(), archives: [], revision: 0 }
    );
  }

  // A notification can open another tracker above an existing one. Both
  // screens must read and update the same device game.
  let game: Snapshot<Extra> | undefined;
  const listeners = new Set<() => void>();
  const pendingArchives = new Map<number, LifeGame>();

  function snapshot(): Snapshot<Extra> {
    return (game ??= { ...readSave(), saved: true, resetCount: 0 });
  }

  function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      if (!listeners.size && game?.saved) game = undefined;
    };
  }

  function readArchive(id: number): LifeGame | null {
    const pending = pendingArchives.get(id);
    if (pending) return pending;
    try {
      const data = JSON.parse(archiveFile(id).textSync());
      return isGame(data) ? data : null;
    } catch {
      return null;
    }
  }

  function save(change: Partial<Omit<Snapshot<Extra>, "revision" | "saved">>) {
    const next = { ...snapshot(), ...change };
    const { archives, current, extra } = next;
    let { revision } = next;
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
      write(slotFile(revision % 2 === 0), {
        current,
        archives,
        revision: revision + 1,
        extra,
      });
      revision++;
      saved = true;
    } catch {
      // Keep counting in memory and retry persistence on the next change.
    }
    game = { ...next, revision, saved };
    for (const notify of listeners) notify();
  }

  // Starts a game, and archives the last one if anything happened in it.
  function startGame(current: LifeGame, extra: Extra) {
    const { archives, current: last, resetCount } = snapshot();
    const next = { current, extra, resetCount: resetCount + 1 };
    if (!wasPlayed(last)) {
      save(next);
      return;
    }
    const id = Math.max(Date.now(), (archives.at(-1) ?? 0) + 1);
    pendingArchives.set(id, last);
    save({ ...next, archives: [...archives, id] });
  }

  return {
    snapshot,
    readArchive,
    startGame,
    update: (current: LifeGame, extra: Extra) => save({ current, extra }),
    useStore: () => useSyncExternalStore(subscribe, snapshot),
  };
}
