import { STANDINGS_PER_CHUNK } from "@paper-pairings/shared/standings";
import type { WithoutSystemFields } from "convex/server";

import { internal } from "../_generated/api";
import { seatsTaken } from "./seats";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import {
  CLEANUP_BATCH_SIZE,
  DATABASE_IO_BATCH_SIZE,
  mapAsyncInBatches,
} from "./batching";
import {
  latestCompletedRound,
  MAX_ROUNDS,
  phasesInOrder,
  previousTournamentRound,
  requirePhase,
  roundNumberInPhase,
} from "./phases";
import {
  MAX_TOURNAMENT_PLAYERS,
  disqualifiedRegistrations,
  organizerRoundEntries,
  participantRegistrations,
} from "./registrations";
import { playerSeatHistory, roundMatchesWithPlayers } from "./tournaments";

export type RoundMatchWithPlayers = Awaited<
  ReturnType<typeof roundMatchesWithPlayers>
>[number];

export const MATCH_WIN_POINTS = 3;
export const MATCH_DRAW_POINTS = 1;
export const BYE_MATCH_POINTS = 3;

export type MatchResultInput = {
  playerOneGameWins: number;
  playerTwoGameWins: number;
  draws?: number;
};

type Ratio = { numerator: bigint; denominator: bigint };

export type StandingComparable = {
  // Transient only. Persist the resulting rank and the display percentages.
  exact?: { omw: Ratio; gwp: Ratio; ogw: Ratio };
  matchPoints: number;
  opponentMatchWinPct: number;
  gameWinPct: number;
  opponentGameWinPct: number;
  // Seed-derived per-player random (see model/random.ts) breaking residual
  // perfect ties; the registration id is the absolute final order so two
  // colliding hashes still compare deterministically.
  tiebreakRandom: number;
  tiebreakId: string;
};

export type PlayerStats = {
  registration: Doc<"tournamentRegistrations">;
  matchPoints: number;
  matchWins: number;
  matchLosses: number;
  matchDraws: number;
  gameWins: number;
  gameLosses: number;
  gameDraws: number;
  opponentIds: Id<"tournamentRegistrations">[];
  // Bye totals kept separately so the percentages this player feeds into
  // opponents' tiebreakers can exclude their byes (MTR Appendix C), while
  // their own game-win percentage keeps them.
  byeCount: number;
  byeGameWins: number;
  missedRoundCount: number;
  tiebreakRandom: number;
};

type PlayoffStandingStatus = "not_started" | "active" | "eliminated" | "cut";

type RankedPlayerStats = {
  playerStats: PlayerStats;
  playoffStatus: PlayoffStandingStatus;
  eliminatedInRoundNumber?: number;
  outsideBracketRank?: number;
};

function compareRatio(left: Ratio, right: Ratio) {
  const difference =
    left.numerator * right.denominator - right.numerator * left.denominator;
  return difference < 0n ? -1 : difference > 0n ? 1 : 0;
}

export function compareStandingRows(
  left: StandingComparable,
  right: StandingComparable,
) {
  return (
    right.matchPoints - left.matchPoints ||
    (left.exact && right.exact
      ? compareRatio(right.exact.omw, left.exact.omw) ||
        compareRatio(right.exact.gwp, left.exact.gwp) ||
        compareRatio(right.exact.ogw, left.exact.ogw)
      : right.opponentMatchWinPct - left.opponentMatchWinPct ||
        right.gameWinPct - left.gameWinPct ||
        right.opponentGameWinPct - left.opponentGameWinPct) ||
    right.tiebreakRandom - left.tiebreakRandom ||
    left.tiebreakId.localeCompare(right.tiebreakId)
  );
}

export function matchPointsForResult(result: MatchResultInput) {
  if (result.playerOneGameWins > result.playerTwoGameWins) {
    return [MATCH_WIN_POINTS, 0] as const;
  }

  if (result.playerTwoGameWins > result.playerOneGameWins) {
    return [0, MATCH_WIN_POINTS] as const;
  }

  return [MATCH_DRAW_POINTS, MATCH_DRAW_POINTS] as const;
}

// Standings are written as whole snapshots and read only through the round's
// standingsId. Replacing one inserts the new rows and moves the pointer in one
// transaction, so nobody ever reads half a table, and the old rows are deleted
// afterwards in scheduled batches. Inserts are also the cheap half: patching
// or deleting a stored row costs one of a transaction's 4,096 queries, and a
// full field's rows are half of that.
type SnapshotOf = Pick<Doc<"tournamentRounds">, "standingsId">;

// A round's standings rows in rank order (the index sorts by rank). Empty
// while the round has none, as when it is in progress or was reopened.
export async function standingsInRankOrder(ctx: QueryCtx, round: SnapshotOf) {
  const snapshotId = round.standingsId;
  if (!snapshotId) return [];
  return await ctx.db
    .query("roundStandings")
    .withIndex("by_snapshotId_and_rank", (q) => q.eq("snapshotId", snapshotId))
    .take(MAX_TOURNAMENT_PLAYERS);
}

