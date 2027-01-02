import { entryLimit } from "@paper-pairings/shared/event-start";
import { userError } from "./errors";
import {
  requiredGameWins,
  type BestOf,
} from "@paper-pairings/shared/match-structure";

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { applyMatchResult } from "./matchResults";
import { MatchTallies } from "./matchTally";
import { createGuestParticipant } from "./participants";
import { requirePhase } from "./phases";
import { createSeededRandom, tiebreakRandom } from "./random";
import {
  MAX_TOURNAMENT_PLAYERS,
  adjustConfirmedRegistrationCount,
  registrationNameStamp,
} from "./registrations";
import {
  requireTestTournament,
  requireTournament,
  roundMatchesWithPlayers,
} from "./tournaments";
import { seatsTaken } from "./seats";

export type SimulatedMatchResult = {
  playerOneGameWins: number;
  playerTwoGameWins: number;
  draws: number;
};

// Scorelines are drawn from the phase's Match Structure: the winner takes the
// required game wins, the loser 0 or one short of winning, and a drawn match
// splits below the requirement (0–0 in best of 1). Best-of-3 output is
// identical to the pre-structure generator, so seeded expectations hold.
export function simulatedMatchResult(
  random: () => number,
  options: { bestOf: BestOf; allowDraws?: boolean },
): SimulatedMatchResult {
  const required = requiredGameWins(options.bestOf);
  const drawnWins = Math.min(1, required - 1);
  const roll = random();

  if (roll < 0.08) {
    if (options.allowDraws !== false) {
      return {
        playerOneGameWins: drawnWins,
        playerTwoGameWins: drawnWins,
        draws: 1,
      };
    }
    return random() < 0.5
      ? { playerOneGameWins: required, playerTwoGameWins: 0, draws: 0 }
      : { playerOneGameWins: 0, playerTwoGameWins: required, draws: 0 };
  }

  if (roll < 0.54) {
    return random() < 0.7
      ? { playerOneGameWins: required, playerTwoGameWins: 0, draws: 0 }
      : {
          playerOneGameWins: required,
          playerTwoGameWins: required - 1,
          draws: 0,
        };
  }

  return random() < 0.7
    ? { playerOneGameWins: 0, playerTwoGameWins: required, draws: 0 }
    : {
        playerOneGameWins: required - 1,
        playerTwoGameWins: required,
        draws: 0,
      };
}

export async function getTestConfig(
  ctx: QueryCtx,
  tournamentId: Id<"tournaments">,
) {
  return await ctx.db
    .query("tournamentTestConfigs")
    .withIndex("by_tournamentId", (q) => q.eq("tournamentId", tournamentId))
    .unique();
}

export async function requireTestConfig(
  ctx: QueryCtx,
  tournamentId: Id<"tournaments">,
) {
  const config = await getTestConfig(ctx, tournamentId);
  if (!config) {
    throw new Error("Test tournament config not found");
  }
  return config;
}

