import { v, type Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { latestCompletedRound, requirePhase } from "./phases";
import { publicPlayerName } from "./publicResults";
import { organizerPlayerName, participantRegistrations } from "./registrations";
import { numberPlayers, scores, rankedForPrint } from "./roundPrint";
import { standingsInRankOrder } from "./standings";
import { isPairingsVisibleToPlayers } from "./tournaments";
import { project } from "./views";

export const csvScope = v.union(
  v.literal("round"),
  v.literal("phase"),
  v.literal("final"),
);

export const standingsCsv = v.object({
  event: v.string(),
  phase: v.string(),
  round: v.number(),
  scope: csvScope,
  count: v.number(),
  token: v.string(),
  rows: v.optional(v.array(scores.extend({ player: v.string() }))),
});

export async function readStandingsCsv(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
  roundId: Id<"tournamentRounds">,
  scope: Infer<typeof csvScope>,
  expectedToken?: string,
): Promise<Infer<typeof standingsCsv> | null> {
  const round = await ctx.db.get("tournamentRounds", roundId);
  if (
    !round ||
    round.tournamentId !== tournament._id ||
    tournament.pendingCleanup ||
    round.roundStatus !== "completed" ||
    round.retainedStandings ||
    !isPairingsVisibleToPlayers(round) ||
    (tournament.reviewStandings && !round.standingsRelease)
  )
    return null;

  const phase = await requirePhase(ctx, round.tournamentPhaseId);
  if (
    scope === "phase" &&
    (phase.phaseStatus !== "completed" || phase.phaseCurrentRound !== roundId)
  )
    return null;
  if (
    scope === "final" &&
    (tournament.lifecycle !== "completed" ||
      (tournament.reviewStandings && !round.standingsRelease?.final) ||
      (await latestCompletedRound(ctx, tournament._id))?._id !== roundId)
  )
    return null;

  const field = await participantRegistrations(ctx, tournament._id);
  const label = numberPlayers(field);
  const entries = new Map(field.map((entry) => [entry._id, entry]));
  const raw = await standingsInRankOrder(ctx, roundId);
  // Staff printouts follow live DQs. In review mode only the approved
  // placement counts, even after a DQ or a late entry rewrites live ranks.
  const ranked = tournament.reviewStandings
    ? raw
        .flatMap(({ playerId, playerName, released }) =>
          released && released.registrationStatus !== "disqualified"
            ? [{ playerId, playerName, ...released }]
            : [],
        )
        .sort((a, b) => a.rank - b.rank)
    : rankedForPrint(field, raw);
  if (!ranked.length) return null;
  const rows = ranked.map((row) => {
    const { number } = label(row);
    const name =
      publicPlayerName(
        organizerPlayerName(entries.get(row.playerId), row.playerName),
      )?.trim() || "Unnamed player";
    return { ...project(scores, row), player: `${name} #${number}` };
  });
  const header = {
    event: tournament.name,
    phase: phase.phaseName || `Phase ${phase.phaseOrder}`,
    round: round.roundNumber,
    scope,
    count: rows.length,
  };
  // Recompletion can have the same round id, scores and clock. Bind to
  // rewind and publication, but ignore live changes behind a review hold.
  const bytes = new TextEncoder().encode(
    JSON.stringify([
      tournament._id,
      roundId,
      round.standingsRelease?.revision,
      tournament.standingsRewindRevision,
      header,
      rows,
    ]),
  );
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const token = btoa(String.fromCharCode(...new Uint8Array(digest)));
  if (expectedToken === undefined) return { ...header, token };
  return expectedToken === token ? { ...header, token, rows } : null;
}
