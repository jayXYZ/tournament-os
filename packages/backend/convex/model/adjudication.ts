import { requiredGameWins } from "@paper-pairings/shared/match-structure";
import { type Infer, v } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { auditPlayerRef, logAuditEvent } from "./auditLog";
import { UserError, userError } from "./errors";
import { applyAwardedMatchLoss } from "./matchResults";
import { setRegistrationState } from "./participation";
import { requireCurrentPhase, roundNumberInPhase } from "./phases";
import {
  registrationDisqualifyEffect,
  registrationOrganizerLabel,
} from "./registrations";
import { dropPlayer } from "./roster";
import {
  isPairingsVisibleToPlayers,
  matchPlayers,
  playerMatchInRound,
  requireOrganizerAccess,
  requireRoundForTournament,
  tableRegistrations,
} from "./tournaments";

export const adjudicationTarget = v.union(
  v.object({ matchId: v.id("tournamentMatches") }),
  v.object({ registrationId: v.id("tournamentRegistrations") }),
);

export const adjudicationArgs = v.object({
  expectedReviewToken: v.string(),
  decision: v.union(
    v.object({
      kind: v.literal("forfeit"),
      matchId: v.id("tournamentMatches"),
      registrationId: v.id("tournamentRegistrations"),
    }),
    v.object({
      kind: v.literal("no_show"),
      matchId: v.id("tournamentMatches"),
      absent: v.array(
        v.object({
          registrationId: v.id("tournamentRegistrations"),
          drop: v.boolean(),
        }),
      ),
    }),
    v.object({
      kind: v.literal("dq"),
      registrationId: v.id("tournamentRegistrations"),
      reason: v.string(),
    }),
  ),
});

// Resolve the owning organization from the target. A roster action tracks
// the open round even when the player has no pairing, so pairing them while
// the form is open cannot silently add a match loss to a DQ.
async function resolveReview(
  ctx: QueryCtx,
  target: Infer<typeof adjudicationTarget>,
) {
  const subject =
    "registrationId" in target
      ? await ctx.db.get("tournamentRegistrations", target.registrationId)
      : null;
  const table =
    "matchId" in target
      ? await ctx.db.get("tournamentMatches", target.matchId)
      : null;
  const tournamentId = subject?.tournamentId ?? table?.tournamentId;
  if (!tournamentId)
    throw userError("This pairing or registration is no longer available.");
  const { tournament, user } = await requireOrganizerAccess(ctx, tournamentId);
  if (tournament.lifecycle !== "in_progress")
    throw userError("Tournament is not in progress");
  if (subject && !registrationDisqualifyEffect(tournament.lifecycle, subject))
    throw userError("Registration cannot be disqualified in its current state");
  const phase = await requireCurrentPhase(ctx, tournamentId);
  const latest = phase.phaseCurrentRound
    ? await requireRoundForTournament(ctx, tournament, phase.phaseCurrentRound)
    : null;
  const round = latest?.roundStatus === "in_progress" ? latest : null;
  const match =
    table ??
    (subject && round
      ? (await playerMatchInRound(ctx, subject._id, round._id))?.match
      : null) ??
    null;
  if (
    match &&
    (!round ||
      match.tournamentRoundId !== round._id ||
      round.tournamentPhaseId !== phase._id ||
      match.tournamentPhaseId !== phase._id ||
      match.tournamentId !== tournamentId ||
      match.matchStatus === "cancelled")
  ) {
    throw userError(
      "Match results can only be recorded during an active round",
    );
  }
  const players = match ? await matchPlayers(ctx, match._id) : [];
  const bye =
    subject &&
    match?.currentResultKind === "bye" &&
    players.length === 1 &&
    players[0].isBye &&
    players[0].playerId === subject._id;
  const registrations =
    match && !bye
      ? await tableRegistrations(ctx, match, players)
      : subject
        ? [subject]
        : [];
  if (subject && !registrations.some((r) => r._id === subject._id))
    throw new Error("Invalid pairing");
  const reporter = registrations.find(
    (r) => r._id === match?.reportedByRegistrationId,
  );
  const facts = {
    roundNumber: round?.roundNumber ?? null,
    held: round !== null && !isPairingsVisibleToPlayers(round),
    tableNumber: match?.tableNumber ?? null,
    requiredWins: requiredGameWins(phase.bestOf),
    bracket: phase.phaseType === "single_elimination",
    bracketFinal:
      phase.phaseType === "single_elimination" &&
      round !== null &&
      (await roundNumberInPhase(ctx, round)) === phase.phaseTotalRounds,
    players: registrations.map((registration, index) => {
      const seat = players.at(index);
      if (!registration.participationStatus)
        throw new Error("Missing participation status");
      return {
        registrationId: registration._id,
        name: registrationOrganizerLabel(registration) ?? "Unnamed player",
        status: registration.participationStatus,
        wins: seat?.gameWins ?? 0,
        losses: seat?.gameLosses ?? 0,
        draws: seat?.gameDraws ?? 0,
      };
    }),
    kind: match?.currentResultKind ?? null,
    reporter: reporter ? (registrationOrganizerLabel(reporter) ?? null) : null,
  };
  // A comparison token, never an authorization credential. Explicit null
  // pins the absence of a result just as a revision id pins a correction.
  const reviewToken = JSON.stringify([
    tournamentId,
    subject?._id ?? null,
    phase._id,
    latest?._id ?? null,
    match?._id ?? null,
    match?.currentResultRevisionId ?? null,
    match?.reportedByRegistrationId ?? null,
    facts,
  ]);
  return {
    review: { ...facts, reviewToken },
    tournament,
    user,
    phase,
    round,
    match,
    players,
    registrations,
    subject,
  };
}

