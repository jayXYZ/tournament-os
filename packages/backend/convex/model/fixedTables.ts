import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { userError } from "./errors";
import { currentPhaseOrNull } from "./phases";
import { participantRegistrations } from "./registrations";
import type { RoundMatchWithPlayers } from "./standings";
import {
  isPairingsVisibleToPlayers,
  requireCompetition,
  requireRound,
  roundMatchesWithPlayers,
} from "./tournaments";

type Registration = Doc<"tournamentRegistrations">;
type Contest = {
  playerOne: Registration;
  playerTwo?: Registration;
  tableNumber?: number;
};

// Only roster search tags belong in a refusal. Errors can enter diagnostics.
function label(player: Registration) {
  return `#${player._id.slice(0, 8)}`;
}

export const LAST_TABLE = 9999;

export function requireTableNumber(table: number) {
  if (!Number.isInteger(table) || table < 1 || table > LAST_TABLE)
    throw userError("Enter a table number from 1 to 9999.");
}

export async function setStartingTable(
  ctx: MutationCtx,
  tournament: Doc<"tournaments">,
  args: { table: number | null; expectedTable: number | null },
) {
  requireCompetition(tournament);
  if (
    tournament.lifecycle === "completed" ||
    tournament.lifecycle === "cancelled"
  )
    throw userError("The event has ended. Table settings are locked.");
  if ((tournament.startingTable ?? null) !== args.expectedTable)
    throw userError(
      "The starting table changed. Review the current number and try again.",
    );
  if (args.table !== null) requireTableNumber(args.table);
  if (args.table === args.expectedTable) return;
  await ctx.db.patch("tournaments", tournament._id, {
    startingTable: args.table ?? undefined,
    updatedAt: Date.now(),
  });
}

// Opponents and bracket positions are final before this pass. Reserve tables
// for contested matches first, keep unaffected held tables, then fill gaps.
// A request on a bye, walkover or unpaired player consumes no table.
export function planTables(contests: Contest[], start = 1) {
  const reserved = new Map<number, Registration>();
  const assigned = new Map<Id<"tournamentRegistrations">, number>();
  for (const { playerOne, playerTwo } of contests) {
    if (!playerTwo) continue;
    const one = playerOne.fixedTable;
    const two = playerTwo.fixedTable;
    if (one !== undefined && two !== undefined && one !== two) {
      throw userError(
        `${label(playerOne)} and ${label(playerTwo)} are opponents. Search each tag in Registrations. Choose the same fixed table for both or clear one request, then retry.`,
      );
    }
    const table = one ?? two;
    if (table === undefined) continue;
    const player = one === undefined ? playerTwo : playerOne;
    const other = reserved.get(table);
    if (other) {
      throw userError(
        `${label(other)} and ${label(player)} need the same table for different matches. Search each tag in Registrations. Change or clear one fixed table, then retry.`,
      );
    }
    reserved.set(table, player);
    assigned.set(playerOne._id, table);
  }
  const used = new Set(reserved.keys());
  for (const { playerOne, tableNumber } of contests) {
    if (
      tableNumber !== undefined &&
      !assigned.has(playerOne._id) &&
      !used.has(tableNumber)
    ) {
      assigned.set(playerOne._id, tableNumber);
      used.add(tableNumber);
    }
  }
  let next = start;
  return contests.map(({ playerOne, playerTwo }) => {
    if (!playerTwo) return undefined;
    const table = assigned.get(playerOne._id);
    if (table !== undefined) return table;
    while (used.has(next)) next++;
    if (next > LAST_TABLE)
      throw userError(
        "Not enough free tables through 9999. Lower the starting table in Settings before generating a round, or free a held table in Pairings.",
      );
    return next++;
  });
}

function heldContests(matches: RoundMatchWithPlayers[], field: Registration[]) {
  const registrations = new Map(field.map((row) => [row._id, row]));
  const contests = [];
  for (const { match, players } of matches) {
    if (match.tableNumber === undefined) {
      if (players.length !== 1 || !players[0].isBye) return null;
      continue;
    }
    if (players.length !== 2 || players.some((player) => player.isBye))
      return null;
    const playerOne = registrations.get(players[0].playerId);
    const playerTwo = registrations.get(players[1].playerId);
    if (!playerOne || !playerTwo) return null;
    contests.push({
      match,
      playerOne,
      playerTwo,
      tableNumber: match.tableNumber,
    });
  }
  return contests;
}

