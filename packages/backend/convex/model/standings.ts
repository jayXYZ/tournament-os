import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import {
  MAX_MATCHES_PER_PLAYER,
  latestCompletedRound,
  MAX_ROUNDS,
  phasesInOrder,
  previousTournamentRound,
  requirePhase,
  roundNumberInPhase,
} from "./phases";
import {
  MAX_TOURNAMENT_PLAYERS,
  nonActiveParticipationStatuses,
  participantRegistrations,
} from "./registrations";
import { roundMatchesWithPlayers } from "./tournaments";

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

export function hasCumulativeTotals(standing: Doc<"roundStandings">) {
  return (
    standing.gameWins !== undefined &&
    standing.gameLosses !== undefined &&
    standing.gameDraws !== undefined &&
    standing.opponentIds !== undefined &&
    standing.byeCount !== undefined &&
    standing.byeGameWins !== undefined
  );
}

// A round's standings rows in rank order (the index sorts by rank).
export async function standingsInRankOrder(
  ctx: QueryCtx,
  roundId: Id<"tournamentRounds">,
) {
  return await ctx.db
    .query("roundStandings")
    .withIndex("by_tournamentRoundId_and_rank", (q) =>
      q.eq("tournamentRoundId", roundId),
    )
    .take(MAX_TOURNAMENT_PLAYERS);
}

// Rewrites a round's rows so the given statuses are stamped and every
// disqualified row sits after the ranked ones, each group keeping its
// existing order. Patches only the rows that change. `standings` must be the
// round's rows in rank order.
async function restackStandings(
  ctx: MutationCtx,
  standings: Doc<"roundStandings">[],
  statusFor: (
    standing: Doc<"roundStandings">,
  ) => NonNullable<Doc<"roundStandings">["participationStatus"]>,
) {
  const ranked: typeof standings = [];
  const tail: typeof standings = [];
  for (const standing of standings) {
    (statusFor(standing) === "disqualified" ? tail : ranked).push(standing);
  }
  const now = Date.now();
  for (const [index, standing] of [...ranked, ...tail].entries()) {
    const participationStatus = statusFor(standing);
    if (
      standing.rank !== index + 1 ||
      standing.sortKey !== index + 1 ||
      standing.participationStatus !== participationStatus
    ) {
      await ctx.db.patch(standing._id, {
        rank: index + 1,
        sortKey: index + 1,
        participationStatus,
        updatedAt: now,
      });
    }
  }
}

