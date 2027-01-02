import { isEmailShaped } from "@paper-pairings/shared/player-name";
import { v, type Infer } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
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
  standingFields,
  standingFor,
  standingsInRankOrder,
  writeSnapshot,
  displayRows,
  holdsPlace,
  standingsForDisplay,
  type DisplayStanding,
} from "./standings";
import { isPairingsVisibleToPlayers, matchesWithPlayers } from "./tournaments";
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
function standingRowProjection(standing: DisplayStanding) {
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
  };
}

function approvedAsDisqualified({
  released,
}: Pick<Doc<"roundStandings">, "released">) {
  return released?.registrationStatus === "disqualified";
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
  const { round } = latest;
  const raw = await standingsInRankOrder(ctx, round);
  if (raw.length === 0) return null;
  const ranked = await displayRows(ctx, tournament, round, raw);
  // DQs have no place in the table but keep a frozen record on profiles.
  const rows = [...ranked, ...raw.filter((row) => !holdsPlace(row))].map(
    (standing) => {
      const { name, ...values } = standingRowProjection(standing);
      const disqualified = !holdsPlace(standing);
      return {
        id: standing._id,
        playerId: standing.playerId,
        name,
        values,
        disqualified,
        changed:
          !standing.released ||
          approvedAsDisqualified(standing) !== disqualified ||
          (Object.keys(values) as (keyof typeof values)[]).some(
            (key) => values[key] !== standing.released?.[key],
          ),
      };
    },
  );
  const final = tournament.lifecycle === "completed";
  const release = round.standingsRelease;
  if (release?.final === final && !rows.some((row) => row.changed)) return null;

  // Only the private approval dialog sees these labels. Release writes
  // neither name. Bind both to the review token.
  const entries = await organizerRoundEntries(ctx, tournament._id);
  const reviewRows = rows.map((row) => {
    const entry = entries.get(row.playerId);
    return {
      ...row,
      organizerName: organizerPlayerName(entry, row.name ?? undefined) ?? null,
      // Saved with the approval for the player's profile. The dialog doesn't
      // show it, so a drop never invalidates an open review.
      registrationStatus: entry?.participationStatus ?? ("active" as const),
    };
  });

  // Row ids change on recompletion, even with identical scores and clock.
  // Bind the confirmation to this exact preview and prior approval.
  const bytes = new TextEncoder().encode(
    JSON.stringify([
      roundId,
      final,
      release?.revision,
      tournament.standingsRewindRevision,
      reviewRows.map(({ id, name, organizerName, values, disqualified }) => [
        id,
        name,
        organizerName,
        values,
        disqualified,
      ]),
    ]),
  );
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const token = btoa(String.fromCharCode(...new Uint8Array(digest)));
  return { round, final, raw, rows: reviewRows, token };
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
  const { round, raw, rows, final } = review;
  const approved = new Map(
    rows.map(({ id, values, registrationStatus }) => [
      id,
      { ...values, registrationStatus },
    ]),
  );
  await writeSnapshot(
    ctx,
    round,
    raw.map((row) => ({
      ...standingFields(row),
      released: approved.get(row._id),
    })),
    "keep",
  );
  await ctx.db.patch("tournamentRounds", roundId, {
    standingsRelease: {
      revision: (round.standingsRelease?.revision ?? 0) + 1,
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
  // While an event is being deleted or reset its rows go in batches.
  if (!playHasStarted(tournament) || tournament.pendingCleanup) return null;
  const latest = await latestCompletedRoundContext(
    ctx,
    tournament._id,
    tournament.reviewStandings,
  );
  return latest && isPairingsVisibleToPlayers(latest.round) ? latest : null;
}

// The values staff approved for a row the reviewed table shows.
function approvedValues(standing: Doc<"roundStandings">) {
  if (!standing.released || approvedAsDisqualified(standing)) return undefined;
  const { registrationStatus: _, ...values } = standing.released;
  return values;
}

// Names the order of one released table. Two reads with the same version put
// the same player at every place, whatever else about the rows has changed
// since. Places move only when a round completes, a late entry reranks it or
// a disqualification closes a gap, and the last two always advance the
// round's updatedAt. With staff review they move only on a release. A rewind
// can start either count over, so the version also carries how many rewinds
// came before this completion, and two rounds can share a timestamp, so it
// carries the round number.
function placesVersion(
  tournament: Doc<"tournaments">,
  round: Doc<"tournamentRounds">,
) {
  const at = tournament.reviewStandings
    ? round.standingsRelease?.revision
    : round.updatedAt;
  return `${round.completedAfterRewinds ?? 0}.${round.roundNumber}.${at}`;
}

export async function releasedStandings(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
) {
  const latest = await releasedRound(ctx, tournament);
  if (!latest) return null;
  const { round } = latest;
  if (tournament.reviewStandings) {
    const standings = await standingsInRankOrder(ctx, round);
    // The newest completed round has the live name stamps, even if its
    // scores are held. Never subscribe each player to the entire roster.
    const names =
      latest.latestCompleted._id === round._id
        ? null
        : new Map(
            (await standingsInRankOrder(ctx, latest.latestCompleted)).map(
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
  const standings = await standingsForDisplay(ctx, tournament, round);
  return { round, rows: standings.map(standingRowProjection) };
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
// about the viewer, so callers can share one cached result. It also reads no
// registrations and carries no entry status. A drop therefore changes nothing
// here, and a held cut has nothing to reveal.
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

// A table only confirmed entrants may read is shared among them too. The key
// costs each viewer a small query that checks their seat. The table it opens
// then reads no identity, so one cached result serves everyone who has it. A
// key names one snapshot, so it opens nothing once that round's standings
// change or a later round's are released. A completed event's last key keeps
// working for anyone who was given it.
export async function standingsKey(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
) {
  const latest = await releasedRound(ctx, tournament);
  const snapshot =
    latest?.round.standingsId &&
    (await ctx.db.get("standingsSnapshots", latest.round.standingsId));
  // The round lets a client tell a newer table from one a rewind went back to.
  return latest && snapshot
    ? { key: snapshot.readKey, roundNumber: latest.round.roundNumber }
    : null;
}

export async function standingsForKey(
  ctx: QueryCtx,
  tournamentId: Id<"tournaments">,
  key: string,
) {
  const tournament = await ctx.db.get("tournaments", tournamentId);
  if (!tournament || (await standingsKey(ctx, tournament))?.key !== key)
    return null;
  return await publicStandings(ctx, tournament);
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
  const standing = await standingFor(ctx, round, registrationId);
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
      // How many slices hold the round's matches.
      slices: v.number(),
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
  slice?: number,
): Promise<Infer<typeof publicMatchesValidator>> {
  const phases = await releasedRoundsByPhase(ctx, tournament);
  const released = phases.flatMap(({ rounds }) => rounds);
  const selected =
    released.find((round) => round._id === requestedRoundId) ??
    released.at(-1) ??
    null;

  // The first slice carries the index for all of them.
  const index = (slice ? [] : phases).map(({ phase, rounds }) => ({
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
  const matches = await matchesWithPlayers(ctx, selected._id, slice);
  return {
    phases: index,
    round: {
      roundId: selected._id,
      roundNumber: selected.roundNumber,
      roundName: selected.roundName,
      roundStatus: selected.roundStatus,
      phaseOrder: selectedPhase?.phaseOrder ?? null,
      phaseType: selectedPhase?.phaseType ?? null,
      slices: selected.matchSlices,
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
