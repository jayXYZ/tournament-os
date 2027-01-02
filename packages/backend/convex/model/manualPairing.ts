import {
  LAST_TABLE,
  requireTableNumber,
  seatHeldRound,
  tableHasResult,
} from "./fixedTables";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import {
  auditMatchPlayerRefs,
  auditPlayerRef,
  logAuditEvent,
} from "./auditLog";
import { userError } from "./errors";
import {
  deleteResultRevisionsForMatch,
  materializeAwardedByeMatch,
} from "./matchResults";
import {
  MatchTallies,
  matchHasEnteredResult,
  recordMatchChange,
} from "./matchTally";
import { insertPairedMatch } from "./pairing";
import { SWISS_FORMAT, requirePhase } from "./phases";
import { activeRegistrations } from "./registrations";
import { tablesInUseByOthers } from "./startingTable";
import {
  isPairingsVisibleToPlayers,
  matchPlayers,
  playerMatchInRound,
  requireCompetition,
  requireRound,
  roundMatches,
  roundMatchesWithPlayers,
  tableRegistrations,
} from "./tournaments";

// Organizer pairing edits: breaking a generated pairing and re-pairing the
// freed players by hand (against each other or as a Bye). Only possible in
// the window where pairings are still organizer-only — once a round's
// pairings are published to players they are the round's record, and the
// only way back is a Rewind (CONTEXT.md "Rewind"). Bracket opponents
// are structural (seeds and seat winners, CONTEXT.md "Bracket"), so only
// the physical table of a held match can change.

export const PAIRINGS_LOCKED_AFTER_PUBLISH =
  "Pairings can no longer be edited after they are published to players";
const PAIRINGS_EDITABLE_ONLY_IN_ACTIVE_ROUND =
  "Pairings can only be edited in the current active round";
const BRACKET_PAIRINGS_NOT_EDITABLE =
  "Bracket pairings are set by seeding and cannot be edited";
const MATCH_HAS_RECORDED_RESULT =
  "A pairing with a recorded result cannot be broken";
const PLAYER_ALREADY_PAIRED = "Player is already paired in this round";
const PLAYER_NOT_ACTIVE = "Player is not active in this tournament";

// A held bracket allows physical table changes only. The Swiss gate below
// additionally protects every edit to opponents or seats.
async function requireHeldRound(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
  round: Doc<"tournamentRounds">,
) {
  requireCompetition(tournament);
  const phase = await requirePhase(ctx, round.tournamentPhaseId);
  if (isPairingsVisibleToPlayers(round)) {
    throw userError(PAIRINGS_LOCKED_AFTER_PUBLISH);
  }
  if (
    tournament.lifecycle !== "in_progress" ||
    round.tournamentId !== tournament._id ||
    phase.tournamentId !== tournament._id ||
    round.roundStatus !== "in_progress" ||
    phase.phaseCurrentRound !== round._id
  ) {
    throw userError(PAIRINGS_EDITABLE_ONLY_IN_ACTIVE_ROUND);
  }
  return phase;
}

async function requireEditablePairings(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
  round: Doc<"tournamentRounds">,
) {
  const phase = await requireHeldRound(ctx, tournament, round);
  if (phase.phaseType !== SWISS_FORMAT) {
    throw userError(BRACKET_PAIRINGS_NOT_EDITABLE);
  }
  return phase;
}

// Let the organizer board flag superseded paper without subscribing to
// every match of every round previously printed in this workspace.
async function markPairingsEdited(
  ctx: MutationCtx,
  round: Doc<"tournamentRounds">,
) {
  await ctx.db.patch("tournamentRounds", round._id, {
    pairingRevision: (round.pairingRevision ?? 0) + 1,
  });
}

