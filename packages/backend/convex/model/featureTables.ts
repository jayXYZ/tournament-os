import {
  clampLife,
  endGame,
  isDecided,
  MAX_LIFE_CHANGE,
  STARTING_LIFE,
} from "@paper-pairings/shared/live-game";
import { maxGameWinsGiven } from "@paper-pairings/shared/match-structure";
import { type Infer, v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import {
  tournamentPhaseBestOfValidator,
  manualEventValidator,
  type playerDisplayChangesValidator,
  tablePlayerIdValidator,
} from "../validators";
import {
  broadcastTables,
  cleanLabel,
  cleanOverlayText,
  clearTable,
  liveGameFor,
  MAX_OVERLAY_TEXT_LENGTH,
  requireBroadcast,
  requireSameEvent,
} from "./broadcasts";
import { listsOutdated } from "./draft";
import { userError } from "./errors";
import { latestStandingsRowFor } from "./latestStanding";
import { manualEvent } from "./manualEvent";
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

type TablePlayerId = Infer<typeof tablePlayerIdValidator>;
type Seat = NonNullable<Doc<"featureTables">["assignment"]>["seats"][number];

const STALE = "The match on this table changed. Check it and try again.";

// The table's paired match while it is still the one that was assigned. A
// rewind deletes matches and a manual edit can reseat one, and then nobody
// should be named on stream until a producer looks at it. Null for a match
// typed in, which has no records behind it.
export async function assignedMatch(
  ctx: QueryCtx,
  broadcast: Doc<"broadcasts">,
  table: Doc<"featureTables">,
) {
  if (!table.assignment?.matchId) return null;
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
    seats: seats.map(({ display, registrationId }) => {
      const player = players.find((row) => row.playerId === registrationId)!;
      return { registrationId: player.playerId, display, player };
    }),
  };
}

// What counting life and games needs of any match on a table, paired or typed
// in.
export async function countedMatch(
  ctx: QueryCtx,
  broadcast: Doc<"broadcasts">,
  table: Doc<"featureTables">,
) {
  if (table.assignment?.matchId === null)
    return {
      bestOf: manualEvent(broadcast).bestOf,
      seats: table.assignment.seats.map((seat) => ({ ...seat, name: null })),
    };
  const assigned = await assignedMatch(ctx, broadcast, table);
  return (
    assigned && {
      bestOf: assigned.phase.bestOf,
      seats: assigned.seats.map(({ display, player, registrationId }) => ({
        registrationId,
        display,
        name: publicPlayerName(player.playerName),
      })),
    }
  );
}

// Everything both the overlay and the desk show for a table's match. Live
// tournament data on purpose: broadcasts ignore publication settings
// (ADR 0005). Email-shaped names are withheld as they are everywhere public.
// `paired` is null for a match typed in, which has no live values.
export async function featureMatch(
  ctx: QueryCtx,
  broadcast: Doc<"broadcasts">,
  table: Doc<"featureTables">,
) {
  if (table.assignment?.matchId === null) {
    const { bestOf, round } = manualEvent(broadcast);
    const game = await liveGameFor(ctx, table._id);
    return {
      paired: null,
      roundName: round,
      bestOf,
      decksOutdated: false,
      recordUnreleased: false,
      gameNumber: game?.gameNumber ?? 1,
      players: table.assignment.seats.map(({ display, registrationId }) => ({
        registrationId,
        live: { name: null, deck: null, record: null },
        display,
        ...counted(game, registrationId),
        officialGamesWon: null,
      })),
    };
  }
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
    players.push({
      registrationId,
      live: {
        name: publicPlayerName(player.playerName),
        deck: registration?.deckName?.trim() || null,
        record: standing ? recordText(standing) : null,
      },
      display,
      ...counted(game, registrationId),
      officialGamesWon: match.currentResultRevisionId
        ? (player.gameWins ?? null)
        : null,
    });
  }
  return {
    paired: { match, round },
    roundName: round.roundName,
    bestOf: phase.bestOf,
    decksOutdated,
    recordUnreleased,
    gameNumber: game?.gameNumber ?? 1,
    players,
  };
}

function counted(game: Doc<"liveGames"> | null, registrationId: TablePlayerId) {
  const line = game?.players.find(
    (row) => row.registrationId === registrationId,
  );
  return { life: line?.life ?? STARTING_LIFE, gamesWon: line?.gamesWon ?? 0 };
}

// A producer's text wins over the live value, and a blank one hides it.
export function shown(typed: string | undefined, live: string | null) {
  return typed === undefined ? live : typed || null;
}