// One player's row in the round's standings.
export async function standingFor(
  ctx: QueryCtx,
  round: SnapshotOf,
  playerId: Id<"tournamentRegistrations">,
) {
  const snapshotId = round.standingsId;
  if (!snapshotId) return null;
  return await ctx.db
    .query("roundStandings")
    .withIndex("by_snapshotId_and_playerId", (q) =>
      q.eq("snapshotId", snapshotId).eq("playerId", playerId),
    )
    .unique();
}

export type StandingHistory = Doc<"standingsHistories">["players"][number];

const HISTORY_CHUNK = 128;

// All of them: a snapshot never has more players than an event can hold.
export function historyChunks(
  ctx: QueryCtx,
  snapshotId: Id<"standingsSnapshots">,
) {
  return ctx.db
    .query("standingsHistories")
    .withIndex("by_snapshotId", (q) => q.eq("snapshotId", snapshotId))
    .take(MAX_TOURNAMENT_PLAYERS / HISTORY_CHUNK);
}

// What every player had done through the round, for folding the next one.
export async function standingsHistory(ctx: QueryCtx, round: SnapshotOf) {
  const chunks = round.standingsId
    ? await historyChunks(ctx, round.standingsId)
    : [];
  return new Map(
    chunks.flatMap(({ players }) =>
      players.map((player) => [player.playerId, player] as const),
    ),
  );
}

type NewStanding = Omit<
  WithoutSystemFields<Doc<"roundStandings">>,
  "snapshotId"
>;

// A stored row's values, to write again in the next snapshot.
export function standingFields({
  _id,
  _creationTime,
  snapshotId: _retired,
  ...row
}: Doc<"roundStandings">): NewStanding {
  return row;
}

// Makes these rows the round's standings. `history` carries the players'
// totals, or "keep" when only places and stamps changed.
export async function writeSnapshot(
  ctx: MutationCtx,
  round: Doc<"tournamentRounds">,
  rows: NewStanding[],
  history: StandingHistory[] | "keep",
) {
  const snapshotId = await ctx.db.insert("standingsSnapshots", {
    tournamentId: round.tournamentId,
    tournamentRoundId: round._id,
    readKey: crypto.randomUUID(),
  });
  await mapAsyncInBatches(rows, DATABASE_IO_BATCH_SIZE, (row) =>
    ctx.db.insert("roundStandings", { ...row, snapshotId }),
  );
  if (history !== "keep") {
    for (let i = 0; i < history.length; i += HISTORY_CHUNK)
      await ctx.db.insert("standingsHistories", {
        snapshotId,
        players: history.slice(i, i + HISTORY_CHUNK),
      });
  } else if (round.standingsId) {
    for (const chunk of await historyChunks(ctx, round.standingsId))
      await ctx.db.patch("standingsHistories", chunk._id, { snapshotId });
  }
  await retireSnapshot(ctx, round);
  await ctx.db.patch("tournamentRounds", round._id, {
    standingsId: snapshotId,
    standingsCount: rows.length,
  });
}

async function retireSnapshot(ctx: MutationCtx, round: SnapshotOf) {
  if (round.standingsId)
    await ctx.scheduler.runAfter(
      0,
      internal.tournaments.rounds.drainStandings,
      { snapshotId: round.standingsId },
    );
}

// Deletes a retired snapshot a batch at a time, its own document last.
export async function drainStandings(
  ctx: MutationCtx,
  { snapshotId }: { snapshotId: Id<"standingsSnapshots"> },
) {
  const rows = await ctx.db
    .query("roundStandings")
    .withIndex("by_snapshotId_and_rank", (q) => q.eq("snapshotId", snapshotId))
    .take(CLEANUP_BATCH_SIZE);
  await mapAsyncInBatches(rows, DATABASE_IO_BATCH_SIZE, (row) =>
    ctx.db.delete("roundStandings", row._id),
  );
  if (rows.length === CLEANUP_BATCH_SIZE) {
    await ctx.scheduler.runAfter(
      0,
      internal.tournaments.rounds.drainStandings,
      { snapshotId },
    );
    return;
  }
  for (const chunk of await historyChunks(ctx, snapshotId))
    await ctx.db.delete("standingsHistories", chunk._id);
  // Deleting the tournament can get here first.
  if (await ctx.db.get("standingsSnapshots", snapshotId))
    await ctx.db.delete("standingsSnapshots", snapshotId);
}

export type StandingStamps = Pick<
  Doc<"tournamentRegistrations">,
  "participationStatus" | "playerName"
>;

// Only a disqualification marks a standings row. Every other status lives on
// the registration alone.
function disqualifiedMark({
  participationStatus,
}: Pick<StandingStamps, "participationStatus">) {
  return participationStatus === "disqualified" ? true : undefined;
}