// Deletes one pairing — match, pairing rows, and result revisions — freeing
// its players for manual re-pairing. Automatic results are deleted with it
// (same rule as Rewind, model/tournaments.ts roundHasRecordedResult): a
// Bye's award exists only because the pairing did, and a Concession's drop
// survives the break. An entered result refuses the break instead — nothing
// anyone reported is ever destroyed by a pairing edit.
export async function breakPairing(
  ctx: MutationCtx,
  args: {
    tournament: Doc<"tournaments">;
    user: Doc<"users">;
    match: Doc<"tournamentMatches">;
  },
): Promise<Id<"tournamentRounds">> {
  const { tournament, user, match } = args;
  const round = await requireRound(ctx, match.tournamentRoundId);
  await requireEditablePairings(ctx, tournament, round);
  if (matchHasEnteredResult(match)) {
    throw userError(MATCH_HAS_RECORDED_RESULT);
  }

  const players = await matchPlayers(ctx, match._id);
  for (const player of players) {
    await ctx.db.delete("tournamentMatchPlayers", player._id);
  }
  await deleteResultRevisionsForMatch(ctx, match._id);
  await recordMatchChange(ctx, match, null);
  await ctx.db.delete("tournamentMatches", match._id);

  await markPairingsEdited(ctx, round);
  await logAuditEvent(ctx, {
    tournamentId: tournament._id,
    actor: user,
    actorRole: "organizer",
    event: {
      type: "pairing_broken",
      roundId: round._id,
      roundNumber: round.roundNumber,
      tableNumber: match.tableNumber ?? null,
      players: await auditMatchPlayerRefs(ctx, match, players),
      wasBye: players.some((player) => player.isBye),
    },
  });
  return round._id;
}

// Pairs two currently unpaired active players against each other at the
// round's next free table. Rematch avoidance deliberately does not apply:
// the organizer is overriding the pairing engine, and the pairing they chose
// is the pairing they get.
export async function pairPlayersManually(
  ctx: MutationCtx,
  args: {
    tournament: Doc<"tournaments">;
    user: Doc<"users">;
    round: Doc<"tournamentRounds">;
    playerOneRegistrationId: Id<"tournamentRegistrations">;
    playerTwoRegistrationId: Id<"tournamentRegistrations">;
  },
): Promise<Id<"tournamentMatches">> {
  const { tournament, user, round } = args;
  if (args.playerOneRegistrationId === args.playerTwoRegistrationId) {
    throw userError("A player cannot be paired against themself");
  }
  const phase = await requireEditablePairings(ctx, tournament, round);
  const playerOne = await requireUnpairedActivePlayer(
    ctx,
    tournament,
    round,
    args.playerOneRegistrationId,
  );
  const playerTwo = await requireUnpairedActivePlayer(
    ctx,
    tournament,
    round,
    args.playerTwoRegistrationId,
  );

  const fixed = playerOne.fixedTable ?? playerTwo.fixedTable;
  const tableNumber =
    fixed ?? (await nextFreeTableNumber(ctx, tournament, round));
  const tallies = new MatchTallies(round._id);
  const matchId = await insertPairedMatch(ctx, {
    slice: nextSlice(round),
    tallies,
    tournament,
    phase,
    roundId: round._id,
    playerOne,
    playerTwo,
    tableNumber,
    now: Date.now(),
  });
  await tallies.apply(ctx);
  if (fixed !== undefined) {
    // Resolve any other occupant of the requested table in this transaction.
    await seatHeldRound(ctx, round);
  } else {
    await ctx.db.patch("tournamentRounds", round._id, {
      nextManualTable: tableNumber + 1,
    });
  }
  await markPairingsEdited(ctx, round);
  await logAuditEvent(ctx, {
    tournamentId: tournament._id,
    actor: user,
    actorRole: "organizer",
    event: {
      type: "pairing_created",
      roundId: round._id,
      roundNumber: round.roundNumber,
      tableNumber,
      players: [auditPlayerRef(playerOne), auditPlayerRef(playerTwo)],
      isBye: false,
    },
  });
  return matchId;
}

