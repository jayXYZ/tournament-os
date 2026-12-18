import { registrationAnswers } from "../registrationValues";
import { validateAnswers } from "./registrationFields";
import { requiredGameWins } from "@paper-pairings/shared/match-structure";
import { v, type Infer } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { userError } from "./errors";
import { createGuestParticipant, requireParticipant } from "./participants";
import { isOpenOrderStatus, ordersForRegistration } from "./payments";
import { MAX_ROUNDS, swissPhaseByOrder } from "./phases";
import { publicPlayerName } from "./publicResults";
import {
  registrationNameStamp,
  requireCapacityAvailable,
} from "./registrations";
import {
  requireEnrollmentEmail,
  requireEnrollmentName,
  resolveEnrollmentEmail,
  seatEnrolledEntry,
} from "./roster";
import { refreshSwissStandings } from "./standings";
import type { TournamentAccess } from "./tournaments";

export const latePlayer = v.object({
  answers: v.optional(registrationAnswers),
  displayName: v.string(),
  email: v.optional(v.string()),
});

export const latePreview = v.object({
  seatsRemaining: v.number(),
  // Bind reuse to the reviewed event row without exposing account details.
  reusedRegistrationId: v.optional(v.id("tournamentRegistrations")),
  gameLossesPerRound: v.number(),
  reviewDecklist: v.boolean(),
  rounds: v.array(
    v.object({
      roundId: v.id("tournamentRounds"),
      revision: v.number(),
      state: v.union(
        v.literal("held"),
        v.literal("published"),
        v.literal("completed"),
      ),
    }),
  ),
});

export async function lateEntryWindow(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
) {
  if (tournament.lifecycle !== "in_progress" || tournament.pendingCleanup)
    return null;
  const phase = await swissPhaseByOrder(ctx, tournament._id, 1);
  if (
    !phase?.phaseCurrentRound ||
    phase.phaseStatus !== "in_progress" ||
    phase.phaseTotalRounds === null
  )
    return null;
  const rounds = await ctx.db
    .query("tournamentRounds")
    .withIndex("by_tournamentPhaseId_and_roundNumber", (q) =>
      q.eq("tournamentPhaseId", phase._id),
    )
    .take(MAX_ROUNDS);
  if (
    rounds.at(-1)?._id !== phase.phaseCurrentRound ||
    rounds.length >= phase.phaseTotalRounds
  )
    return null;
  return {
    phase,
    rounds,
    seatsRemaining:
      tournament.playerCapacity - tournament.confirmedRegistrationCount,
  };
}

export async function reviewLateEntry(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
  player: Infer<typeof latePlayer>,
) {
  const window = await lateEntryWindow(ctx, tournament);
  if (!window)
    throw userError(
      "Late entry is closed. Another round must remain in the first Swiss phase.",
    );
  requireCapacityAvailable(tournament);
  validateAnswers(tournament, player.answers);
  const name = requireEnrollmentName(player.displayName);
  if (!publicPlayerName(name))
    throw userError("Use a player name instead of an email address.");
  const email =
    player.email === undefined
      ? undefined
      : requireEnrollmentEmail(player.email);
  const { participant, existing } = email
    ? await resolveEnrollmentEmail(ctx, tournament, email)
    : { participant: null, existing: null };
  if (existing) {
    const orders = await ordersForRegistration(ctx, existing._id);
    if (
      orders.some(
        ({ status }) =>
          isOpenOrderStatus(status) ||
          status === "paid" ||
          status === "partially_refunded" ||
          status === "disputed",
      )
    ) {
      throw userError(
        "Review this registration’s payment before admitting the player.",
      );
    }
  }
  const preview: Infer<typeof latePreview> = {
    seatsRemaining: window.seatsRemaining,
    reusedRegistrationId: existing?._id,
    gameLossesPerRound: requiredGameWins(window.phase.bestOf),
    reviewDecklist:
      tournament.decklistRequired &&
      !existing?.decklistId &&
      !existing?.decklistException,
    rounds: window.rounds.map((round) => ({
      roundId: round._id,
      revision: round.pairingRevision ?? 0,
      state:
        round.roundStatus === "completed"
          ? "completed"
          : round.pairingsPublishedAt === undefined
            ? "held"
            : "published",
    })),
  };
  return { preview, window, name, email, participant, existing };
}

export async function admitLatePlayer(
  ctx: MutationCtx,
  { tournament, user }: TournamentAccess,
  args: {
    player: Infer<typeof latePlayer>;
    expected: Infer<typeof latePreview>;
    reason: string;
  },
) {
  const reason = args.reason.trim();
  if (!reason || reason.length > 300)
    throw userError("Enter a reason of 1 to 300 characters.");
  const { preview, window, name, email, participant, existing } =
    await reviewLateEntry(ctx, tournament, args.player);
  const { expected } = args;
  // The seat count only grows during play. It also prevents a replay of
  // a name-only confirmation, where two real people could share a name.
  if (
    expected.seatsRemaining !== preview.seatsRemaining ||
    expected.reusedRegistrationId !== preview.reusedRegistrationId ||
    expected.gameLossesPerRound !== preview.gameLossesPerRound ||
    expected.reviewDecklist !== preview.reviewDecklist ||
    expected.rounds.length !== preview.rounds.length ||
    preview.rounds.some(({ roundId, revision, state }, index) => {
      const prior = expected.rounds[index];
      return (
        roundId !== prior.roundId ||
        revision !== prior.revision ||
        state !== prior.state
      );
    })
  ) {
    return { kind: "changed" as const, preview };
  }
  const entrant =
    participant ??
    (await requireParticipant(
      ctx,
      await createGuestParticipant(
        ctx,
        email ? { contactEmail: email } : { displayName: name },
      ),
    ));
  const registrationId = await seatEnrolledEntry(ctx, {
    tournament,
    actor: user,
    answers: args.player.answers,
    participant: entrant,
    existing,
    nameStamp: registrationNameStamp({ name }),
    organizerNamed: true,
    tiebreakKey: String(entrant._id),
    by: email ? "email" : "name",
    late: {
      reason,
      missed: {
        seatNumber: tournament.confirmedRegistrationCount + 1,
        roundIds: preview.rounds.map((round) => round.roundId),
        gameLossesPerRound: preview.gameLossesPerRound,
      },
    },
  });
  const latest = window.rounds
    .filter((round) => round.roundStatus === "completed")
    .at(-1);
  if (latest)
    await refreshSwissStandings(ctx, tournament, window.phase, latest);
  return {
    kind: "admitted" as const,
    registrationId,
    firstEligibleRound: preview.rounds.length + 1,
  };
}