// Restamps a round's names and disqualifications and puts every disqualified
// row after the ranked ones, each group keeping its existing order. Writes
// nothing when the rows already read that way. `standings` must be the round's
// rows in rank order.
async function restackStandings(
  ctx: MutationCtx,
  round: Doc<"tournamentRounds">,
  standings: Doc<"roundStandings">[],
  stampsFor: (
    standing: Doc<"roundStandings">,
  ) => Pick<Doc<"roundStandings">, "disqualified" | "playerName">,
) {
  const ranked: typeof standings = [];
  const tail: typeof standings = [];
  for (const standing of standings) {
    (stampsFor(standing).disqualified ? tail : ranked).push(standing);
  }
  const now = Date.now();
  let changed = false;
  const rows = [...ranked, ...tail].map((standing, index) => {
    const { disqualified, playerName } = stampsFor(standing);
    changed ||=
      standing.rank !== index + 1 ||
      standing.sortKey !== index + 1 ||
      standing.playerName !== playerName ||
      standing.disqualified !== disqualified;
    return {
      ...standingFields(standing),
      rank: index + 1,
      sortKey: index + 1,
      playerName,
      disqualified,
      updatedAt: now,
    };
  });
  if (changed) await writeSnapshot(ctx, round, rows, "keep");
}

// Takes a just-disqualified player out of the places in the standings every
// player reads: in the tournament's latest completed round their row moves
// to the tail, marked disqualified, and every lower-ranked player moves
// up one place without recalculating tiebreakers.
// Called only by setRegistrationState (model/participation.ts). A tournament
// with no completed round has no standings to restack.
export async function moveDisqualifiedToStandingsTail(
  ctx: MutationCtx,
  tournamentId: Id<"tournaments">,
  registrationId: Id<"tournamentRegistrations">,
) {
  // Historical standings printouts also omit the player. Invalidate
  // their approval markers without changing the pairing sheet revisions.
  for (const phase of await phasesInOrder(ctx, tournamentId)) {
    const rounds = await ctx.db
      .query("tournamentRounds")
      .withIndex("by_tournamentPhaseId_and_roundNumber", (q) =>
        q.eq("tournamentPhaseId", phase._id),
      )
      .take(MAX_ROUNDS);
    for (const round of rounds) {
      if (round.roundStatus === "completed")
        await ctx.db.patch("tournamentRounds", round._id, {
          updatedAt: Math.max(round.updatedAt + 1, Date.now()),
        });
    }
  }
  const latestRound = await latestCompletedRound(ctx, tournamentId);
  if (!latestRound) {
    return;
  }
  await restackStandings(
    ctx,
    latestRound,
    await standingsInRankOrder(ctx, latestRound),
    (standing) =>
      standing.playerId === registrationId
        ? { disqualified: true, playerName: standing.playerName }
        : standing,
  );
}

// Historic snapshots predate any later disqualifications. Staff can
// select any round, so use live statuses and close the gaps for those reads.
export function rankedRows<
  T extends { playerId: Id<"tournamentRegistrations">; rank: number },
>(rows: T[], excluded: (id: T["playerId"]) => boolean) {
  return rows
    .filter((row) => !excluded(row.playerId))
    .map((row, index) => ({ ...row, rank: index + 1 }));
}

// A round records who advanced. Only the completed event's final winner
// is a champion. Closing early can leave multiple players advancing.
export async function standingsForDisplay(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
  round: Doc<"tournamentRounds">,
) {
  const rows = await standingsInRankOrder(ctx, round);
  return displayRows(ctx, tournament, round, rows);
}

// The table staff read, or one chunk of it by rank. Historic snapshots
// predate any later disqualification, so live statuses leave those players
// out and close their gaps. A chunk reads its own entries and the disqualified
// ones alone, so a full field's table loads in parts that change separately.
export async function staffStandings(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
  round: Doc<"tournamentRounds">,
  chunk?: number,
) {
  const snapshotId = round.standingsId;
  if (!snapshotId) return [];
  const whole = chunk === undefined;
  if (!whole && !(Number.isInteger(chunk) && chunk >= 0)) return [];
  const first = (chunk ?? 0) * STANDINGS_PER_CHUNK + 1;
  const last = whole ? MAX_TOURNAMENT_PLAYERS : first + STANDINGS_PER_CHUNK - 1;
  const [stored, disqualified, entries] = await Promise.all([
    ctx.db
      .query("roundStandings")
      .withIndex("by_snapshotId_and_rank", (q) =>
        q.eq("snapshotId", snapshotId).gte("rank", first).lte("rank", last),
      )
      .take(last - first + 1),
    disqualifiedRegistrations(ctx, tournament._id),
    // The whole table needs the whole field, and one range reads it.
    whole ? organizerRoundEntries(ctx, tournament._id) : null,
  ]);
  const removed = (
    await mapAsyncInBatches(disqualified, DATABASE_IO_BATCH_SIZE, (entry) =>
      standingFor(ctx, round, entry._id),
    )
  ).flatMap((row) => (row ? [row.rank] : []));
  const rows = await mapAsyncInBatches(
    await displayRows(ctx, tournament, round, stored),
    DATABASE_IO_BATCH_SIZE,
    async (row) => ({
      standing: {
        ...row,
        rank: row.rank - removed.filter((rank) => rank < row.rank).length,
      },
      entry: entries
        ? (entries.get(row.playerId) ?? null)
        : await ctx.db.get("tournamentRegistrations", row.playerId),
    }),
  );
  return rows.filter(
    ({ entry }) => entry?.participationStatus !== "disqualified",
  );
}