// Awards a currently unpaired active player the round's Bye. The automatic
// assignment rule (lowest-ranked player without one, CONTEXT.md "Bye") does
// not constrain the organizer: a manual bye goes to whoever they choose,
// even a player who already had one.
export async function assignByeManually(
  ctx: MutationCtx,
  args: {
    tournament: Doc<"tournaments">;
    user: Doc<"users">;
    round: Doc<"tournamentRounds">;
    registrationId: Id<"tournamentRegistrations">;
  },
): Promise<Id<"tournamentMatches">> {
  const { tournament, user, round } = args;
  const phase = await requireEditablePairings(ctx, tournament, round);
  const registration = await requireUnpairedActivePlayer(
    ctx,
    tournament,
    round,
    args.registrationId,
  );

  const tallies = new MatchTallies(round._id);
  const matchId = await materializeAwardedByeMatch(ctx, {
    slice: nextSlice(round),
    tallies,
    tournament,
    phase,
    roundId: round._id,
    registration,
    now: Date.now(),
  });
  await tallies.apply(ctx);
  await markPairingsEdited(ctx, round);
  await logAuditEvent(ctx, {
    tournamentId: tournament._id,
    actor: user,
    actorRole: "organizer",
    event: {
      type: "pairing_created",
      roundId: round._id,
      roundNumber: round.roundNumber,
      tableNumber: null,
      players: [auditPlayerRef(registration)],
      isBye: true,
    },
  });
  return matchId;
}

// Each edit advances the revision, so hand-made pairings go around the slices
// and none of them grows much larger than the rest.
function nextSlice(round: Doc<"tournamentRounds">) {
  return (round.pairingRevision ?? 0) % round.matchSlices;
}

// The active players holding no pairing in the round — the pool manual
// pairing draws from, and the set that must be empty before pairings can be
// published (model/progression.ts). Derived from the round's pairing rows so
// it can never disagree with what the pairings list shows.
export async function unpairedActiveRegistrations(
  ctx: QueryCtx,
  tournamentId: Id<"tournaments">,
  roundId: Id<"tournamentRounds">,
): Promise<Doc<"tournamentRegistrations">[]> {
  const matchesWithPlayers = await roundMatchesWithPlayers(ctx, roundId);
  const registrations = await activeRegistrations(ctx, tournamentId);
  return filterUnpaired(registrations, matchesWithPlayers, roundId);
}

// The filter behind unpairedActiveRegistrations, split out so
// analyzeProgression can reuse the rows it already loaded.
export function filterUnpaired(
  registrations: Doc<"tournamentRegistrations">[],
  matchesWithPlayers: readonly {
    players: readonly Pick<Doc<"tournamentMatchPlayers">, "playerId">[];
  }[],
  roundId: Id<"tournamentRounds">,
): Doc<"tournamentRegistrations">[] {
  const pairedIds = new Set<Id<"tournamentRegistrations">>();
  for (const { players } of matchesWithPlayers) {
    for (const player of players) {
      pairedIds.add(player.playerId);
    }
  }
  return registrations.filter(
    (registration) =>
      !pairedIds.has(registration._id) &&
      !registration.lateEntry?.roundIds.includes(roundId),
  );
}

async function requireUnpairedActivePlayer(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
  round: Doc<"tournamentRounds">,
  registrationId: Id<"tournamentRegistrations">,
): Promise<Doc<"tournamentRegistrations">> {
  const registration = await ctx.db.get(
    "tournamentRegistrations",
    registrationId,
  );
  if (
    !registration ||
    registration.tournamentId !== tournament._id ||
    registration.entryStatus !== "confirmed" ||
    registration.participationStatus !== "active"
  ) {
    throw userError(PLAYER_NOT_ACTIVE);
  }
  if (registration.lateEntry?.roundIds.includes(round._id)) {
    throw userError("This player missed this round.");
  }
  if (await playerMatchInRound(ctx, registration._id, round._id)) {
    throw userError(PLAYER_ALREADY_PAIRED);
  }
  return registration;
}

