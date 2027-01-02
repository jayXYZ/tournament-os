import { heldTablesValid } from "./fixedTables";
import { v, type Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { tournamentPhaseBestOfValidator } from "../validators";
import { draftSeats } from "./draft";
import { filterUnpaired, playersIn } from "./manualPairing";
import { draftSeatsFormBracket } from "./pairing";
import { requirePhase, roundNumberInPhase } from "./phases";
import { publicPlayerName } from "./publicResults";
import { participantRegistrations } from "./registrations";
import { rankedRows, standingsInRankOrder } from "./standings";
import {
  isPairingsVisibleToPlayers,
  roundMatchesWithPlayers,
} from "./tournaments";
import { project, storedDoc } from "./views";

const player = v.object({ name: v.string(), number: v.number() });
export const scores = storedDoc("roundStandings").pick(
  "rank",
  "matchPoints",
  "matchWins",
  "matchLosses",
  "matchDraws",
  "opponentMatchWinPct",
  "gameWinPct",
  "opponentGameWinPct",
);
const heading = v.object({
  tournament: v.string(),
  phase: v.string(),
  round: v.string(),
  revision: v.number(),
});

export const roundPrint = v.union(
  v.null(),
  heading.extend({
    kind: v.literal("standings"),
    rows: v.array(scores.extend({ player })),
  }),
  heading.extend({
    kind: v.literal("pairings"),
    held: v.boolean(),
    bestOf: tournamentPhaseBestOfValidator,
    tables: v.array(v.object({ table: v.number(), one: player, two: player })),
    byes: v.array(player),
    byeLabel: v.union(v.literal("Bye"), v.literal("Walkover")),
  }),
);

// Late entries append in admission order, even on reused rows.
// Keep the whole event's numbering, including departures and players outside
// a later cut. The index groups by participation status, so restore creation
// order before numbering. Only the selected round supplies display names.
export function numberPlayers(registrations: Doc<"tournamentRegistrations">[]) {
  const numbers = new Map(
    [...registrations]
      .sort(
        (a, b) =>
          (a.lateEntry?.seatNumber ?? 0) - (b.lateEntry?.seatNumber ?? 0) ||
          a._creationTime - b._creationTime ||
          a._id.localeCompare(b._id),
      )
      .map((row, index) => [row._id, index + 1]),
  );
  return (row: {
    playerId: Id<"tournamentRegistrations">;
    playerName?: string;
  }) => {
    const number = numbers.get(row.playerId);
    if (!number) throw new Error("Round player missing from event");
    return {
      number,
      name: publicPlayerName(row.playerName)?.trim() || "Unnamed player",
    };
  };
}

export function rankedForPrint(
  field: Doc<"tournamentRegistrations">[],
  rows: Doc<"roundStandings">[],
) {
  const disqualified = new Set(
    field
      .filter((r) => r.participationStatus === "disqualified")
      .map((r) => r._id),
  );
  return rankedRows(rows, (id) => disqualified.has(id));
}

export async function readRoundPrint(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
  roundId: Id<"tournamentRounds">,
  kind: "pairings" | "standings",
): Promise<Infer<typeof roundPrint>> {
  const round = await ctx.db.get("tournamentRounds", roundId);
  if (
    !round ||
    round.tournamentId !== tournament._id ||
    tournament.pendingCleanup ||
    (round.roundStatus !== "in_progress" && round.roundStatus !== "completed")
  )
    return null;

  const held = !isPairingsVisibleToPlayers(round);
  if (kind === "standings" && (held || round.roundStatus !== "completed"))
    return null;

  const phase = await requirePhase(ctx, round.tournamentPhaseId);
  const bracket = phase.phaseType === "single_elimination";
  const title = `Round ${round.roundNumber}`;
  const header = {
    // Reopening and completing a round replaces its standings. Its pairings
    // survive those transitions, including publication at completion.
    revision:
      kind === "standings" ? round.updatedAt : (round.pairingRevision ?? 0),
    tournament: tournament.name,
    phase: `${phase.phaseName || `Phase ${phase.phaseOrder}`} · ${bracket ? "Single elimination" : "Swiss"}`,
    round: round.roundName === title ? title : `${title} · ${round.roundName}`,
  };
  const field = await participantRegistrations(ctx, tournament._id);
  const printedPlayer = numberPlayers(field);
  if (kind === "standings") {
    const standings = rankedForPrint(
      field,
      await standingsInRankOrder(ctx, round),
    );
    return {
      ...header,
      kind,
      rows: standings.map((row) => ({
        ...project(scores, row),
        player: printedPlayer(row),
      })),
    };
  }

  // The table index already supplies numeric order. Results, timer state and
  // notes have no bearing on the sheets, even for a fully reported round.
  const matches = await roundMatchesWithPlayers(ctx, round._id);
  if (held && !heldTablesValid(matches, field)) return null;
  // As at publication, only held Swiss tables can need manual pairing.
  // Reinstatement never fills a bracket seat after a walkover.
  if (
    held &&
    !bracket &&
    filterUnpaired(
      field.filter((r) => r.participationStatus === "active"),
      playersIn(matches),
      roundId,
    ).length
  ) {
    return null;
  }
  const tables = [];
  const byes = [];
  for (const { match, players } of matches) {
    if (players.length !== (match.tableNumber === undefined ? 1 : 2))
      return null;
    if (match.tableNumber === undefined) {
      byes.push(printedPlayer(players[0]));
    } else {
      tables.push({
        table: match.tableNumber,
        one: printedPlayer(players[0]),
        two: printedPlayer(players[1]),
      });
    }
  }
  return {
    ...header,
    kind,
    held,
    bestOf: phase.bestOf,
    tables,
    byes,
    // A short bracket gives the highest seeds opening byes. Later seats, and
    // every seat of a bracket played by draft seat, only advance uncontested
    // because an opponent left (CONTEXT.md).
    byeLabel:
      bracket &&
      ((await roundNumberInPhase(ctx, round)) > 1 ||
        draftSeatsFormBracket(await draftSeats(ctx, phase)))
        ? "Walkover"
        : "Bye",
  };
}