// A later change to a request must never invalidate historical sheets.
export function heldTablesValid(
  matches: RoundMatchWithPlayers[],
  field: Registration[],
) {
  const contests = heldContests(matches, field);
  if (!contests) return false;
  const used = new Set<number>();
  for (const { tableNumber, playerOne, playerTwo } of contests) {
    if (
      used.has(tableNumber) ||
      [playerOne, playerTwo].some(
        (player) =>
          player.fixedTable !== undefined && player.fixedTable !== tableNumber,
      )
    )
      return false;
    used.add(tableNumber);
  }
  return true;
}

// Even automatic awards lock physical tables. Breaking a Swiss pairing
// or rewinding a round has separate rules for removing those awards.
export function tableHasResult(match: Doc<"tournamentMatches">) {
  return (
    match.matchStatus !== "upcoming" ||
    match.currentResultRevisionId !== undefined ||
    match.currentResultKind !== undefined
  );
}

// Also used after inserting a manual pairing. Its caller owns the one
// pairingRevision increment for the entire edit, including displaced tables.
export async function seatHeldRound(
  ctx: MutationCtx,
  round: Doc<"tournamentRounds">,
) {
  const contests = heldContests(
    await roundMatchesWithPlayers(ctx, round._id),
    await participantRegistrations(ctx, round.tournamentId),
  );
  if (!contests)
    throw userError("Check the held pairings before changing tables.");
  const tables = planTables(contests, round.startingTable);
  let changed = false;
  for (const [index, { match }] of contests.entries()) {
    if (tables[index] === match.tableNumber) continue;
    if (tableHasResult(match)) {
      throw userError(
        `A match with a recorded result cannot move. Check the pairing and change or clear the request in Registrations, or set it after release for future rounds.`,
      );
    }
    await ctx.db.patch("tournamentMatches", match._id, {
      tableNumber: tables[index],
      updatedAt: Date.now(),
    });
    changed = true;
  }
  return changed;
}

export function canSetFixedTable(
  tournament: Doc<"tournaments">,
  registration: Registration,
) {
  return (
    tournament.format !== "registration only" &&
    tournament.lifecycle !== "completed" &&
    tournament.lifecycle !== "cancelled" &&
    registration.entryStatus === "confirmed" &&
    registration.participationStatus === "active"
  );
}

export async function setFixedTable(
  ctx: MutationCtx,
  tournament: Doc<"tournaments">,
  registration: Registration,
  args: { table: number | null; expectedTable: number | null },
) {
  requireCompetition(tournament);
  if (
    !canSetFixedTable(tournament, registration) &&
    !(args.table === null && registration.fixedTable !== undefined)
  )
    throw userError("This registration can no longer change tables.");
  if ((registration.fixedTable ?? null) !== args.expectedTable)
    throw userError(
      "The fixed table changed. Reopen the player and review it.",
    );
  if (args.table !== null) requireTableNumber(args.table);
  if (args.table !== args.expectedTable) {
    // updatedAt participates in the player drop token. A staff-only request
    // has its own stale-write check and must not invalidate that token.
    await ctx.db.patch("tournamentRegistrations", registration._id, {
      fixedTable: args.table ?? undefined,
    });
  }
  // Staff can erase a private request even after cancellation or completion.
  // No historical match, result or sheet changes as part of that removal.
  if (tournament.lifecycle !== "in_progress") return false;
  const phase = await currentPhaseOrNull(ctx, tournament._id);
  if (!phase?.phaseCurrentRound) return false;
  const round = await requireRound(ctx, phase.phaseCurrentRound);
  if (round.roundStatus !== "in_progress" || isPairingsVisibleToPlayers(round))
    return false;
  if (!(await seatHeldRound(ctx, round))) return false;
  await ctx.db.patch("tournamentRounds", round._id, {
    pairingRevision: (round.pairingRevision ?? 0) + 1,
  });
  return true;
}
