import { registrationAnswers } from "../registrationValues";
import { validateAnswers } from "./registrationFields";
import { requiredGameWins } from "@paper-pairings/shared/match-structure";
import { v, type Infer } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { userError } from "./errors";
import { requireEnrollmentName } from "./nameStamps";
import { createGuestParticipant, requireParticipant } from "./participants";
import { isOpenOrderStatus, ordersForRegistration } from "./payments";
import { MAX_ROUNDS, phaseByOrder, swissPhaseByOrder } from "./phases";
import {
  registrationNameStamp,
  requireCapacityAvailable,
} from "./registrations";
import {
  requireEnrollmentEmail,
  resolveEnrollmentEmail,
  seatEnrolledEntry,
} from "./roster";
import { refreshSwissStandings } from "./standings";
import type { TournamentAccess } from "./tournaments";
import { seatsTaken } from "./seats";

export const latePlayer = v.object({
  answers: v.optional(registrationAnswers),
  displayName: v.string(),
  email: v.optional(v.string()),
});

export const latePreview = v.object({
  seatsRemaining: v.number(),
  // Bind reuse to the reviewed event row without exposing account details.
  reusedRegistrationId: v.optional(v.id("tournamentRegistrations")),
  // Set when that row belongs to an account, which lists the player in place
  // of the typed name. The roster already shows organizers this label.
  accountName: v.optional(v.string()),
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
    // Nobody can join a drafted field: there is no seat and no deck for them.
    phase.draftStatus !== undefined ||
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
      tournament.playerCapacity - (await seatsTaken(ctx, tournament._id)),
  };
}

export async function requireLateWindow(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
) {
  if ((await phaseByOrder(ctx, tournament._id, 1))?.draftStatus !== undefined)
    throw userError("Late entry is closed. Players have already drafted.");
  const window = await lateEntryWindow(ctx, tournament);
  if (!window)
    throw userError(
      "Late entry is closed. Another round must remain in the first Swiss phase.",
    );
  return window;
}

type LateWindow = Awaited<ReturnType<typeof requireLateWindow>>;

export async function reviewLateEntry(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
  player: Infer<typeof latePlayer>,
  batchWindow?: LateWindow,
) {
  const window = batchWindow ?? (await requireLateWindow(ctx, tournament));
  if (!batchWindow) await requireCapacityAvailable(ctx, tournament);
  const answers = validateAnswers(tournament, player.answers);
  const name = requireEnrollmentName(player.displayName);
  const email =
    player.email === undefined
      ? undefined
      : requireEnrollmentEmail(player.email);
  const { participant, existing } = email
    ? await resolveEnrollmentEmail(ctx, tournament, email)
    : { participant: null, existing: null };
  // Only a player already on this roster resolves to an account here, so an
  // organizer cannot learn that any other email has one.
  const account = participant?.userId
    ? await ctx.db.get("users", participant.userId)
    : null;
  if (existing) {
    const orders = await ordersForRegistration(ctx, existing._id);
    if (
      orders.some(
        ({ status }) =>
          isOpenOrderStatus(status) ||
          status === "authorized" ||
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
    accountName: account
      ? registrationNameStamp(account).organizerLabel
      : undefined,
    reviewDecklist:
      tournament.decklistRequired &&
      !existing?.decklistId &&
      !existing?.decklistException,
    ...lateTerms(window),
  };
  return {
    preview,
    window,
    name,
    email,
    participant,
    account,
    existing,
    answers,
  };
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
  const reason = requireLateReason(args.reason);
  const review = await reviewLateEntry(ctx, tournament, args.player);
  const { preview, window } = review;
  const { expected } = args;
  // The seat count only grows during play. It also prevents a replay of
  // a name-only confirmation, where two real people could share a name.
  if (
    expected.seatsRemaining !== preview.seatsRemaining ||
    expected.reusedRegistrationId !== preview.reusedRegistrationId ||
    expected.accountName !== preview.accountName ||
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
  const registrationId = await seatLatePlayer(
    ctx,
    { tournament, user },
    review,
    reason,
  );
  await refreshLateStandings(ctx, tournament, window);
  return {
    kind: "admitted" as const,
    registrationId,
    firstEligibleRound: preview.rounds.length + 1,
  };
}

export function requireLateReason(raw: string) {
  const reason = raw.trim();
  if (!reason || reason.length > 300)
    throw userError("Enter a reason of 1 to 300 characters.");
  return reason;
}

// The CSV transaction reviews the whole batch first and rebuilds standings once.
export async function seatLatePlayer(
  ctx: MutationCtx,
  { tournament, user }: Pick<TournamentAccess, "tournament" | "user">,
  {
    preview,
    answers,
    name,
    email,
    participant,
    account,
    existing,
  }: Awaited<ReturnType<typeof reviewLateEntry>>,
  reason: string,
  // Set for a batch: how many of it came before this player. Its caller counts
  // all their seats at once.
  seatedBefore?: number,
) {
  await requireCapacityAvailable(ctx, tournament);
  const entrant =
    participant ??
    (await requireParticipant(
      ctx,
      await createGuestParticipant(
        ctx,
        email ? { contactEmail: email } : { displayName: name },
      ),
    ));
  return await seatEnrolledEntry(ctx, {
    tournament,
    actor: user,
    answers,
    participant: entrant,
    existing,
    // An account lists its own name. An email lets the player claim the seat,
    // so the typed name stands in only until then. With no email it is final.
    nameStamp: registrationNameStamp(account ?? { name }),
    tiebreakKey: String(entrant._id),
    by: email ? "email" : "name",
    deferSeatCount: seatedBefore !== undefined,
    late: {
      reason,
      missed: {
        seatNumber:
          (await seatsTaken(ctx, tournament._id)) + (seatedBefore ?? 0) + 1,
        roundIds: preview.rounds.map((round) => round.roundId),
        gameLossesPerRound: preview.gameLossesPerRound,
      },
    },
  });
}

export async function refreshLateStandings(
  ctx: MutationCtx,
  tournament: Doc<"tournaments">,
  window: LateWindow,
) {
  const latest = window.rounds
    .filter((round) => round.roundStatus === "completed")
    .at(-1);
  if (latest)
    await refreshSwissStandings(ctx, tournament, window.phase, latest);
}

export function lateTerms(
  window: LateWindow,
): Pick<Infer<typeof latePreview>, "gameLossesPerRound" | "rounds"> {
  return {
    gameLossesPerRound: requiredGameWins(window.phase.bestOf),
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
}