export function recordText({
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
  const match = await countedMatch(ctx, broadcast, table);
  if (!table.assignment || !match) throw userError(STALE);
  return { table, assignment: table.assignment, bestOf: match.bestOf };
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
  await seatMatch(
    ctx,
    table,
    match._id,
    ordered.map(({ playerId }) => ({ registrationId: playerId, display: {} })),
  );
}

// Puts a match typed in by a producer on a table, for an event that is not run
// here.
export async function enterMatch(
  ctx: MutationCtx,
  args: {
    featureTableId: Id<"featureTables">;
    assignmentRevision: number;
    // Left, then right.
    players: { name: string; deck: string; record: string }[];
  },
) {
  const { broadcast, table } = await requireTable(
    ctx,
    args.featureTableId,
    args.assignmentRevision,
  );
  requireSameEvent(broadcast, null);
  if (args.players.length !== 2) throw new Error("A match has two players");
  await seatMatch(
    ctx,
    table,
    null,
    args.players.map(({ deck, name, record }, index) => ({
      registrationId: index === 0 ? "first" : "second",
      display: {
        name: cleanLabel(name, "A player's name", MAX_OVERLAY_TEXT_LENGTH),
        deck: cleanOverlayText(deck),
        record: cleanOverlayText(record),
      },
    })),
  );
}

// Replaces whatever is on the table and starts its first game.
async function seatMatch(
  ctx: MutationCtx,
  table: Doc<"featureTables">,
  matchId: Id<"tournamentMatches"> | null,
  seats: Seat[],
) {
  await clearTable(ctx, table);
  const updatedAt = Date.now();
  await ctx.db.patch("featureTables", table._id, {
    assignment: { matchId, seats },
    assignmentRevision: table.assignmentRevision + 1,
    updatedAt,
  });
  await ctx.db.insert("liveGames", {
    featureTableId: table._id,
    gameNumber: 1,
    players: seats.map(({ registrationId }) => ({
      registrationId,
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
    registrationId: TablePlayerId;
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
    registrationId: TablePlayerId;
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
    const text = args.changes[field];
    if (text === null) delete display[field];
    else if (text !== undefined) display[field] = cleanOverlayText(text);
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
  const { bestOf, table } = await requireAssigned(
    ctx,
    args.featureTableId,
    args.assignmentRevision,
  );
  const game = await liveGameFor(ctx, table._id);
  if (!game || game.gameNumber !== args.gameNumber)
    throw userError("The game changed. Check it and try again.");
  return { bestOf, game };
}

async function writeLine(
  ctx: MutationCtx,
  game: Doc<"liveGames">,
  registrationId: TablePlayerId,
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
    registrationId: TablePlayerId;
    change: number;
  },
) {
  if (!Number.isInteger(args.change) || Math.abs(args.change) > MAX_LIFE_CHANGE)
    throw userError("Life changes by a whole number");
  const { game } = await requireGame(ctx, args);
  await writeLine(ctx, game, args.registrationId, ({ life }) => ({
    life: clampLife(life + args.change),
  }));
}

export async function setGamesWon(
  ctx: MutationCtx,
  args: GameArgs & {
    registrationId: TablePlayerId;
    gamesWon: number;
  },
) {
  const { bestOf, game } = await requireGame(ctx, args);
  const other = game.players.find(
    (line) => line.registrationId !== args.registrationId,
  );
  const most = maxGameWinsGiven(bestOf, other?.gamesWon ?? 0);
  // Taking a win away is always allowed: a producer can shorten a manual
  // event's matches while one is on the table.
  const { gamesWon } = counted(game, args.registrationId);
  if (
    !Number.isInteger(args.gamesWon) ||
    args.gamesWon < 0 ||
    (args.gamesWon > most && args.gamesWon >= gamesWon)
  )
    throw userError(`This player can have 0 to ${most} game wins`);
  await writeLine(ctx, game, args.registrationId, () => ({
    gamesWon: args.gamesWon,
  }));
}

// Ends the numbered game, so a double press records one win.
export async function finishGame(
  ctx: MutationCtx,
  args: GameArgs & { winner: TablePlayerId | null },
) {
  const { bestOf, game } = await requireGame(ctx, args);
  if (
    args.winner &&
    !game.players.some((line) => line.registrationId === args.winner)
  )
    throw userError(STALE);
  if (isDecided(bestOf, game.players))
    throw userError("This match already has a winner");
  await ctx.db.patch("liveGames", game._id, {
    ...endGame(game, bestOf, args.winner),
    updatedAt: Date.now(),
  });
}

export async function currentRound(
  ctx: QueryCtx,
  tournamentId: Id<"tournaments">,
) {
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

export const deskValidator = v.object({
  // Null while the broadcast follows a tournament.
  manualEvent: v.union(v.null(), manualEventValidator),
  decklistRequired: v.boolean(),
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
              registrationId: tablePlayerIdValidator,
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
});

export async function broadcastDesk(
  ctx: QueryCtx,
  broadcast: Doc<"broadcasts">,
): Promise<Infer<typeof deskValidator>> {
  const { tournamentId } = broadcast;
  const tournament =
    tournamentId && (await ctx.db.get("tournaments", tournamentId));
  const current = tournament && (await currentRound(ctx, tournament._id));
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
        roundName: feature.roundName,
        isCurrentRound:
          !feature.paired || feature.paired.round._id === current?._id,
        held:
          !!feature.paired && !isPairingsVisibleToPlayers(feature.paired.round),
        recordsHeld: !!tournament?.reviewStandings && feature.recordUnreleased,
        tableNumber: feature.paired?.match.tableNumber ?? null,
        bestOf: feature.bestOf,
        decksOutdated: feature.decksOutdated,
        gameNumber: feature.gameNumber,
        players: feature.players,
      },
    });
  }
  return {
    manualEvent: tournamentId ? null : manualEvent(broadcast),
    decklistRequired: !!tournament?.decklistRequired,
    tables,
  };
}