// A disqualified player keeps a row at the tail but no place in the table.
export function holdsPlace(row: Pick<Doc<"roundStandings">, "disqualified">) {
  return !row.disqualified;
}

export async function displayRows(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
  round: Doc<"tournamentRounds">,
  standings: Doc<"roundStandings">[],
) {
  const rows = standings.filter(holdsPlace);
  if (
    tournament.lifecycle !== "completed" ||
    rows[0]?.playoffStatus !== "active"
  ) {
    return rows;
  }
  const phase = await requirePhase(ctx, round.tournamentPhaseId);
  if (phase.phaseCurrentRound !== round._id) return rows;
  const playedFinal =
    (await roundNumberInPhase(ctx, round)) === phase.phaseTotalRounds;
  return rows.map((row) => {
    if (row.playoffStatus !== "active") return row;
    const playoffStatus =
      playedFinal && row.rank === 1 ? ("champion" as const) : null;
    return { ...row, playoffStatus };
  });
}

export type DisplayStanding = Awaited<
  ReturnType<typeof standingsForDisplay>
>[number];

// Only the latest completed standings follow name changes, disqualifications
// and late entries. On rewind, give the promoted round the ones it missed in
// the same transaction. It otherwise reads as it did when it ended. Pairing
// names remain historical.
export async function invalidateReopenedStandings(
  ctx: MutationCtx,
  tournament: Doc<"tournaments">,
  round: Doc<"tournamentRounds">,
  stamps: ReadonlyMap<Id<"tournamentRegistrations">, StandingStamps>,
) {
  await retireSnapshot(ctx, round);
  await ctx.db.patch("tournamentRounds", round._id, {
    standingsId: undefined,
    standingsCount: undefined,
  });
  const promoted = await previousTournamentRound(ctx, round);
  if (!promoted) {
    return;
  }
  if (!promoted.standingsCount) {
    return;
  }
  // A late admission updated the then-latest snapshot only. If this one
  // predates it, rank the enlarged field before exposing it again. The
  // confirmed field only grows during play because drops keep their seats.
  if (promoted.standingsCount < (await seatsTaken(ctx, tournament._id))) {
    const phase = await requirePhase(ctx, promoted.tournamentPhaseId);
    if (phase.phaseOrder === 1 && phase.phaseType === "swiss") {
      await refreshSwissStandings(ctx, tournament, phase, promoted);
      return;
    }
  }
  const standings = await standingsInRankOrder(ctx, promoted);
  await restackStandings(ctx, promoted, standings, (row) => {
    const registration = stamps.get(row.playerId);
    if (!registration) throw new Error("Standing missing its registration");
    return {
      playerName: registration.playerName,
      disqualified: disqualifiedMark(registration),
    };
  });
}

// Invalidate standings previews only. Pairing sheets and slips keep
// their own revision even when a late player changes the rankings.
export async function refreshSwissStandings(
  ctx: MutationCtx,
  tournament: Doc<"tournaments">,
  phase: Doc<"tournamentPhases">,
  round: Doc<"tournamentRounds">,
) {
  await replaceStandingsForRound(ctx, tournament, phase, round);
  await ctx.db.patch("tournamentRounds", round._id, {
    updatedAt: Math.max(round.updatedAt + 1, Date.now()),
  });
}