// Takes a just-disqualified player out of the places in the standings every
// player reads: in the tournament's latest completed round their row moves
// to the tail, stamped "disqualified", and every lower-ranked player moves
// up one place without recalculating tiebreakers.
// Called only by setRegistrationState (model/participation.ts), in place of
// the plain status patch every other transition makes. A tournament with no
// completed round has no standings to restack.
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
      .withIndex("by_tournamentPhaseId", (q) =>
        q.eq("tournamentPhaseId", phase._id),
      )
      .take(MAX_ROUNDS);
    for (const round of rounds) {
      if (round.roundStatus === "completed")
        await ctx.db.patch(round._id, {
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
    await standingsInRankOrder(ctx, latestRound._id),
    (standing) =>
      standing.playerId === registrationId
        ? "disqualified"
        : (standing.participationStatus ?? "active"),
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
  if (round.retainedStandings) return [];
  const rows = await standingsInRankOrder(ctx, round._id);
  return displayRows(ctx, tournament, round, rows);
}

export async function displayRows(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
  round: Doc<"tournamentRounds">,
  standings: Doc<"roundStandings">[],
) {
  const rows = standings.filter(
    (row) => row.participationStatus !== "disqualified",
  );
  // Later drops and disqualifications always override the cut. The snapshot
  // disappears together with the cut when this round reopens.
  if (round.cutEliminations) {
    const eliminated = new Set(round.cutEliminations);
    for (const row of rows)
      if (
        (row.participationStatus ?? "active") === "active" &&
        eliminated.has(row.playerId)
      )
        row.participationStatus = "eliminated";
  }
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

// Only discard a snapshot during replacement, invalidation, or removal of
// the round itself. Rewind also repairs the promoted round below.
export async function deleteStandingsForRound(
  ctx: MutationCtx,
  roundId: Id<"tournamentRounds">,
) {
  const standings = await standingsInRankOrder(ctx, roundId);
  for (const standing of standings) {
    await ctx.db.delete(standing._id);
  }
  return standings;
}

// Invalidates the standings of a round a rewind is reopening, then repairs the
// participation status denormalized onto the rows this promotes to "latest
// completed round" — the rows every player's standings query will now read.
// Called only by restoreEliminationsForRewind (model/participation.ts), which
// restores the rewound rounds' eliminations first so the repair below reads
// registrations the rewind has already corrected.
//
// Only the latest completed round's rows are kept current (see
// model/participation.ts), so the promoted rows still hold whatever
// status they carried when their round stopped being the latest: a player
// dropped while the deleted round was on screen would silently read as active
// again. Reading them back from the live registrations closes that window.
// replaceStandingsForRound needs no equivalent — it rewrites the same round's
// rows from the live registrations in the same transaction.
export async function invalidateReopenedStandings(
  ctx: MutationCtx,
  tournament: Doc<"tournaments">,
  round: Doc<"tournamentRounds">,
) {
  // Invalidate large snapshots atomically. Deleting all 2,048 rows on
  // top of the registration or seat writes cannot fit in one rewind.
  if (tournament.confirmedRegistrationCount > MAX_TOURNAMENT_PLAYERS / 2) {
    // In a bracket, recompletion must also stamp every departing registration
    // (potentially both players at a table). Leave at most 1,536 deletes
    // for that mutation so even 2,048 departures leave 512 queries for
    // progression, access and audit. Swiss has no such departure batch.
    const phase = await requirePhase(ctx, round.tournamentPhaseId);
    if (phase.phaseType === "single_elimination") {
      const tail = await ctx.db
        .query("roundStandings")
        .withIndex("by_tournamentRoundId_and_rank", (q) =>
          q.eq("tournamentRoundId", round._id),
        )
        .order("desc")
        .take(MAX_TOURNAMENT_PLAYERS / 4);
      for (const row of tail) await ctx.db.delete(row._id);
    }
    await ctx.db.patch(round._id, { retainedStandings: true });
  } else {
    await deleteStandingsForRound(ctx, round._id);
  }
  const promoted = await previousTournamentRound(ctx, round);
  if (!promoted) {
    return;
  }
  const standings = await standingsInRankOrder(ctx, promoted._id);
  if (standings.length === 0) {
    return;
  }
  // A late admission updated the then-latest snapshot only. If this one
  // predates it, rank the enlarged field before exposing it again. The
  // confirmed field only grows during play because drops keep their seats.
  if (standings.length < tournament.confirmedRegistrationCount) {
    const phase = await requirePhase(ctx, promoted.tournamentPhaseId);
    if (phase.phaseOrder === 1 && phase.phaseType === "swiss") {
      await refreshSwissStandings(ctx, tournament, phase, promoted);
      return;
    }
  }
  const nonActive = await nonActiveParticipationStatuses(ctx, tournament._id);
  await restackStandings(
    ctx,
    standings,
    (row) => nonActive.get(row.playerId) ?? "active",
  );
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
  await ctx.db.patch(round._id, {
    updatedAt: Math.max(round.updatedAt + 1, Date.now()),
  });
}

// Rewrites the round's standings from cumulative stats through it, making it
// the tournament's latest completed round — the round whose rows the
// participation module keeps in step with every later status change (see
// model/participation.ts). Return exactly the bracket departures stamped
// below so the same transaction can update the registrations and facts.
export async function replaceStandingsForRound(
  ctx: MutationCtx,
  tournament: Doc<"tournaments">,
  phase: Doc<"tournamentPhases">,
  round: Doc<"tournamentRounds">,
  prefetchedMatches?: RoundMatchWithPlayers[],
) {
  const replaced = await deleteStandingsForRound(ctx, round._id);
  // Carry an approval across a late admission, never across a rewind.
  // Large reopened rounds still have old rows until this replacement.
  const approved =
    round.standingsRelease && !round.retainedStandings
      ? new Map(replaced.map((row) => [row.playerId, row.released]))
      : undefined;
  if (round.retainedStandings)
    await ctx.db.patch(round._id, { retainedStandings: undefined });

  const matchesWithPlayers =
    prefetchedMatches ?? (await roundMatchesWithPlayers(ctx, round._id));
  const stats = await cumulativeStatsThroughRound(
    ctx,
    tournament,
    round,
    matchesWithPlayers,
  );
  // Compute each exact key once, outside the sorting comparator.
  const keys = new Map<PlayerStats, StandingComparable>();
  for (const player of stats.values()) {
    keys.set(player, comparableFromStats(player, stats));
  }
  const ordered = await rankedStatsForRound(
    ctx,
    stats,
    keys,
    phase,
    round,
    matchesWithPlayers,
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
  for (let index = 0; index < ranked.length; index += 1) {
    const { playerStats, playoffStatus, eliminatedInRoundNumber } =
      ranked[index];
    const comparable = keys.get(playerStats)!;
    const { registration } = playerStats;
    let status = registration.participationStatus;
    // Only the winners (including byes) advance. This also covers a
    // reinstatement after a walkover, a player absent at seeding and
    // both players in a double loss. Preserve the pre-round elimination
    // marker independently of the status this round just earned.
    if (playoffStatus !== "not_started" && playoffStatus !== "active") {
      if (status === "active") {
        active.push(registration);
        status = "eliminated";
      } else if (status === "dropped" && !registration.eliminatedByRoundId) {
        dropped.push(registration);
      }
    }
    await ctx.db.insert("roundStandings", {
      released: approved?.get(registration._id),
      tournamentId: tournament._id,
      tournamentPhaseId: phase._id,
      tournamentRoundId: round._id,
      playerId: playerStats.registration._id,
      playerName: playerStats.registration.playerName,
      rank: index + 1,
      matchPoints: playerStats.matchPoints,
      matchWins: playerStats.matchWins,
      matchLosses: playerStats.matchLosses,
      matchDraws: playerStats.matchDraws,
      gameWins: playerStats.gameWins,
      gameLosses: playerStats.gameLosses,
      gameDraws: playerStats.gameDraws,
      opponentIds: playerStats.opponentIds,
      byeCount: playerStats.byeCount,
      byeGameWins: playerStats.byeGameWins,
      opponentMatchWinPct: comparable.opponentMatchWinPct,
      gameWinPct: comparable.gameWinPct,
      opponentGameWinPct: comparable.opponentGameWinPct,
      playoffStatus,
      eliminatedInRoundNumber,
      // Include earlier eliminations preserved through a drop. A later
      // reinstatement restores that elimination, even during another cut.
      eliminatedBeforeRound:
        playerStats.registration.eliminatedByRoundId !== undefined,
      // Free here — the registration document is already in hand — and it
      // saves the player standings query a per-tournament scan of every
      // non-active registration. The participation module keeps it current
      // for status changes that land after this round's standings are
      // written.
      participationStatus: status,
      sortKey: index + 1,
      updatedAt: now,
    });
  }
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

async function rankedStatsForRound(
  ctx: QueryCtx,
  stats: Map<Id<"tournamentRegistrations">, PlayerStats>,
  keys: Map<PlayerStats, StandingComparable>,
  phase: Doc<"tournamentPhases">,
  round: Doc<"tournamentRounds">,
  matchesWithPlayers: RoundMatchWithPlayers[],
): Promise<RankedPlayerStats[]> {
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

  const previousRound = await previousTournamentRound(ctx, round);
  const previousStandings = previousRound
    ? await standingsInRankOrder(ctx, previousRound._id)
    : [];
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

// Folds the previous round's cumulative standings forward with only the
// current round's results, so completing a round reads O(players + matches)
// documents instead of every match in the tournament's history.
async function cumulativeStatsThroughRound(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
  round: Doc<"tournamentRounds">,
  matchesWithPlayers: RoundMatchWithPlayers[],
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

  // Round numbers are global across phases, so round 1 is the tournament's
  // very first round and every later round folds from the one before it.
  if (round.roundNumber > 1) {
    const previousRound = await previousTournamentRound(ctx, round);
    const previousStandings = previousRound
      ? await standingsInRankOrder(ctx, previousRound._id)
      : [];
    const standingByPlayer = new Map(
      previousStandings.map((standing) => [standing.playerId, standing]),
    );

    for (const registration of registrations) {
      const playerStats = stats.get(registration._id);
      if (!playerStats) {
        continue;
      }
      const standing = standingByPlayer.get(registration._id);
      if (standing && hasCumulativeTotals(standing)) {
        playerStats.matchPoints = standing.matchPoints;
        playerStats.matchWins = standing.matchWins;
        playerStats.matchLosses = standing.matchLosses;
        playerStats.matchDraws = standing.matchDraws;
        playerStats.gameWins = standing.gameWins ?? 0;
        playerStats.gameLosses = standing.gameLosses ?? 0;
        playerStats.gameDraws = standing.gameDraws ?? 0;
        playerStats.opponentIds = [...(standing.opponentIds ?? [])];
        playerStats.byeCount = standing.byeCount ?? 0;
        playerStats.byeGameWins = standing.byeGameWins ?? 0;
        playerStats.missedRoundCount = Math.min(
          registration.lateEntry?.roundIds.length ?? 0,
          round.roundNumber - 1,
        );
      } else {
        // Legacy standings row or a player without one (e.g. reinstated
        // after a drop): rebuild this player's totals from match history.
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
// the fallback when cumulative totals are unavailable, and by tests as an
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
  const playerRows = await ctx.db
    .query("tournamentMatchPlayers")
    .withIndex("by_playerId", (q) =>
      q.eq("playerId", playerStats.registration._id),
    )
    .take(MAX_MATCHES_PER_PLAYER);

  for (const playerRow of playerRows) {
    const match = await ctx.db.get(playerRow.tournamentMatchId);
    if (!match || match.tournamentId !== tournamentId) {
      continue;
    }
    if (match.matchStatus !== "completed") {
      continue;
    }
    const round = await ctx.db.get(match.tournamentRoundId);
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

export function comparableFromStats(
  playerStats: PlayerStats,
  allStats: Map<Id<"tournamentRegistrations">, PlayerStats>,
): StandingComparable {
  const opponents = playerStats.opponentIds.map((opponentId) =>
    allStats.get(opponentId),
  );

  const omw = flooredMean(opponents.map(feedMatchWinPct));
  const gwp = flooredMean([ownGameWinPct(playerStats)]);
  const ogw = flooredMean(opponents.map(feedGameWinPct));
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
const PERCENTAGE_FLOOR: Fraction = { numerator: 33, denominator: 100 };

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

// Apply the floor to each percentage before computing the exact mean.
// Distinct means can round to the same double even within 16 rounds.
// A player with only byes has no opponents to average; MTR's per-opponent
// floor makes 0.33 the lowest achievable value, so it is also the default —
// returning 0 would rank a bye below every real win.
function flooredMean(values: Fraction[]): Ratio {
  if (values.length === 0) {
    return {
      numerator: BigInt(PERCENTAGE_FLOOR.numerator),
      denominator: BigInt(PERCENTAGE_FLOOR.denominator),
    };
  }
  let numerator = 0n;
  let denominator = 1n;
  for (const value of values) {
    const floored =
      value.numerator * PERCENTAGE_FLOOR.denominator <
      PERCENTAGE_FLOOR.numerator * value.denominator
        ? PERCENTAGE_FLOOR
        : value;
    const valueNumerator = BigInt(floored.numerator);
    const valueDenominator = BigInt(floored.denominator);
    numerator = numerator * valueDenominator + valueNumerator * denominator;
    denominator *= valueDenominator;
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
