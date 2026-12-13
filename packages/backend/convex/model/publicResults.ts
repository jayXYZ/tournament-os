import { v, type Infer } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { latestCompletedRoundContext } from "./phases";
import { loadPhaseBoards } from "./progression";
import { standingsForDisplay, type DisplayStanding } from "./standings";
import {
  isPairingsVisibleToPlayers,
  roundMatchesWithPlayers,
  tournamentByPublicCode,
  tournamentViewAccess,
} from "./tournaments";
import {
  tournamentRoundStatusValidator,
  tournamentPhaseTypeValidator,
  tournamentMatchStatusValidator,
  matchResultKindValidator,
} from "../validators";

// Public Results (CONTEXT.md): the standings and the released rounds' matches
// that the event page shows to every viewer who may open that page. The
// reads here return projections built field by field, never documents: the
// tournament's pairing seed, registrations' tiebreakRandom, standings rows'
// opponent lists, and anything organizer-only stay behind the projection.
// Names are the player-safe stamps (model/nameStamps.ts) the rows already
// carry — the copy the player standings and the organizer pairings render —
// so a list costs no per-row identity join. A stamp is as old as its row:
// standings carry the current name, a round's matches the name as it stood
// when the round was paired.

// A stamp is whatever the account holds or the organizer typed, and the
// enrollment forms accept an email address typed into the name field. That
// is a contact detail the public page must not print, so a stamp shaped like
// an address is withheld and the row reads as an unnamed player. Enrollment
// takes anything with an "@" as an email (model/roster.ts), single-label
// domains included, so the shape here is as loose: anything on both sides
// of an "@", invisible characters and spaces included, since a pasted
// address can carry either. A handle written "@name" is not an address and
// passes.
const EMAIL_SHAPED = /.@./s;

export function publicPlayerName(
  stamp: string | null | undefined,
): string | null {
  return stamp == null || EMAIL_SHAPED.test(stamp) ? null : stamp;
}

// The tournament behind a public code, when the caller may open its event
// page: getPublicTournament's rule (tournamentViewAccess), so the results can
// never be visible to a viewer the page itself refuses. Null for an unknown
// code and for a refused viewer alike.
export async function tournamentForPublicView(
  ctx: QueryCtx,
  publicCode: string,
  inviteCode: string | undefined,
): Promise<Doc<"tournaments"> | null> {
  const tournament = await tournamentByPublicCode(ctx, publicCode);
  if (!tournament) {
    return null;
  }
  const access = await tournamentViewAccess(ctx, tournament, inviteCode);
  return access.allowed ? tournament : null;
}

// Play has begun at some point: before that there are no rounds or standings
// to show, and a cancelled event that never started has none either. A
// completed or cancelled event keeps the record it reached.
function playHasStarted(tournament: Doc<"tournaments">) {
  return (
    tournament.lifecycle === "in_progress" ||
    tournament.lifecycle === "completed" ||
    tournament.lifecycle === "cancelled"
  );
}

// One standings row as anyone may see it. Shared with the player standings
// (getLatestStandings), which adds only its own "is this me" marker, so the
// public and player tables carry the same columns and tiebreak values.
function standingRowProjection(standing: DisplayStanding, heldCut: boolean) {
  return {
    rank: standing.rank,
    name: standing.playerName ?? null,
    matchPoints: standing.matchPoints,
    matchWins: standing.matchWins,
    matchLosses: standing.matchLosses,
    matchDraws: standing.matchDraws,
    opponentMatchWinPct: standing.opponentMatchWinPct,
    gameWinPct: standing.gameWinPct,
    opponentGameWinPct: standing.opponentGameWinPct,
    playoffStatus: standing.playoffStatus,
    eliminatedInRoundNumber: standing.eliminatedInRoundNumber ?? null,
    // Bracket losses already belong to the released round. Only hide the
    // eliminations caused by pairing the next, still unpublished phase.
    registrationStatus:
      heldCut &&
      standing.participationStatus === "eliminated" &&
      !standing.eliminatedBeforeRound &&
      standing.playoffStatus !== "eliminated"
        ? ("active" as const)
        : (standing.participationStatus ?? "active"),
  };
}

// Both standings use the latest completed round, only if released. Every
// entrant subscribes, so use the standings stamps and the phase walk alone.
// There is no roster scan, even during a hold.
export async function releasedStandings(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
) {
  if (!playHasStarted(tournament)) {
    return null;
  }
  const latest = await latestCompletedRoundContext(ctx, tournament._id);
  if (!latest || !isPairingsVisibleToPlayers(latest.round)) {
    return null;
  }
  const { round, nextPhaseOpener } = latest;
  const heldCut =
    nextPhaseOpener !== null && !isPairingsVisibleToPlayers(nextPhaseOpener);
  const standings = await standingsForDisplay(ctx, tournament, round);
  return {
    round,
    rows: standings.map((standing) => ({
      playerId: standing.playerId,
      row: standingRowProjection(standing, heldCut),
    })),
  };
}