// Rewrites the round's standings from cumulative stats through it, making it
// the tournament's latest completed round. The rows are a snapshot: later
// drops, reinstatements and cuts leave them alone. Return the bracket
// departures so the same transaction can update the registrations and facts.
export async function replaceStandingsForRound(
  ctx: MutationCtx,
  tournament: Doc<"tournaments">,
  phase: Doc<"tournamentPhases">,
  round: Doc<"tournamentRounds">,
  prefetchedMatches?: RoundMatchWithPlayers[],
) {
  // Carry an approval across a late admission. A rewind withdraws it.
  const approved = round.standingsRelease
    ? new Map(
        (await standingsInRankOrder(ctx, round)).map((row) => [
          row.playerId,
          row.released,
        ]),
      )
    : undefined;

  const matchesWithPlayers =
    prefetchedMatches ?? (await roundMatchesWithPlayers(ctx, round._id));
  // Both the totals and a bracket's placements build on the previous round.
  // A full field's rows are large, so read them once for the two.
  const previousRound = await roundBefore(ctx, round);
  const previousStandings = previousRound
    ? await standingsInRankOrder(ctx, previousRound)
    : [];
  const stats = await cumulativeStatsThroughRound(
    ctx,
    tournament,
    round,
    matchesWithPlayers,
    previousRound,
    previousStandings,
  );
  // Compute each exact key once, outside the sorting comparator.
  const keys = new Map<PlayerStats, StandingComparable>();
  const feeds: OpponentFeeds = new Map();
  for (const player of stats.values()) {
    keys.set(player, comparableFromStats(player, stats, feeds));
  }
  const ordered = rankedStatsForRound(
    stats,
    keys,
    phase,
    round,
    matchesWithPlayers,
    previousStandings,
  );
  // Keep the unplaced records for opponents' exact tiebreakers.
  const disqualified = ({ playerStats }: RankedPlayerStats) =>
    playerStats.registration.participationStatus === "disqualified";
  const ranked = [
    ...ordered.filter((entry) => !disqualified(entry)),
    ...ordered.filter(disqualified),
  ];
  const now = Date.now();

  const active: Doc<"tournamentRegistrations">[] = [];
  const dropped: Doc<"tournamentRegistrations">[] = [];
  const rows = ranked.map((entry, index): NewStanding => {
    const { playerStats, playoffStatus, eliminatedInRoundNumber } = entry;
    const comparable = keys.get(playerStats)!;
    const { registration } = playerStats;
    // Only the winners (including byes) advance. This also covers a
    // reinstatement after a walkover, a player absent at seeding and
    // both players in a double loss.
    if (playoffStatus !== "not_started" && playoffStatus !== "active") {
      if (registration.participationStatus === "active") {
        active.push(registration);
      } else if (registration.participationStatus === "dropped") {
        dropped.push(registration);
      }
    }
    return {
      released: approved?.get(registration._id),
      tournamentId: tournament._id,
      tournamentPhaseId: phase._id,
      tournamentRoundId: round._id,
      playerId: registration._id,
      playerName: registration.playerName,
      rank: index + 1,
      matchPoints: playerStats.matchPoints,
      matchWins: playerStats.matchWins,
      matchLosses: playerStats.matchLosses,
      matchDraws: playerStats.matchDraws,
      opponentMatchWinPct: comparable.opponentMatchWinPct,
      gameWinPct: comparable.gameWinPct,
      opponentGameWinPct: comparable.opponentGameWinPct,
      playoffStatus,
      eliminatedInRoundNumber,
      disqualified: disqualifiedMark(registration),
      sortKey: index + 1,
      updatedAt: now,
    };
  });
  await writeSnapshot(
    ctx,
    round,
    rows,
    ranked.map(({ playerStats }) => ({
      playerId: playerStats.registration._id,
      opponentIds: playerStats.opponentIds,
      gameWins: playerStats.gameWins,
      gameLosses: playerStats.gameLosses,
      gameDraws: playerStats.gameDraws,
      byeCount: playerStats.byeCount,
      byeGameWins: playerStats.byeGameWins,
    })),
  );
  return { active, dropped };
}

// The game-winner of a completed bracket match: a bye's lone player (a
// walkover — the departed seat-holder's scheduled opponent received the
// match as a Bye, see CONTEXT.md "Walkover"), otherwise whoever took more
// games. Participation status never factors in: a departed winner still won
// the match, a drop never revives the defeated opponent, and the next
// pairing walks the seat over (ADR 0001). Null for a double match loss (both
// players a No-Show, see CONTEXT.md): nobody won, so the seat pair advances
// no one. A draw is still impossible in a bracket — equal game wins with
// match points on the rows is corrupt state, not a double loss. The one
// reading of "who won this seat", shared by the round's standings and the
// next round's pairing (model/singleElimination.ts).
export function bracketMatchWinner({
  players,
}: Pick<
  RoundMatchWithPlayers,
  "players"
>): Doc<"tournamentMatchPlayers"> | null {
  if (players.length === 1 && players[0].isBye) {
    return players[0];
  }
  if (players.length !== 2) {
    throw new Error("Single-elimination matches require exactly two players");
  }
  const [first, second] = players;
  const firstWins = first.gameWins ?? 0;
  const secondWins = second.gameWins ?? 0;
  if (firstWins === secondWins) {
    if (first.matchPointsEarned === 0 && second.matchPointsEarned === 0) {
      return null;
    }
    throw new Error("Single-elimination matches must have a winner");
  }
  return firstWins > secondWins ? first : second;
}

