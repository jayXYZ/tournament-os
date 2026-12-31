import { isEmailShaped } from "@paper-pairings/shared/player-name";
import { v, type Infer } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { DATABASE_IO_BATCH_SIZE, mapAsyncInBatches } from "./batching";
import { logAuditEvent } from "./auditLog";
import { userError } from "./errors";
import { registrationByDecklistCode } from "./decklists";
import {
  organizerPlayerName,
  organizerRoundEntries,
  participantRegistrations,
} from "./registrations";
import { latestCompletedRoundContext } from "./phases";
import { loadPhaseBoards } from "./progression";
import {
  standingsInRankOrder,
  displayRows,
  holdsPlace,
  standingsForDisplay,
  type DisplayStanding,
} from "./standings";
import {
  isPairingsVisibleToPlayers,
  roundMatchesWithPlayers,
} from "./tournaments";
import { publicStanding } from "./views";
import {
  tournamentRoundStatusValidator,
  tournamentPhaseTypeValidator,
  tournamentMatchStatusValidator,
  matchResultKindValidator,
} from "../validators";

// Public Results (CONTEXT.md): the standings and the released rounds' matches
// shown to the respective audiences on the event page. The
// reads here return projections built field by field, never documents: the
// tournament's pairing seed, registrations' tiebreakRandom, standings rows'
// opponent lists, and anything organizer-only stay behind the projection.
// Names are the player-safe stamps (model/nameStamps.ts) the rows already
// carry — the copy the player standings and printed pairings render —
// so a list costs no per-row identity join. A stamp is as old as its row:
// standings carry the current name, a round's matches the name as it stood
// when the round was paired.

