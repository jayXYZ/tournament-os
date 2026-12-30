import { requiredGameWins, type BestOf } from "./match-structure";

// The rules of a Live Game (CONTEXT.md "Live Game"). The backend applies them,
// and a connected life tracker applies the same ones to changes it has not
// sent yet, so both arrive at the same totals.

export const STARTING_LIFE = 20;
const MIN_LIFE = -99;
const MAX_LIFE = 999;
export const MAX_LIFE_CHANGE = MAX_LIFE;

type Line<Id> = { registrationId: Id; life: number; gamesWon: number };
type Game<Id, Player extends Line<Id>> = {
  gameNumber: number;
  players: Player[];
};

// What a tracker sends. It is meant for one game, and changes nothing in
// another.
export type TrackerAction<Id> =
  | { kind: "life"; changes: { registrationId: Id; change: number }[] }
  | { kind: "finish"; winner: Id | null };

export function clampLife(life: number) {
  return Math.min(MAX_LIFE, Math.max(MIN_LIFE, life));
}

export function isDecided(bestOf: BestOf, players: { gamesWon: number }[]) {
  return players.some(({ gamesWon }) => gamesWon >= requiredGameWins(bestOf));
}

// The last game's life totals stay up, since viewers are still looking at how
// it ended.
export function endGame<Id, Player extends Line<Id>>(
  game: Game<Id, Player>,
  bestOf: BestOf,
  winner: Id | null,
): Game<Id, Player> {
  const players = game.players.map((line) => ({
    ...line,
    gamesWon: line.gamesWon + (line.registrationId === winner ? 1 : 0),
  }));
  if (isDecided(bestOf, players))
    return { gameNumber: game.gameNumber, players };
  return {
    gameNumber: game.gameNumber + 1,
    players: players.map((line) => ({ ...line, life: STARTING_LIFE })),
  };
}

// Null when the action does not apply: it was meant for an earlier game, the
// match already has a winner, or it names a winner who is not playing.
export function applyTrackerAction<Id, Player extends Line<Id>>(
  game: Game<Id, Player>,
  bestOf: BestOf,
  gameNumber: number,
  action: TrackerAction<Id>,
): Game<Id, Player> | null {
  if (game.gameNumber !== gameNumber || isDecided(bestOf, game.players))
    return null;
  if (action.kind === "finish") {
    const { winner } = action;
    return winner === null ||
      game.players.some(({ registrationId }) => registrationId === winner)
      ? endGame(game, bestOf, winner)
      : null;
  }
  return {
    gameNumber,
    players: game.players.map((line) => {
      const change = action.changes
        .filter(({ registrationId }) => registrationId === line.registrationId)
        .reduce((sum, row) => sum + row.change, 0);
      return change ? { ...line, life: clampLife(line.life + change) } : line;
    }),
  };
}