function rankedStatsForRound(
  stats: Map<Id<"tournamentRegistrations">, PlayerStats>,
  keys: Map<PlayerStats, StandingComparable>,
  phase: Doc<"tournamentPhases">,
  round: Doc<"tournamentRounds">,
  matchesWithPlayers: RoundMatchWithPlayers[],
  previousStandings: Doc<"roundStandings">[],
): RankedPlayerStats[] {
  const comparePlayers = (left: PlayerStats, right: PlayerStats) =>
    compareStandingRows(keys.get(left)!, keys.get(right)!);
  // Swiss ranks all confirmed entrants, including drops with frozen records.
  // Cutoffs and bracket seeding separately skip inactive registrations.
  if (phase.phaseType !== "single_elimination") {
    return [...stats.values()].sort(comparePlayers).map((playerStats) => ({
      playerStats,
      playoffStatus: "not_started",
    }));
  }

  const previousByPlayer = new Map(
    previousStandings.map((standing) => [standing.playerId, standing]),
  );

  const currentParticipants = new Set<Id<"tournamentRegistrations">>();
  const currentAdvancers = new Set<Id<"tournamentRegistrations">>();
  for (const matchWithPlayers of matchesWithPlayers) {
    // A double match loss has no winner: both players are eliminated in this
    // round and nobody advances from the seat.
    const winner = bracketMatchWinner(matchWithPlayers);
    for (const player of matchWithPlayers.players) {
      currentParticipants.add(player.playerId);
    }
    if (winner !== null) {
      currentAdvancers.add(winner.playerId);
    }
  }

  const ranked = [...stats.values()].map((playerStats): RankedPlayerStats => {
    const playerId = playerStats.registration._id;
    if (currentAdvancers.has(playerId)) {
      return { playerStats, playoffStatus: "active" };
    }
    if (currentParticipants.has(playerId)) {
      return {
        playerStats,
        playoffStatus: "eliminated",
        eliminatedInRoundNumber: round.roundNumber,
      };
    }

    const previous = previousByPlayer.get(playerId);
    if (previous?.playoffStatus === "active") {
      // A seat-holder absent from the round was walked over at pairing (or
      // their seat pair emptied entirely): they keep the placement of the
      // seat they reached — this round.
      return {
        playerStats,
        playoffStatus: "eliminated",
        eliminatedInRoundNumber: round.roundNumber,
      };
    }
    if (previous?.eliminatedInRoundNumber !== undefined) {
      return {
        playerStats,
        playoffStatus: "eliminated",
        eliminatedInRoundNumber: previous.eliminatedInRoundNumber,
      };
    }
    // A cut has already stamped its non-qualifiers before the opener.
    // A player dropped before seeding without a cut gets their first stamp
    // only after these standings are written. Carry the distinction forward
    // from then on: neither player has a bracket round to their name.
    const missedCut =
      previous?.playoffStatus === "cut" ||
      (previous?.playoffStatus === "not_started" &&
        playerStats.registration.eliminatedByRoundId !== undefined);
    // Players outside the bracket keep their relative Swiss order behind
    // the qualifiers. Carry it forward even as their opponents' playoff
    // games change the cumulative percentages displayed beside them.
    return {
      playerStats,
      playoffStatus: missedCut ? "cut" : "eliminated",
      outsideBracketRank: previous?.rank,
    };
  });

  return ranked.sort((left, right) => {
    const advancementDifference =
      playoffAdvancement(right, round.roundNumber) -
      playoffAdvancement(left, round.roundNumber);
    return (
      advancementDifference ||
      (left.outsideBracketRank ?? 0) - (right.outsideBracketRank ?? 0) ||
      comparePlayers(left.playerStats, right.playerStats)
    );
  });
}

function playoffAdvancement(
  standing: RankedPlayerStats,
  currentRoundNumber: number,
) {
  if (standing.playoffStatus === "active") {
    return currentRoundNumber + 1;
  }
  return standing.eliminatedInRoundNumber ?? -1;
}

// Round numbers are global across phases, so round 1 is the tournament's
// very first round and every later round builds on the one before it.
async function roundBefore(ctx: QueryCtx, round: Doc<"tournamentRounds">) {
  return round.roundNumber > 1
    ? await previousTournamentRound(ctx, round)
    : null;
}

// Folds the previous round's cumulative standings forward with only the
// current round's results, so completing a round reads O(players + matches)
// documents instead of every match in the tournament's history.
async function cumulativeStatsThroughRound(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
  round: Doc<"tournamentRounds">,
  matchesWithPlayers: RoundMatchWithPlayers[],
  previousRound: Doc<"tournamentRounds"> | null,
  previousStandings: Doc<"roundStandings">[],
) {
  // Dropped players stay in the map so their records keep feeding their
  // former opponents' OMW%/OGW% (MTR Appendix C: a drop does not erase
  // a record); they also stay ranked, with their record frozen at the point
  // they stopped playing.
  const registrations = await participantRegistrations(ctx, tournament._id);
  const stats = new Map<Id<"tournamentRegistrations">, PlayerStats>(
    registrations.map((registration) => [
      registration._id,
      emptyStats(registration),
    ]),
  );

  if (round.roundNumber > 1) {
    const standingByPlayer = new Map(
      previousStandings.map((standing) => [standing.playerId, standing]),
    );
    const histories = previousRound
      ? await standingsHistory(ctx, previousRound)
      : new Map<Id<"tournamentRegistrations">, StandingHistory>();

    for (const registration of registrations) {
      const playerStats = stats.get(registration._id);
      if (!playerStats) {
        continue;
      }
      const standing = standingByPlayer.get(registration._id);
      const history = histories.get(registration._id);
      if (standing && history) {
        playerStats.matchPoints = standing.matchPoints;
        playerStats.matchWins = standing.matchWins;
        playerStats.matchLosses = standing.matchLosses;
        playerStats.matchDraws = standing.matchDraws;
        playerStats.gameWins = history.gameWins;
        playerStats.gameLosses = history.gameLosses;
        playerStats.gameDraws = history.gameDraws;
        playerStats.opponentIds = [...history.opponentIds];
        playerStats.byeCount = history.byeCount;
        playerStats.byeGameWins = history.byeGameWins;
        playerStats.missedRoundCount = Math.min(
          registration.lateEntry?.roundIds.length ?? 0,
          round.roundNumber - 1,
        );
      } else {
        // No row in the previous round: rebuild this player's totals from
        // match history.
        await accumulatePlayerHistory(
          ctx,
          tournament._id,
          playerStats,
          round.roundNumber - 1,
        );
      }
    }
  }

  for (const { match, players } of matchesWithPlayers) {
    if (match.matchStatus !== "completed") {
      continue;
    }
    for (const playerRow of players) {
      const playerStats = stats.get(playerRow.playerId);
      if (playerStats) {
        applyMatchPlayerRow(playerStats, playerRow);
      }
    }
  }

  for (const player of stats.values()) {
    if (player.registration.lateEntry?.roundIds.includes(round._id)) {
      applyMisses(player, 1);
    }
  }
  return stats;
}