// Every writer of a name refuses an email address (requireEnrollmentName,
// parsePlayerNames, upsertUser). This is the second check, on the way out:
// a contact detail must not reach other players even if a row holds one, so
// it is withheld and the row reads as an unnamed player.
export function publicPlayerName(
  stamp: string | null | undefined,
): string | null {
  return stamp == null || isEmailShaped(stamp) ? null : stamp;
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

// One standings row as anyone may see it.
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

// A release always targets the newest completed round. The pairing gate
// applies even to a fresh approval made while the next cut is held.
function cutIsHeld(opener: Doc<"tournamentRounds"> | null) {
  return opener !== null && !isPairingsVisibleToPlayers(opener);
}

export async function standingsReview(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
  roundId: Id<"tournamentRounds">,
) {
  if (
    tournament.format === "registration only" ||
    !tournament.reviewStandings ||
    tournament.pendingCleanup ||
    (tournament.lifecycle !== "in_progress" &&
      tournament.lifecycle !== "completed")
  )
    return null;
  const latest = await latestCompletedRoundContext(ctx, tournament._id);
  if (
    !latest ||
    latest.round._id !== roundId ||
    !isPairingsVisibleToPlayers(latest.round)
  )
    return null;
  const { round, nextPhaseOpener } = latest;
  const held = cutIsHeld(nextPhaseOpener);
  const raw = await standingsInRankOrder(ctx, roundId);
  if (raw.length === 0) return null;
  const ranked = await displayRows(ctx, tournament, round, raw);
  // DQs have no place in the table but keep a frozen record on profiles.
  const rows = [
    ...ranked,
    ...raw.filter((row) => row.participationStatus === "disqualified"),
  ].map((standing) => {
    const { name, ...values } = standingRowProjection(standing, held);
    return {
      id: standing._id,
      playerId: standing.playerId,
      name,
      values,
      previous: standing.released,
    };
  });
  const final = tournament.lifecycle === "completed";
  const release = round.standingsRelease;
  const changed =
    release?.final !== final ||
    rows.some(
      ({ values, previous }) =>
        !previous ||
        (Object.keys(values) as (keyof typeof values)[]).some(
          (key) => values[key] !== previous[key],
        ),
    );
  if (!changed) return null;

  // Only the private approval dialog sees these labels. Release writes
  // the score values alone. Bind both names to the review token.
  const entries = await organizerRoundEntries(ctx, tournament._id);
  const reviewRows = rows.map((row) => ({
    ...row,
    organizerName:
      organizerPlayerName(entries.get(row.playerId), row.name ?? undefined) ??
      null,
  }));

  // Row ids change on recompletion, even with identical scores and clock.
  // Bind the confirmation to this exact preview and prior approval.
  const bytes = new TextEncoder().encode(
    JSON.stringify([
      roundId,
      final,
      release?.revision,
      tournament.standingsRewindRevision,
      nextPhaseOpener?._id,
      held,
      reviewRows.map(({ id, name, organizerName, values }) => [
        id,
        name,
        organizerName,
        values,
      ]),
    ]),
  );
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const token = btoa(String.fromCharCode(...new Uint8Array(digest)));
  return { round, final, rows: reviewRows, token };
}

export async function releaseStandings(
  ctx: MutationCtx,
  { tournament, user }: { tournament: Doc<"tournaments">; user: Doc<"users"> },
  roundId: Id<"tournamentRounds">,
  expectedToken: string,
) {
  const review = await standingsReview(ctx, tournament, roundId);
  if (!review || review.token !== expectedToken)
    throw userError(
      "Standings changed. Review the latest round before releasing.",
    );
  const { round, rows, final } = review;
  await mapAsyncInBatches(rows, DATABASE_IO_BATCH_SIZE, ({ id, values }) =>
    ctx.db.patch("roundStandings", id, { released: values }),
  );
  await ctx.db.patch("tournamentRounds", roundId, {
    standingsRelease: {
      // A rewind clears the release. Counting from the clock keeps a later
      // approval of the same round from repeating an earlier revision.
      revision: Math.max(
        (round.standingsRelease?.revision ?? 0) + 1,
        Date.now(),
      ),
      final,
    },
  });
  await logAuditEvent(ctx, {
    tournamentId: tournament._id,
    actor: user,
    actorRole: "organizer",
    event: {
      type: "standings_released",
      roundId,
      roundNumber: round.roundNumber,
      final,
    },
  });
}

export async function releasedRound(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
) {
  if (!playHasStarted(tournament)) return null;
  const latest = await latestCompletedRoundContext(
    ctx,
    tournament._id,
    tournament.reviewStandings,
  );
  return latest && isPairingsVisibleToPlayers(latest.round) ? latest : null;
}

// The values staff approved for a row the reviewed table shows.
function approvedValues({ released }: Doc<"roundStandings">) {
  return released?.registrationStatus === "disqualified" ? undefined : released;
}

// Names the order of one released table. Two reads with the same version put
// the same player at every place, whatever else about the rows has changed
// since. Places move only when a round completes, a late entry reranks it or
// a disqualification closes a gap, and each of those advances the round's
// updatedAt. With staff review they move only on a release. A round and its
// predecessor can share a timestamp, so the number is part of the version.
function placesVersion(
  tournament: Doc<"tournaments">,
  round: Doc<"tournamentRounds">,
) {
  const at = tournament.reviewStandings
    ? round.standingsRelease?.revision
    : round.updatedAt;
  return `${round.roundNumber}.${at}`;
}

export async function releasedStandings(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
) {
  const latest = await releasedRound(ctx, tournament);
  if (!latest) return null;
  const { round, nextPhaseOpener } = latest;
  if (tournament.reviewStandings) {
    const standings = await standingsInRankOrder(ctx, round._id);
    // The newest completed round has the live name stamps, even if its
    // scores are held. Never subscribe each player to the entire roster.
    const names =
      latest.latestCompletedId === round._id
        ? null
        : new Map(
            (await standingsInRankOrder(ctx, latest.latestCompletedId)).map(
              (row) => [row.playerId, row.playerName],
            ),
          );
    const rows = standings
      .flatMap((standing) => {
        const values = approvedValues(standing);
        const { playerId, playerName } = standing;
        const name = (names ? names.get(playerId) : playerName) ?? null;
        return values ? [{ ...values, name }] : [];
      })
      .sort((a, b) => a.rank - b.rank);
    return { round, rows };
  }
  const heldCut = cutIsHeld(nextPhaseOpener);
  const standings = await standingsForDisplay(ctx, tournament, round);
  return {
    round,
    rows: standings.map((standing) => standingRowProjection(standing, heldCut)),
  };
}

export const publicStandingsValidator = v.union(
  v.null(),
  v.object({
    roundNumber: v.number(),
    roundName: v.string(),
    final: v.optional(v.boolean()),
    version: v.string(),
    rows: v.array(publicStanding),
  }),
);

// The released table, the same for players and the public. It reads nothing
// about the viewer, so callers can share one cached result.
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
    ...(tournament.reviewStandings && {
      final: latest.round.standingsRelease?.final,
    }),
    version: placesVersion(tournament, latest.round),
    rows: latest.rows.map((row) => ({
      ...row,
      name: publicPlayerName(row.name),
    })),
  };
}

