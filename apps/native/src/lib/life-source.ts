import type { LifeGame, Side } from "./life-history";
import { changeLife, readArchive, useLifeTotals } from "./life-totals";
import { usePlayerConnection } from "./player-connection";
import {
  changeTableLife,
  readTableArchive,
  tableMatch,
  useTableTracker,
  type TableMatch,
} from "./table-tracker";

// What the tracker screen shows: the player's own game, or the one at a
// broadcast's Feature Table while this device is connected.
export type LifeSource = {
  // Changes with every game, so nothing on screen carries over to the next.
  id: string;
  current: LifeGame;
  archives: number[];
  saved: boolean;
  readArchive: (id: number) => LifeGame | null;
  changeLife: (side: Side, amount: 1 | -1) => void;
  table?: {
    label: string;
    match: TableMatch | null;
    status: "live" | "connecting" | "offline" | "refused" | "lost";
    unsent: boolean;
  };
};

export function playerName({ name }: TableMatch[Side], side: Side) {
  return name ?? (side === "top" ? "Player 2" : "Player 1");
}

export function usePersonalLife(): LifeSource {
  const { archives, current, resetCount, saved } = useLifeTotals();
  return {
    id: `personal-${resetCount}`,
    archives,
    current,
    saved,
    readArchive,
    changeLife,
  };
}

export function useTableLife(): LifeSource | null {
  const {
    archives,
    current,
    extra: connection,
    resetCount,
    saved,
  } = useTableTracker();
  const { live, status } = usePlayerConnection();
  if (!connection) return null;
  const { label, queue, refused, server } = connection;
  function tableStatus() {
    if (server === null) return "lost";
    if (status === "offline") return "offline";
    // Unverified means the app has stopped trying to sign in again by itself.
    if (refused || status === "unverified") return "refused";
    return live && server ? "live" : "connecting";
  }
  return {
    id: `table-${resetCount}`,
    archives,
    current,
    saved,
    readArchive: readTableArchive,
    changeLife: changeTableLife,
    table: {
      label,
      match: tableMatch(connection),
      status: tableStatus(),
      unsent: queue.length > 0,
    },
  };
}