function applyMisses(stats: PlayerStats, count: number) {
  stats.missedRoundCount += count;
  stats.matchLosses += count;
  stats.gameLosses +=
    count * (stats.registration.lateEntry?.gameLossesPerRound ?? 0);
}

// Full-history recompute for a single player. Round numbers are global across
// phases, so a plain number bounds history anywhere in the tournament. Used as
// the fallback for a player the previous round has no row for, and by tests as an
// oracle for the fold-forward path.
export async function accumulatePlayerHistory(
  ctx: QueryCtx,
  tournamentId: Id<"tournaments">,
  playerStats: PlayerStats,
  throughRoundNumber: number,
) {
  const missed = playerStats.registration.lateEntry?.roundIds.length ?? 0;
  applyMisses(playerStats, Math.min(missed, throughRoundNumber));
  // A snapshot predating this entry has no matches for this player.
  if (missed >= throughRoundNumber) return;
  const playerRows = await playerSeatHistory(
    ctx,
    tournamentId,
    playerStats.registration._id,
  );

  for (const { playerRow, match } of playerRows) {
    if (match.matchStatus !== "completed") {
      continue;
    }
    const round = await ctx.db.get("tournamentRounds", match.tournamentRoundId);
    if (!round || round.roundNumber > throughRoundNumber) {
      continue;
    }

    applyMatchPlayerRow(playerStats, playerRow);
  }
}

export async function recomputeStatsThroughRound(
  ctx: QueryCtx,
  tournamentId: Id<"tournaments">,
  throughRoundNumber: number,
) {
  const registrations = await participantRegistrations(ctx, tournamentId);
  const stats = new Map<Id<"tournamentRegistrations">, PlayerStats>(
    registrations.map((registration) => [
      registration._id,
      emptyStats(registration),
    ]),
  );

  for (const registration of registrations) {
    const playerStats = stats.get(registration._id);
    if (playerStats) {
      await accumulatePlayerHistory(
        ctx,
        tournamentId,
        playerStats,
        throughRoundNumber,
      );
    }
  }

  return stats;
}

function emptyStats(registration: Doc<"tournamentRegistrations">): PlayerStats {
  return {
    registration,
    matchPoints: 0,
    matchWins: 0,
    matchLosses: 0,
    matchDraws: 0,
    gameWins: 0,
    gameLosses: 0,
    gameDraws: 0,
    opponentIds: [],
    byeCount: 0,
    byeGameWins: 0,
    missedRoundCount: 0,
    tiebreakRandom: registration.tiebreakRandom,
  };
}

function applyMatchPlayerRow(
  playerStats: PlayerStats,
  playerRow: Doc<"tournamentMatchPlayers">,
) {
  const points = playerRow.matchPointsEarned ?? 0;
  playerStats.matchPoints += points;
  playerStats.gameWins += playerRow.gameWins ?? 0;
  playerStats.gameLosses += playerRow.gameLosses ?? 0;
  playerStats.gameDraws += playerRow.gameDraws ?? 0;
  if (playerRow.opponentPlayerId) {
    playerStats.opponentIds.push(playerRow.opponentPlayerId);
  }
  if (playerRow.isBye) {
    playerStats.byeCount += 1;
    playerStats.byeGameWins += playerRow.gameWins ?? 0;
  }
  if (points === MATCH_WIN_POINTS || playerRow.isBye) {
    playerStats.matchWins += 1;
  } else if (points === MATCH_DRAW_POINTS) {
    playerStats.matchDraws += 1;
  } else {
    playerStats.matchLosses += 1;
  }
}

// The floored percentages each player feeds into their opponents' averages.
// They are the same for every opponent, so a field shares one map.
export type OpponentFeeds = Map<
  Id<"tournamentRegistrations">,
  { matchWin: Ratio; gameWin: Ratio }
>;

export function comparableFromStats(
  playerStats: PlayerStats,
  allStats: Map<Id<"tournamentRegistrations">, PlayerStats>,
  feeds: OpponentFeeds = new Map(),
): StandingComparable {
  const opponents = playerStats.opponentIds.map((opponentId) => {
    let feed = feeds.get(opponentId);
    if (!feed) {
      const opponent = allStats.get(opponentId);
      feed = {
        matchWin: floored(feedMatchWinPct(opponent)),
        gameWin: floored(feedGameWinPct(opponent)),
      };
      feeds.set(opponentId, feed);
    }
    return feed;
  });

  const omw = mean(opponents.map(({ matchWin }) => matchWin));
  const gwp = floored(ownGameWinPct(playerStats));
  const ogw = mean(opponents.map(({ gameWin }) => gameWin));
  return {
    exact: { omw, gwp, ogw },
    matchPoints: playerStats.matchPoints,
    opponentMatchWinPct: fractionToNumber(omw),
    gameWinPct: fractionToNumber(gwp),
    opponentGameWinPct: fractionToNumber(ogw),
    tiebreakRandom: playerStats.tiebreakRandom,
    tiebreakId: playerStats.registration._id,
  };
}

