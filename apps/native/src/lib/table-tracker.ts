import type { api } from "@paper-pairings/backend/convex/_generated/api";
import type { Id } from "@paper-pairings/backend/convex/_generated/dataModel";
import {
  applyTrackerAction,
  clampLife,
  isDecided,
  type TrackerAction,
} from "@paper-pairings/shared/live-game";
import type { FunctionReturnType } from "convex/server";

import {
  ledger,
  newGame,
  recordCorrection,
  recordTap,
  switchEnds,
  type Side,
} from "./life-history";
import { createLifeStore } from "./life-store";

// The game at a broadcast's Feature Table. A tap counts here first and waits
// in a queue until the server has it. The server's totals plus that queue are
// always what this device should show, so every answer from the server is
// checked against them. A difference means the desk made a correction.

type ServerState = FunctionReturnType<typeof api.broadcasts.tracker.state>;
type PlayerId = NonNullable<
  NonNullable<ServerState>["match"]
>["players"][number]["registrationId"];

type QueuedAction = {
  // Given just before sending. Until then more taps can join this action.
  sequence?: number;
  assignmentRevision: number;
  gameNumber: number;
  action: TrackerAction<PlayerId>;
};

type Connection = {
  trackerId: Id<"tableTrackers">;
  label: string;
  // Whether the player on the left on camera sits at the top of the device.
  flipped: boolean;
  // Absent until the first answer. Null once another device took over.
  server?: ServerState;
  // The account cannot run this broadcast.
  refused?: boolean;
  queue: QueuedAction[];
  // Which game `current` is, and who sits at the bottom.
  game: {
    assignmentRevision: number;
    gameNumber: number;
    bottom: PlayerId;
  } | null;
};

// Null while this device is not connected.
const store = createLifeStore<Connection | null>({
  name: "table-life",
  archive: "table-game",
  empty: null,
  read: (saved) =>
    saved === null ||
    (typeof saved === "object" &&
      "trackerId" in saved &&
      "queue" in saved &&
      Array.isArray(saved.queue))
      ? { extra: saved as Connection | null }
      : null,
});

export const useTableTracker = store.useStore;
export const readTableArchive = store.readArchive;

// The match once everything waiting here has arrived. Null without a match.
export function tableMatch({ flipped, queue, server }: Connection) {
  if (!server?.match) return null;
  const { assignmentRevision, lastSequence, match } = server;
  let game: Pick<typeof match, "gameNumber" | "players"> = match;
  for (const { action, gameNumber, sequence, ...sent } of queue) {
    if (sequence !== undefined && sequence <= lastSequence) continue;
    if (sent.assignmentRevision !== assignmentRevision) continue;
    game = applyTrackerAction(game, match.bestOf, gameNumber, action) ?? game;
  }
  const [left, right] = game.players;
  return {
    assignmentRevision,
    gameNumber: game.gameNumber,
    decided: isDecided(match.bestOf, game.players),
    top: flipped ? left : right,
    bottom: flipped ? right : left,
  };
}

export type TableMatch = NonNullable<ReturnType<typeof tableMatch>>;

const playerNames = ({ bottom, top }: TableMatch) => ({
  bottom: bottom.name ?? "Player 1",
  top: top.name ?? "Player 2",
});

function update(connection: Connection) {
  store.update(store.snapshot().current, connection);
}

// Brings the game on this device in line with the connection.
function settle(connection: Connection) {
  const match = tableMatch(connection);
  const { game } = connection;
  if (!match) {
    if (game) store.startGame(newGame(), { ...connection, game: null });
    else update(connection);
    return;
  }
  const { assignmentRevision, bottom, gameNumber, top } = match;
  const settled = {
    ...connection,
    game: { assignmentRevision, gameNumber, bottom: bottom.registrationId },
  };
  const players = playerNames(match);
  if (
    game?.assignmentRevision !== assignmentRevision ||
    game.gameNumber !== gameNumber
  ) {
    const opening = { top: top.life, bottom: bottom.life };
    store.startGame({ ...newGame(opening), players }, settled);
    return;
  }
  let { current } = store.snapshot();
  if (game.bottom !== bottom.registrationId) current = switchEnds(current);
  const { totals } = ledger(current).at(-1)!;
  for (const side of ["top", "bottom"] as const) {
    const difference = match[side].life - totals[side];
    if (difference) current = recordCorrection(current, side, difference);
  }
  store.update({ ...current, players }, settled);
}