export async function previewAdjudication(
  ctx: QueryCtx,
  target: Infer<typeof adjudicationTarget>,
) {
  try {
    return (await resolveReview(ctx, target)).review;
  } catch (error) {
    // A reactive dialog can outlive a pairing, round or registration.
    if (error instanceof UserError) return null;
    throw error;
  }
}

// Formal penalties call this in their own transaction. The durable event
// identifies the decision even when a DQ awards no result or is rewound.
export async function applyAdjudication(
  ctx: MutationCtx,
  { decision, expectedReviewToken }: Infer<typeof adjudicationArgs>,
) {
  const {
    review,
    tournament,
    user,
    phase,
    round,
    match,
    players,
    registrations,
    subject,
  } = await resolveReview(
    ctx,
    decision.kind === "dq"
      ? { registrationId: decision.registrationId }
      : { matchId: decision.matchId },
  );
  if (expectedReviewToken !== review.reviewToken)
    throw userError(
      "The result or participation changed. Review the latest details.",
    );
  if (decision.kind === "dq") {
    const reason = decision.reason.trim();
    if (!reason || reason.length > 1000)
      throw userError("Enter a private reason of up to 1,000 characters.");
    if (!subject?.participationStatus)
      throw new Error("Missing disqualification subject");
    await setRegistrationState(ctx, subject._id, {
      entryStatus: "confirmed",
      participationStatus: "disqualified",
      updatedAt: Date.now(),
    });
    const auditEventId = await logAuditEvent(ctx, {
      tournamentId: tournament._id,
      actor: user,
      actorRole: "organizer",
      event: {
        type: "player_disqualified",
        table:
          match && round
            ? {
                roundId: round._id,
                roundNumber: round.roundNumber,
                tableNumber: match.tableNumber,
              }
            : undefined,
        player: auditPlayerRef(subject),
        previousStatus: subject.participationStatus,
        voidedAttendance: subject.attendance?.kind,
        reason,
        matchId: match?._id ?? null,
        previousRevisionId: match?.currentResultRevisionId ?? null,
      },
    });
    if (
      !match ||
      !round ||
      match.matchStatus !== "upcoming" ||
      match.currentResultRevisionId ||
      players.length !== 2
    )
      return { auditEventId, revisionId: null };
    const { revisionId } = await applyAwardedMatchLoss(ctx, {
      match,
      round,
      phase,
      players,
      kind: "dq",
      actor: user,
      losers: [subject],
      dropped: [],
    });
    return { auditEventId, revisionId };
  }
  if (!match || !round) throw new Error("Missing match");
  const losses =
    decision.kind === "forfeit"
      ? [{ registrationId: decision.registrationId, drop: false }]
      : decision.absent;
  if (
    decision.kind === "no_show" &&
    (!losses.length ||
      losses.length > 2 ||
      new Set(losses.map((a) => a.registrationId)).size !== losses.length)
  )
    throw userError("A no-show names one or both players of the match");
  const losers = losses.map(({ registrationId }) => {
    const registration = registrations.find((r) => r._id === registrationId);
    if (!registration) throw userError("Choose a player from this pairing.");
    return registration;
  });
  const drops = losers.filter(
    (r, i) => losses[i].drop && r.participationStatus === "active",
  );
  // The roster transition must find a decided match, or it would concede
  // on top of the no-show. A correction never reinstates a departed player.
  const result = await applyAwardedMatchLoss(ctx, {
    match,
    round,
    phase,
    players,
    kind: decision.kind,
    actor: user,
    losers,
    dropped: drops.map((r) => r._id),
  });
  for (const registration of drops)
    await dropPlayer(ctx, {
      tournament,
      registration,
      actor: user,
      actorRole: "organizer",
    });
  return result;
}