export async function seedTestPlayers(
  ctx: MutationCtx,
  tournamentId: Id<"tournaments">,
  count: number,
) {
  const tournament = await requireTournament(ctx, tournamentId);
  requireTestTournament(tournament);
  const requestedCount = Math.trunc(count);
  if (requestedCount <= 0) {
    return 0;
  }

  const remainingCapacity = Math.max(
    entryLimit(tournament) - (await seatsTaken(ctx, tournamentId)),
    0,
  );
  const playersToCreate = Math.min(requestedCount, remainingCapacity);
  if (playersToCreate <= 0) {
    return 0;
  }

  if (tournament.registrationFields)
    throw userError(
      "Add synthetic guests individually for events with registration fields.",
    );
  // One range read covers every taken player number (test players are
  // capacity-bounded), instead of a point query per candidate number.
  const existingTestPlayers = await ctx.db
    .query("testTournamentPlayers")
    .withIndex("by_tournamentId_and_playerNumber", (q) =>
      q.eq("tournamentId", tournamentId),
    )
    .take(MAX_TOURNAMENT_PLAYERS);
  const takenPlayerNumbers = new Set(
    existingTestPlayers.map((player) => player.playerNumber),
  );

  const now = Date.now();
  let created = 0;
  let playerNumber = 1;

  while (created < playersToCreate) {
    if (takenPlayerNumbers.has(playerNumber)) {
      playerNumber += 1;
      continue;
    }

    // Dummy players are Guest participants — no user account and no contact
    // email, so they are never claimable — which puts every seeded test
    // event on the same identity paths a real guest enrollment uses.
    const playerName = `Test Player ${playerNumber}`;
    const participantId = await createGuestParticipant(ctx, {
      displayName: playerName,
    });
    await ctx.db.insert("testTournamentPlayers", {
      tournamentId,
      participantId,
      playerNumber,
      updatedAt: now,
    });
    await ctx.db.insert("tournamentRegistrations", {
      tournamentId,
      participantId,
      tournamentStartDate: tournament.startDate,
      entryStatus: "confirmed",
      confirmedAt: now,
      participationStatus: "active",
      // A guest's organizer label is its display name, like any named row.
      ...registrationNameStamp({ name: playerName }),
      createdAt: now + playerNumber,
      // Keyed on the player number — a test player's stable identity — so
      // the same seed reproduces identical pairings across test-tournament
      // resets and re-creations (real registrations key on the user's
      // stable publicCode instead).
      tiebreakRandom: tiebreakRandom(tournament.seed, String(playerNumber)),
      updatedAt: now,
    });
    created += 1;
    playerNumber += 1;
  }
  await adjustConfirmedRegistrationCount(ctx, tournament, created);
  return created;
}

// Each result costs several reads and writes, so one transaction cannot score
// the 1,024 tables of a full field. Rounds up to this many matches still
// finish in the caller's own transaction.
export const SIMULATED_RESULTS_PER_BATCH = 256;

// Scores the round's open matches, at most `limit` of them, and reports
// whether any are left. Repeat the call to continue: each pass redraws the
// whole sequence and skips what is already scored, so a seed gives the same
// results however many transactions they take.
export async function generateTestResults(
  ctx: MutationCtx,
  tournament: Doc<"tournaments">,
  round: Doc<"tournamentRounds">,
  limit = Infinity,
): Promise<{ done: boolean }> {
  requireTestTournament(tournament);
  if (round.tournamentId !== tournament._id) {
    throw new Error("Round does not belong to this tournament");
  }
  // A cancelled event's current round is still in progress, and its record
  // is frozen like any other result entry (tournaments/rounds.ts
  // requireAdjudicableMatch).
  if (tournament.lifecycle !== "in_progress") {
    throw new Error("Tournament is not in progress");
  }
  // Only tournaments created through createTestTournament have a config row;
  // events merely flagged as test events fall back to a deterministic seed.
  const config = await getTestConfig(ctx, tournament._id);
  const seed = config?.seed ?? Math.trunc(tournament._creationTime);
  const phase = await requirePhase(ctx, round.tournamentPhaseId);
  const matches = await roundMatchesWithPlayers(ctx, round._id);
  const random = createSeededRandom(seed + round.roundNumber * 1000);
  let applied = 0;
  let done = true;

  const tallies = new MatchTallies(round._id);
  for (const { match, players: seats } of matches) {
    if (seats.length !== 2) {
      continue;
    }
    // Seats come back in ID order, which differs between databases. The
    // pairing inserted playerOne first, so this order repeats with the seed.
    const players = [...seats].sort(
      (a, b) => a._creationTime - b._creationTime,
    );
    // Always drawn, even for matches the writer then skips as already
    // completed, so a given seed produces the same result sequence
    // regardless of how many rounds were simulated before.
    const result = simulatedMatchResult(random, {
      bestOf: phase.bestOf,
      allowDraws: phase.phaseType !== "single_elimination",
    });
    if (applied === limit) {
      if (match.matchStatus === "completed") continue;
      done = false;
      break;
    }
    const outcome = await applyMatchResult(ctx, {
      match,
      phase,
      round,
      players,
      playerOneGameWins: result.playerOneGameWins,
      playerTwoGameWins: result.playerTwoGameWins,
      gameDraws: result.draws,
      policy: { kind: "simulation", audit: "none" },
      tallies,
    });
    if (outcome === "applied") applied++;
  }
  await tallies.apply(ctx);
  return { done };
}