function openConnection(trackerId?: Connection["trackerId"]) {
  const connection = store.snapshot().extra;
  return trackerId === undefined || connection?.trackerId === trackerId
    ? connection
    : null;
}

export function connectTable(
  trackerId: Connection["trackerId"],
  label: string,
) {
  store.startGame(newGame(), {
    trackerId,
    label,
    flipped: false,
    queue: [],
    game: null,
  });
}

// Returns the connection to end on the server.
export function disconnectTable() {
  const trackerId = openConnection()?.trackerId;
  store.startGame(newGame(), null);
  return trackerId;
}

export function flipTable() {
  const connection = openConnection();
  if (connection) settle({ ...connection, flipped: !connection.flipped });
}

export function changeTableLife(side: Side, amount: 1 | -1) {
  const connection = openConnection();
  const match = connection && tableMatch(connection);
  if (!match || match.decided) return;
  const { assignmentRevision, gameNumber } = match;
  const { life, registrationId } = match[side];
  // Already at the highest or lowest total the server keeps.
  if (clampLife(life + amount) === life) return;
  const queue = [...connection.queue];
  const changes = new Map<PlayerId, number>();
  const last = queue.at(-1);
  // Taps made while an earlier change is on its way travel together.
  if (
    last?.action.kind === "life" &&
    last.sequence === undefined &&
    last.assignmentRevision === assignmentRevision &&
    last.gameNumber === gameNumber
  ) {
    for (const row of last.action.changes)
      changes.set(row.registrationId, row.change);
    queue.pop();
  }
  changes.set(registrationId, (changes.get(registrationId) ?? 0) + amount);
  const action = {
    kind: "life" as const,
    changes: Array.from(changes, ([registrationId, change]) => ({
      registrationId,
      change,
    })),
  };
  queue.push({ assignmentRevision, gameNumber, action });
  store.update(recordTap(store.snapshot().current, side, amount), {
    ...connection,
    queue,
  });
}

// Names the game it was pressed for, so a second press changes nothing.
export function finishTableGame(
  { assignmentRevision, gameNumber }: TableMatch,
  winner: PlayerId | null,
) {
  const connection = openConnection();
  const match = connection && tableMatch(connection);
  if (
    !match ||
    match.decided ||
    match.assignmentRevision !== assignmentRevision ||
    match.gameNumber !== gameNumber
  )
    return;
  const action = { kind: "finish" as const, winner };
  settle({
    ...connection,
    queue: [...connection.queue, { assignmentRevision, gameNumber, action }],
  });
}

export function receiveTable(
  trackerId: Connection["trackerId"],
  server: ServerState,
) {
  const connection = openConnection(trackerId);
  if (!connection) return;
  const last = server?.lastSequence ?? 0;
  settle({
    ...connection,
    server,
    refused: false,
    queue: connection.queue.filter(
      ({ sequence }) => sequence === undefined || sequence > last,
    ),
  });
}

export function refuseTable(trackerId: Connection["trackerId"]) {
  const connection = openConnection(trackerId);
  if (connection) update({ ...connection, refused: true });
}

// Fixes the oldest change before it is sent. If this device stops here, it
// repeats the same number later and the server ignores the second copy. That
// needs the number on disk. If saving fails, the screen warns and the change is
// still sent, because a restart is less likely than viewers watching stale life.
export function numberNextAction(
  trackerId: Connection["trackerId"],
  sequence: number,
) {
  const connection = openConnection(trackerId);
  if (!connection?.queue.length) return;
  const [next, ...rest] = connection.queue;
  update({ ...connection, queue: [{ ...next, sequence }, ...rest] });
}
