import {
  maxGameWinsGiven,
  requiredGameWins,
} from "@paper-pairings/shared/match-structure";
import { type Infer, v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import {
  tournamentPhaseBestOfValidator,
  type playerDisplayChangesValidator,
} from "../validators";
import {
  broadcastsForTournament,
  broadcastTables,
  clearTable,
  liveGameFor,
  requireBroadcast,
} from "./broadcasts";
import { listsOutdated } from "./draft";
import { userError } from "./errors";
import { latestStandingsRowFor } from "./latestStanding";
import { phasesInOrder, selectCurrentPhase } from "./phases";
import { publicPlayerName } from "./publicResults";
import {
  isPairingsVisibleToPlayers,
  isTwoPlayerTable,
  matchPlayers,
  requireOrganizerAccess,
  roundMatchesWithPlayers,
} from "./tournaments";

// The match on a feature table and its Live Game. Nothing here writes an
// official result, and an official result always wins on screen.

export const STARTING_LIFE = 20;
const MIN_LIFE = -99;
const MAX_LIFE = 999;
const MAX_DISPLAY_LENGTH = 80;

const STALE = "The match on this table changed. Check it and try again.";

// The table's match while it is still the one that was assigned. A rewind
// deletes matches and a manual edit can reseat one, and then nobody should be
// named on stream until a producer looks at it.
async function assignedMatch(
  ctx: QueryCtx,
  broadcast: Doc<"broadcasts">,
  table: Doc<"featureTables">,
) {
  if (!table.assignment) return null;
  const { matchId, seats } = table.assignment;
  const match = await ctx.db.get("tournamentMatches", matchId);
  if (!match || match.tournamentId !== broadcast.tournamentId) return null;
  const players = await matchPlayers(ctx, matchId);
  if (
    players.length !== 2 ||
    !seats.every((seat) =>
      players.some((player) => player.playerId === seat.registrationId),
    )
  )
    return null;
  const round = await ctx.db.get("tournamentRounds", match.tournamentRoundId);
  const phases = await phasesInOrder(ctx, match.tournamentId);
  const phase = phases.find(({ _id }) => _id === match.tournamentPhaseId);
  if (!round || !phase) return null;
  return {
    match,
    round,
    phase,
    phases,
    seats: seats.map((seat) => ({
      ...seat,
      player: players.find((row) => row.playerId === seat.registrationId)!,
    })),
  };
}

// Everything both the overlay and the desk show for a table's match. Live
// tournament data on purpose: broadcasts ignore publication settings
// (ADR 0005). Email-shaped names are withheld as they are everywhere public.
export async function featureMatch(
  ctx: QueryCtx,
  broadcast: Doc<"broadcasts">,
  table: Doc<"featureTables">,
) {
  const assigned = await assignedMatch(ctx, broadcast, table);
  if (!assigned) return null;
  const { match, phase, phases, round, seats } = assigned;
  const game = await liveGameFor(ctx, table._id);
  // Lists are collected once, so after a later draft they name old decks.
  const decksOutdated = listsOutdated(phases, phase);
  const players = [];
  let recordUnreleased = false;
  for (const { display, player, registrationId } of seats) {
    const registration = decksOutdated
      ? null
      : await ctx.db.get("tournamentRegistrations", registrationId);
    const standing = await latestStandingsRowFor(ctx, registrationId);
    // Text typed over a record shows nothing new. Late entrants and
    // corrections change a round that is already released.
    if (standing && display.record === undefined)
      recordUnreleased ||=
        !standing.released ||
        recordText(standing.released) !== recordText(standing);
    const line = game?.players.find(
      (row) => row.registrationId === registrationId,
    );
    players.push({
      registrationId,
      live: {
        name: publicPlayerName(player.playerName),
        deck: registration?.deckName?.trim() || null,
        record: standing ? recordText(standing) : null,
      },
      display,
      life: line?.life ?? STARTING_LIFE,
      gamesWon: line?.gamesWon ?? 0,
      officialGamesWon: match.currentResultRevisionId
        ? (player.gameWins ?? null)
        : null,
    });
  }
  return {
    match,
    round,
    phase,
    decksOutdated,
    recordUnreleased,
    gameNumber: game?.gameNumber ?? 1,
    players,
  };
}

function recordText({
  matchWins,
  matchLosses,
  matchDraws,
}: Pick<Doc<"roundStandings">, "matchWins" | "matchLosses" | "matchDraws">) {
  return [matchWins, matchLosses, ...(matchDraws ? [matchDraws] : [])].join(
    "-",
  );
}

// Every table control names the assignment it was pressed for, so a click made
// while another producer changes the match is refused.
export async function requireTable(
  ctx: MutationCtx,
  featureTableId: Id<"featureTables">,
  assignmentRevision: number,
) {
  const table = await ctx.db.get("featureTables", featureTableId);
  if (!table) throw new Error("Feature table not found");
  const broadcast = await requireBroadcast(ctx, table.broadcastId);
  if (table.assignmentRevision !== assignmentRevision) throw userError(STALE);
  return { broadcast, table };
}

async function requireAssigned(
  ctx: MutationCtx,
  featureTableId: Id<"featureTables">,
  assignmentRevision: number,
) {
  const { broadcast, table } = await requireTable(
    ctx,
    featureTableId,
    assignmentRevision,
  );
  const assigned = await assignedMatch(ctx, broadcast, table);
  if (!table.assignment || !assigned) throw userError(STALE);
  return { table, assignment: table.assignment, phase: assigned.phase };
}

export async function assignMatch(
  ctx: MutationCtx,
  args: {
    featureTableId: Id<"featureTables">;
    assignmentRevision: number;
    matchId: Id<"tournamentMatches">;
    leftRegistrationId: Id<"tournamentRegistrations">;
  },
) {
  const { broadcast, table } = await requireTable(
    ctx,
    args.featureTableId,
    args.assignmentRevision,
  );
  const match = await ctx.db.get("tournamentMatches", args.matchId);
  if (!match) throw userError("That match is no longer paired");
  if (match.tournamentId !== broadcast.tournamentId)
    throw new Error("Unauthorized");
  // Also refuses an event that is being reset or deleted.
  await requireOrganizerAccess(ctx, match.tournamentId);
  const round = await currentRound(ctx, match.tournamentId);
  if (match.tournamentRoundId !== round?._id)
    throw userError("The next round was paired. Choose a match from it.");
  const players = await matchPlayers(ctx, match._id);
  if (!isTwoPlayerTable(match, players))
    throw userError("Choose a match with two seated players");
  const left = players.find(
    ({ playerId }) => playerId === args.leftRegistrationId,
  );
  if (!left) throw userError("Those players are no longer paired");
  const ordered = [left, ...players.filter((player) => player !== left)];
  await clearTable(ctx, table);
  const updatedAt = Date.now();
  await ctx.db.patch("featureTables", table._id, {
    assignment: {
      matchId: match._id,
      seats: ordered.map(({ playerId }) => ({
        registrationId: playerId,
        display: {},
      })),
    },
    assignmentRevision: table.assignmentRevision + 1,
    updatedAt,
  });
  await ctx.db.insert("liveGames", {
    featureTableId: table._id,
    gameNumber: 1,
    players: ordered.map(({ playerId }) => ({
      registrationId: playerId,
      life: STARTING_LIFE,
      gamesWon: 0,
    })),
    updatedAt,
  });
}

// Names who is on the left rather than "swap", so a repeated press is safe.
export async function setLeftPlayer(
  ctx: MutationCtx,
  args: {
    featureTableId: Id<"featureTables">;
    assignmentRevision: number;
    registrationId: Id<"tournamentRegistrations">;
  },
) {
  const { assignment, table } = await requireAssigned(
    ctx,
    args.featureTableId,
    args.assignmentRevision,
  );
  const left = assignment.seats.find(
    ({ registrationId }) => registrationId === args.registrationId,
  );
  if (!left) throw userError(STALE);
  await ctx.db.patch("featureTables", table._id, {
    assignment: {
      ...assignment,
      seats: [left, ...assignment.seats.filter((seat) => seat !== left)],
    },
    updatedAt: Date.now(),
  });
}

export async function setPlayerDisplay(
  ctx: MutationCtx,
  args: {
    featureTableId: Id<"featureTables">;
    assignmentRevision: number;
    registrationId: Id<"tournamentRegistrations">;
    changes: Infer<typeof playerDisplayChangesValidator>;
  },
) {
  const { assignment, table } = await requireAssigned(
    ctx,
    args.featureTableId,
    args.assignmentRevision,
  );
  const edited = assignment.seats.find(
    ({ registrationId }) => registrationId === args.registrationId,
  );
  if (!edited) throw userError(STALE);
  const display = { ...edited.display };
  for (const field of ["name", "deck", "record"] as const) {
    const text = args.changes[field]?.trim();
    if (text === undefined) {
      if (args.changes[field] === null) delete display[field];
      continue;
    }
    if (text.length > MAX_DISPLAY_LENGTH)
      throw userError(
        `Overlay text must be ${MAX_DISPLAY_LENGTH} characters or fewer`,
      );
    display[field] = text;
  }
  await ctx.db.patch("featureTables", table._id, {
    assignment: {
      ...assignment,
      seats: assignment.seats.map((seat) =>
        seat === edited ? { ...seat, display } : seat,
      ),
    },
    updatedAt: Date.now(),
  });
}

type GameArgs = {
  featureTableId: Id<"featureTables">;
  assignmentRevision: number;
  gameNumber: number;
};

async function requireGame(ctx: MutationCtx, args: GameArgs) {
  const { phase, table } = await requireAssigned(
    ctx,
    args.featureTableId,
    args.assignmentRevision,
  );
  const game = await liveGameFor(ctx, table._id);
  if (!game || game.gameNumber !== args.gameNumber)
    throw userError("The game changed. Check it and try again.");
  return { bestOf: phase.bestOf, game };
}

async function writeLine(
  ctx: MutationCtx,
  game: Doc<"liveGames">,
  registrationId: Id<"tournamentRegistrations">,
  change: (
    line: Doc<"liveGames">["players"][number],
  ) => Partial<Pick<Doc<"liveGames">["players"][number], "life" | "gamesWon">>,
) {
  if (!game.players.some((line) => line.registrationId === registrationId))
    throw userError(STALE);
  await ctx.db.patch("liveGames", game._id, {
    players: game.players.map((line) =>
      line.registrationId === registrationId
        ? { ...line, ...change(line) }
        : line,
    ),
    updatedAt: Date.now(),
  });
}

// A change rather than a total, so two producers never undo each other.
export async function changeLife(
  ctx: MutationCtx,
  args: GameArgs & {
    registrationId: Id<"tournamentRegistrations">;
    change: number;
  },
) {
  if (!Number.isInteger(args.change) || Math.abs(args.change) > MAX_LIFE)
    throw userError("Life changes by a whole number");
  const { game } = await requireGame(ctx, args);
  await writeLine(ctx, game, args.registrationId, ({ life }) => ({
    life: Math.min(MAX_LIFE, Math.max(MIN_LIFE, life + args.change)),
  }));
}

export async function setGamesWon(
  ctx: MutationCtx,
  args: GameArgs & {
    registrationId: Id<"tournamentRegistrations">;
    gamesWon: number;
  },
) {
  const { bestOf, game } = await requireGame(ctx, args);
  const other = game.players.find(
    (line) => line.registrationId !== args.registrationId,
  );
  const most = maxGameWinsGiven(bestOf, other?.gamesWon ?? 0);
  if (
    !Number.isInteger(args.gamesWon) ||
    args.gamesWon < 0 ||
    args.gamesWon > most
  )
    throw userError(`This player can have 0 to ${most} game wins`);
  await writeLine(ctx, game, args.registrationId, () => ({
    gamesWon: args.gamesWon,
  }));
}

// Ends the numbered game, so a double press records one win. The last game's
// life totals stay up, since viewers are still looking at how it ended.
export async function finishGame(
  ctx: MutationCtx,
  args: GameArgs & { winner: Id<"tournamentRegistrations"> | null },
) {
  const { bestOf, game } = await requireGame(ctx, args);
  const winsNeeded = requiredGameWins(bestOf);
  if (
    args.winner &&
    !game.players.some((line) => line.registrationId === args.winner)
  )
    throw userError(STALE);
  if (game.players.some((line) => line.gamesWon >= winsNeeded))
    throw userError("This match already has a winner");
  const players = game.players.map((line) => ({
    ...line,
    gamesWon: line.gamesWon + (line.registrationId === args.winner ? 1 : 0),
  }));
  const decided = players.some((line) => line.gamesWon >= winsNeeded);
  await ctx.db.patch("liveGames", game._id, {
    players: decided
      ? players
      : players.map((line) => ({ ...line, life: STARTING_LIFE })),
    gameNumber: decided ? game.gameNumber : game.gameNumber + 1,
    updatedAt: Date.now(),
  });
}

async function currentRound(ctx: QueryCtx, tournamentId: Id<"tournaments">) {
  const phase = selectCurrentPhase(await phasesInOrder(ctx, tournamentId));
  return phase?.phaseCurrentRound
    ? await ctx.db.get("tournamentRounds", phase.phaseCurrentRound)
    : null;
}

const nullableText = v.union(v.string(), v.null());

export const matchChoicesValidator = v.union(
  v.null(),
  v.object({
    roundId: v.id("tournamentRounds"),
    roundName: v.string(),
    held: v.boolean(),
    matches: v.array(
      v.object({
        matchId: v.id("tournamentMatches"),
        tableNumber: v.number(),
        finished: v.boolean(),
        players: v.array(
          v.object({
            registrationId: v.id("tournamentRegistrations"),
            name: nullableText,
          }),
        ),
      }),
    ),
  }),
);

// The current round's two-player matches, including a round staff still hold.
export async function matchChoices(
  ctx: QueryCtx,
  tournamentId: Id<"tournaments">,
): Promise<Infer<typeof matchChoicesValidator>> {
  const round = await currentRound(ctx, tournamentId);
  if (!round) return null;
  const rows = await roundMatchesWithPlayers(ctx, round._id);
  return {
    roundId: round._id,
    roundName: round.roundName,
    held: !isPairingsVisibleToPlayers(round),
    matches: rows.flatMap(({ match, players }) =>
      isTwoPlayerTable(match, players)
        ? [
            {
              matchId: match._id,
              tableNumber: match.tableNumber!,
              finished: match.matchStatus === "completed",
              players: players.map((player) => ({
                registrationId: player.playerId,
                name: publicPlayerName(player.playerName),
              })),
            },
          ]
        : [],
    ),
  };
}

export const deskValidator = v.array(
  v.object({
    broadcastId: v.id("broadcasts"),
    name: v.string(),
    commentators: v.array(v.string()),
    tables: v.array(
      v.object({
        featureTableId: v.id("featureTables"),
        label: v.string(),
        assignmentRevision: v.number(),
        // "gone" when a rewind or a manual edit took the assigned match away.
        state: v.union(
          v.literal("empty"),
          v.literal("gone"),
          v.literal("assigned"),
        ),
        match: v.union(
          v.null(),
          v.object({
            roundName: v.string(),
            isCurrentRound: v.boolean(),
            held: v.boolean(),
            recordsHeld: v.boolean(),
            tableNumber: v.union(v.number(), v.null()),
            bestOf: tournamentPhaseBestOfValidator,
            decksOutdated: v.boolean(),
            gameNumber: v.number(),
            players: v.array(
              v.object({
                registrationId: v.id("tournamentRegistrations"),
                live: v.object({
                  name: nullableText,
                  deck: nullableText,
                  record: nullableText,
                }),
                display: v.object({
                  name: v.optional(v.string()),
                  deck: v.optional(v.string()),
                  record: v.optional(v.string()),
                }),
                life: v.number(),
                gamesWon: v.number(),
                officialGamesWon: v.union(v.number(), v.null()),
              }),
            ),
          }),
        ),
      }),
    ),
  }),
);

export async function broadcastDesk(
  ctx: QueryCtx,
  tournamentId: Id<"tournaments">,
): Promise<Infer<typeof deskValidator>> {
  const current = await currentRound(ctx, tournamentId);
  const tournament = await ctx.db.get("tournaments", tournamentId);
  const desks = [];
  for (const broadcast of await broadcastsForTournament(ctx, tournamentId)) {
    const tables = [];
    for (const table of await broadcastTables(ctx, broadcast._id)) {
      const feature = await featureMatch(ctx, broadcast, table);
      tables.push({
        featureTableId: table._id,
        label: table.label,
        assignmentRevision: table.assignmentRevision,
        state: feature
          ? ("assigned" as const)
          : table.assignment
            ? ("gone" as const)
            : ("empty" as const),
        match: feature && {
          roundName: feature.round.roundName,
          isCurrentRound: feature.round._id === current?._id,
          held: !isPairingsVisibleToPlayers(feature.round),
          recordsHeld:
            !!tournament?.reviewStandings && feature.recordUnreleased,
          tableNumber: feature.match.tableNumber ?? null,
          bestOf: feature.phase.bestOf,
          decksOutdated: feature.decksOutdated,
          gameNumber: feature.gameNumber,
          players: feature.players,
        },
      });
    }
    desks.push({
      broadcastId: broadcast._id,
      name: broadcast.name,
      commentators: broadcast.commentators,
      tables,
    });
  }
  return desks;
}