// Percentages are match/game points over points possible (MTR Appendix C),
// so drawn matches and drawn games count toward both sides of the division.
// Each comes in two variants: the player's own tiebreaker keeps their byes
// (a bye is an awarded win with awarded game points), while the value fed
// into an opponent's OMW%/OGW% excludes them and Missed Rounds — an opponent-less round says
// nothing about the strength anyone actually faced. Own match-win percentage
// has no own variant because it never ranks the player directly.
//
// Each percentage stays an exact integer fraction through comparison. Only the
// displayed percentages are rounded. Averaging per-opponent doubles made OMW%/OGW% depend on the
// order the opponents were met in: the same opponents' records summed in a
// different order could land one bit apart, and that bit ranked the players
// instead of the next tiebreaker (CONTEXT.md "Tiebreakers").

type Fraction = { numerator: number; denominator: number };

const ZERO: Fraction = { numerator: 0, denominator: 1 };
// MTR Appendix C's 0.33 floor, exactly — not the nearest double.
const PERCENTAGE_FLOOR: Ratio = { numerator: 33n, denominator: 100n };

function feedMatchWinPct(stats: PlayerStats | undefined): Fraction {
  if (!stats) {
    return ZERO;
  }
  const matches =
    stats.matchWins +
    stats.matchLosses +
    stats.matchDraws -
    stats.byeCount -
    stats.missedRoundCount;
  if (matches <= 0) {
    return ZERO;
  }
  // Every bye awarded exactly a match win's points, so subtracting them
  // leaves the points earned in played rounds.
  const matchPoints = stats.matchPoints - MATCH_WIN_POINTS * stats.byeCount;
  return { numerator: matchPoints, denominator: 3 * matches };
}

function ownGameWinPct(stats: PlayerStats): Fraction {
  const games = stats.gameWins + stats.gameLosses + stats.gameDraws;
  if (games === 0) {
    return ZERO;
  }
  return {
    numerator: 3 * stats.gameWins + stats.gameDraws,
    denominator: 3 * games,
  };
}

function feedGameWinPct(stats: PlayerStats | undefined): Fraction {
  if (!stats) {
    return ZERO;
  }
  const games =
    stats.gameWins +
    stats.gameLosses +
    stats.gameDraws -
    stats.byeGameWins -
    stats.missedRoundCount *
      (stats.registration.lateEntry?.gameLossesPerRound ?? 0);
  if (games <= 0) {
    return ZERO;
  }
  const gamePoints = 3 * (stats.gameWins - stats.byeGameWins) + stats.gameDraws;
  return { numerator: gamePoints, denominator: 3 * games };
}

// The floor applies to each percentage before it is averaged.
function floored({ numerator, denominator }: Fraction): Ratio {
  const value = {
    numerator: BigInt(numerator),
    denominator: BigInt(denominator),
  };
  return compareRatio(value, PERCENTAGE_FLOOR) < 0 ? PERCENTAGE_FLOOR : value;
}

// The exact mean of percentages that already have their floor. Distinct means
// can round to the same double even within 16 rounds.
// A player with only byes has no opponents to average; MTR's per-opponent
// floor makes 0.33 the lowest achievable value, so it is also the default —
// returning 0 would rank a bye below every real win.
function mean(values: Ratio[]): Ratio {
  if (values.length === 0) {
    return PERCENTAGE_FLOOR;
  }
  let numerator = 0n;
  let denominator = 1n;
  for (const value of values) {
    numerator = numerator * value.denominator + value.numerator * denominator;
    denominator *= value.denominator;
    const divisor = greatestCommonDivisor(numerator, denominator);
    numerator /= divisor;
    denominator /= divisor;
  }
  return { numerator, denominator: denominator * BigInt(values.length) };
}

function greatestCommonDivisor(left: bigint, right: bigint) {
  let a = left;
  let b = right;
  while (b !== 0n) {
    [a, b] = [b, a % b];
  }
  return a === 0n ? 1n : a;
}

// The double nearest numerator / denominator (ties to even) for a
// non-negative numerator and positive denominator. The integer quotient is
// taken to at least 55 significant bits with any nonzero remainder folded
// into its lowest bit (a sticky bit), so the BigInt-to-Number conversion —
// itself correctly rounded — rounds exactly as the true quotient would. The
// power-of-two scaling after it is exact for every percentage, all of which
// sit in [0, 1].
function fractionToNumber({ numerator, denominator }: Ratio) {
  if (numerator === 0n) {
    return 0;
  }
  const shift = Math.max(
    0,
    55 - (numerator.toString(2).length - denominator.toString(2).length),
  );
  const scaled = numerator << BigInt(shift);
  let quotient = scaled / denominator;
  if (quotient * denominator !== scaled) {
    quotient |= 1n;
  }
  return Number(quotient) / 2 ** shift;
}