export async function publicStandings(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
) {
  const latest = await releasedStandings(ctx, tournament);
  if (!latest) {
    return null;
  }
  return {
    roundNumber: latest.round.roundNumber,
    roundName: latest.round.roundName,
    rows: latest.rows.map(({ row }) => ({
      ...row,
      // Entrants retain the stored name. Public results withhold addresses.
      name: publicPlayerName(row.name),
    })),
  };
}

// Every round whose pairings are released to players, grouped by phase in
// play order. A round still held for the organizer is left out entirely —
// not listed as pending — so the public cannot tell it exists. Phases with no
// released round are left out too.
async function releasedRoundsByPhase(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
) {
  if (!playHasStarted(tournament)) {
    return [];
  }
  const boards = await loadPhaseBoards(ctx, tournament._id);
  return boards
    .map(({ phase, rounds }) => ({
      phase,
      rounds: rounds.filter(isPairingsVisibleToPlayers),
    }))
    .filter(({ rounds }) => rounds.length > 0);
}

const publicRound = v.object({
  roundId: v.id("tournamentRounds"),
  roundNumber: v.number(),
  roundName: v.string(),
  roundStatus: tournamentRoundStatusValidator,
});

export const publicMatchesValidator = v.object({
  phases: v.array(
    v.object({
      phaseOrder: v.number(),
      phaseName: v.string(),
      phaseType: tournamentPhaseTypeValidator,
      rounds: v.array(publicRound),
    }),
  ),
  round: v.union(
    v.null(),
    publicRound.extend({
      phaseOrder: v.union(v.number(), v.null()),
      phaseType: v.union(tournamentPhaseTypeValidator, v.null()),
    }),
  ),
  matches: v.array(
    v.object({
      matchId: v.id("tournamentMatches"),
      tableNumber: v.union(v.number(), v.null()),
      matchStatus: tournamentMatchStatusValidator,
      resultKind: v.union(matchResultKindValidator, v.null()),
      playerReported: v.boolean(),
      players: v.array(
        v.object({
          name: v.union(v.string(), v.null()),
          isBye: v.boolean(),
          gameWins: v.union(v.number(), v.null()),
          gameLosses: v.union(v.number(), v.null()),
          gameDraws: v.union(v.number(), v.null()),
        }),
      ),
    }),
  ),
});

// Pairings and results for one released round, plus the round index the page
// navigates with. `requestedRoundId` picks the round; anything that is not a
// released round of this tournament (unknown, held, another event's) falls
// back to the default exactly as if no round had been asked for, so probing
// ids reveals nothing. The default is the latest released round: the current
// round once its pairings are out, otherwise the one before it.
export async function publicRoundMatches(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
  requestedRoundId: Id<"tournamentRounds"> | undefined,
): Promise<Infer<typeof publicMatchesValidator>> {
  const phases = await releasedRoundsByPhase(ctx, tournament);
  const released = phases.flatMap(({ rounds }) => rounds);
  const selected =
    released.find((round) => round._id === requestedRoundId) ??
    released.at(-1) ??
    null;

  const index = phases.map(({ phase, rounds }) => ({
    phaseOrder: phase.phaseOrder,
    phaseName: phase.phaseName ?? `Phase ${phase.phaseOrder}`,
    phaseType: phase.phaseType,
    rounds: rounds.map((round) => ({
      roundId: round._id,
      roundNumber: round.roundNumber,
      roundName: round.roundName,
      roundStatus: round.roundStatus,
    })),
  }));

  if (!selected) {
    return { phases: index, round: null, matches: [] };
  }

  const selectedPhase = phases.find(
    ({ phase }) => phase._id === selected.tournamentPhaseId,
  )?.phase;
  const matches = await roundMatchesWithPlayers(ctx, selected._id);
  return {
    phases: index,
    round: {
      roundId: selected._id,
      roundNumber: selected.roundNumber,
      roundName: selected.roundName,
      roundStatus: selected.roundStatus,
      phaseOrder: selectedPhase?.phaseOrder ?? null,
      phaseType: selectedPhase?.phaseType ?? null,
    },
    matches: matches.map(({ match, players }) => ({
      // The one id that crosses the seam: the page keys its rows on it. It
      // opens nothing, since every match function checks access itself.
      matchId: match._id,
      tableNumber: match.tableNumber ?? null,
      matchStatus: match.matchStatus,
      resultKind: match.currentResultKind ?? null,
      // A player's own report counts immediately (CONTEXT.md "Reported
      // Result"); the marker says nobody at the organizer table entered it.
      // Only whether one exists crosses the seam, not who reported it.
      playerReported: match.reportedByRegistrationId !== undefined,
      players: players.map((player) => ({
        name: publicPlayerName(player.playerName),
        isBye: player.isBye,
        gameWins: player.gameWins ?? null,
        gameLosses: player.gameLosses ?? null,
        gameDraws: player.gameDraws ?? null,
      })),
    })),
  };
}