export const ownPlaceValidator = v.union(
  v.null(),
  v.object({ version: v.string(), rank: v.number() }),
);

// Where one entrant sits in the released table, from their own row alone.
// Null when the table has no row for them. It carries nothing the table
// doesn't already show, and the client reads everything else from there.
export async function ownPlace(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
  registrationId: Id<"tournamentRegistrations">,
) {
  const latest = await releasedRound(ctx, tournament);
  if (!latest) return null;
  const { round } = latest;
  const standing = await ctx.db
    .query("roundStandings")
    .withIndex("by_tournamentRoundId_and_playerId", (q) =>
      q.eq("tournamentRoundId", round._id).eq("playerId", registrationId),
    )
    .unique();
  if (!standing) return null;
  const shown = tournament.reviewStandings
    ? approvedValues(standing)
    : holdsPlace(standing) && standing;
  return shown
    ? { version: placesVersion(tournament, round), rank: shown.rank }
    : null;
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

export function decklistPlayer(row: Doc<"tournamentRegistrations">) {
  if (
    row.entryStatus !== "confirmed" ||
    row.participationStatus === "disqualified" ||
    row.decklistException ||
    !row.decklistId ||
    !row.decklistCode
  )
    return null;
  return {
    code: row.decklistCode,
    name: publicPlayerName(row.playerName)?.trim() || "Unnamed player",
  };
}

// The confirmed field is bounded by capacity. Search only what we display,
// never the organizer label, free-form deck name or the raw name stamp.
export async function publicDecklists(
  ctx: QueryCtx,
  tournamentId: Id<"tournaments">,
  search: string,
) {
  if (search.length > 200) return [];
  const field = await participantRegistrations(ctx, tournamentId);
  const term = search.trim().toLowerCase();
  return field
    .flatMap((row) => {
      const player = decklistPlayer(row);
      return player?.name.toLowerCase().includes(term) ? [player] : [];
    })
    .sort(
      (a, b) => a.name.localeCompare(b.name) || a.code.localeCompare(b.code),
    );
}

// Distinct spellings on the private form can resolve to one card.
function publicBoard(cards: Doc<"tournamentDecklists">["maindeck"]) {
  const counts = new Map<string, number>();
  for (const { catalogName, quantity } of cards) {
    if (!catalogName) return null;
    counts.set(catalogName, (counts.get(catalogName) ?? 0) + quantity);
  }
  return Array.from(counts, ([name, quantity]) => ({ name, quantity }));
}

export async function publicDecklist(
  ctx: QueryCtx,
  tournamentId: Id<"tournaments">,
  code: string,
) {
  const row = await registrationByDecklistCode(ctx, tournamentId, code);
  return row && publishedDecklist(ctx, row);
}

const publicCard = v.object({ name: v.string(), quantity: v.number() });
export const publishedDecklistValidator = v.union(
  v.null(),
  v.object({
    name: v.string(),
    maindeck: v.array(publicCard),
    sideboard: v.array(publicCard),
    companion: v.optional(v.string()),
  }),
);

// Both readers authorize independently, then project the same saved revision.
export async function publishedDecklist(
  ctx: QueryCtx,
  row: Doc<"tournamentRegistrations">,
) {
  const player = decklistPlayer(row);
  if (!player || !row.decklistId) return null;
  const list = await ctx.db.get("tournamentDecklists", row.decklistId);
  if (
    !list ||
    list.tournamentId !== row.tournamentId ||
    list.registrationId !== row._id ||
    list.verdict.revision !== row.decklistRevision ||
    list.verdict.status === "illegal"
  )
    return null;
  const maindeck = publicBoard(list.maindeck);
  const sideboard = publicBoard(list.sideboard);
  if (!maindeck || !sideboard) return null;
  const companion = list.sideboard.find(
    (card) => card.name === list.companion,
  )?.catalogName;
  if (list.companion && !companion) return null;
  return { name: player.name, maindeck, sideboard, companion };
}