// Start after the ordinary Swiss draw, skipping occupied numbers. A high
// fixed table must not push unrelated manual pairings out of the hall. The
// number after the draw is often another convention event's first table.
async function nextFreeTableNumber(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
  round: Doc<"tournamentRounds">,
): Promise<number> {
  const matches = await roundMatches(ctx, round._id);
  const used = new Set(matches.map((match) => match.tableNumber));
  const others = round.automaticTables
    ? await tablesInUseByOthers(ctx, tournament)
    : [];
  if (!others)
    throw userError(
      "Too many events are running to find a free table. Mark finished convention events complete, then pair these players again.",
    );
  for (const { from, to } of others)
    for (let table = from; table <= to; table++) used.add(table);
  const start = round.startingTable ?? 1;
  let next = round.nextManualTable ?? start;
  while (used.has(next)) next++;
  // Near 9999 a break can leave the only available table behind the cursor.
  if (next > LAST_TABLE) {
    next = start;
    while (used.has(next)) next++;
    if (next > LAST_TABLE)
      throw userError(
        "No free tables through 9999. Move a held match to free a table in the round’s range.",
      );
  }
  return next;
}

// Move a whole contest, never its individual seats. Pin both occupants and
// the sheet the organizer reviewed, including the absence of a destination.
export async function changeTable(
  ctx: MutationCtx,
  args: {
    tournament: Doc<"tournaments">;
    user: Doc<"users">;
    round: Doc<"tournamentRounds">;
    matchId: Id<"tournamentMatches">;
    from: number;
    to: number;
    expectedOccupant: Id<"tournamentMatches"> | null;
    expectedRevision: number;
  },
) {
  const { tournament, round, from, to } = args;
  await requireHeldRound(ctx, tournament, round);
  requireTableNumber(from);
  requireTableNumber(to);
  if (from === to) throw userError("Choose a different destination table.");

  const at = (table: number) =>
    ctx.db
      .query("tournamentMatches")
      .withIndex("by_tournamentRoundId_and_tableNumber", (q) =>
        q.eq("tournamentRoundId", round._id).eq("tableNumber", table),
      )
      .unique();
  const [source, destination] = await Promise.all([at(from), at(to)]);
  if (
    (round.pairingRevision ?? 0) !== args.expectedRevision ||
    source?._id !== args.matchId ||
    (destination?._id ?? null) !== args.expectedOccupant
  )
    throw userError(
      "Pairings changed. Review both tables before trying again.",
    );

  const now = Date.now();
  async function move(match: Doc<"tournamentMatches">, tableNumber: number) {
    if (
      match.tournamentId !== tournament._id ||
      match.tournamentPhaseId !== round.tournamentPhaseId
    )
      throw userError("Choose two tables in this round.");
    if (tableHasResult(match))
      throw userError(
        `Table ${match.tableNumber} has a result or award. Only unscored matches can move.`,
      );
    const players = await tableRegistrations(
      ctx,
      match,
      await matchPlayers(ctx, match._id),
    );
    if (players.some((p) => p.fixedTable !== undefined))
      throw userError(
        `Table ${match.tableNumber} is fixed. Review the request in Registrations before moving this match.`,
      );
    await ctx.db.patch("tournamentMatches", match._id, {
      tableNumber,
      updatedAt: now,
    });
  }
  await move(source, to);
  if (destination) await move(destination, from);
  await markPairingsEdited(ctx, round);
  await logAuditEvent(ctx, {
    tournamentId: tournament._id,
    actor: args.user,
    actorRole: "organizer",
    event: {
      type: "table_changed",
      roundId: round._id,
      roundNumber: round.roundNumber,
      matchId: source._id,
      from,
      to,
      swappedMatchId: destination?._id ?? null,
    },
  });
}
