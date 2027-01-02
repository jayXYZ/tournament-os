import { eraseAnswers } from "./registrationFields";
import { latestStandingsRowFor } from "./latestStanding";
import { recordFact, recordParticipationChange } from "./outbox";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { DATABASE_IO_BATCH_SIZE, mapAsyncInBatches } from "./batching";
import type { CutoffPartition } from "./cutoffs";
import { wakeLine } from "./onDemand";
import { syncRegistrationPaymentStatusFor } from "./payments";
import { activeRegistrations } from "./registrations";
import {
  invalidateReopenedStandings,
  moveDisqualifiedToStandingsTail,
} from "./standings";

// The player-participation module: the one place that changes a player's
// participation. The registration row is the source of truth. The event's
// per-status tally (participationCounts in schema.ts) is the only copy, and
// changes in the same transaction. A round's standings are a snapshot from
// the end of that round, so a drop, reinstatement or cut never touches them.
// A disqualified player takes no place, so that one transition also moves
// their row to the tail of the current standings and everyone below up one.
// Callers name the participation change they want: a
// single transition through setRegistrationState, a round's eliminations
// through eliminatePlayers, a cut through eliminateNonQualifiers, or a
// rewind's unwind through restoreEliminationsForRewind.

type RegistrationStateUpdate =
  | {
      entryStatus: "confirmed";
      participationStatus: "eliminated";
      eliminatedByRoundId: Id<"tournamentRounds">;
      awaitingReview?: never;
    }
  | {
      entryStatus: "confirmed";
      participationStatus: "dropped" | "disqualified";
      // A drop or disqualification records only the removal from active
      // play: when omitted, the helper keeps the row's existing
      // eliminatedByRoundId, so removing an already-eliminated player can
      // never make them revivable — a later reinstate restores the
      // elimination instead of returning them to active play. Pass a round
      // id to stamp an elimination alongside the removal, or null to
      // deliberately clear a preserved one (e.g. a rewind undoing the round
      // that eliminated them). Disqualification shares dropped's contract
      // rather than eliminated's or active's: like a drop, it removes a
      // player from play without the tournament having run its course for
      // them, so an existing elimination record is a fact about *when* they
      // left, not something disqualification supersedes.
      eliminatedByRoundId?: Id<"tournamentRounds"> | null;
      awaitingReview?: never;
    }
  | {
      entryStatus: "confirmed";
      participationStatus: "active";
      eliminatedByRoundId?: never;
      awaitingReview?: never;
    }
  | {
      // A pending row must say what it waits on: the organizer's decision
      // (true — the review queue, CONTEXT.md "Review Queue") or, once
      // decided or when no decision is required, its payment (false). The
      // flag is stored only when true, so the queue is one index range.
      entryStatus: "pending";
      awaitingReview: boolean;
      participationStatus?: never;
      eliminatedByRoundId?: never;
    }
  | {
      entryStatus: "waitlisted" | "cancelled" | "rejected";
      awaitingReview?: never;
      participationStatus?: never;
      eliminatedByRoundId?: never;
    };

type RegistrationStateArgs = RegistrationStateUpdate & {
  // The first optional personal invitation can be accepted on re-entry.
  admissionRevision?: string;
  waitlistTicket?: number;
  seatOrderId?: Id<"paymentOrders">;
  cancellationFact?: "removed" | "withdrawn" | "checkout_closed";
  // Set by organizer enrollment, cleared (explicit undefined) by a player's
  // own re-entry, untouched (absent) by every other transition. See the
  // schema field.
  entryFeeExempt?: true | undefined;
  playerName?: string;
  organizerLabel?: string;
  accountRealName?: string;
  tournamentStartDate?: number;
  updatedAt?: number;
};

type NonActiveStatus = "dropped" | "eliminated" | "disqualified";

// The event's tally of confirmed entrants per non-active status, which the
// organizer board and automatic table numbers read in place of scanning the
// non-active roster.
export type ParticipationCounts = Record<NonActiveStatus, number>;

const ZERO_PARTICIPATION_COUNTS: ParticipationCounts = {
  dropped: 0,
  eliminated: 0,
  disqualified: 0,
};

async function participationCountsRow(
  ctx: QueryCtx,
  tournamentId: Id<"tournaments">,
) {
  return await ctx.db
    .query("participationCounts")
    .withIndex("by_tournamentId", (q) => q.eq("tournamentId", tournamentId))
    .unique();
}

export async function participationCounts(
  ctx: QueryCtx,
  tournamentId: Id<"tournaments">,
): Promise<ParticipationCounts> {
  const row = await participationCountsRow(ctx, tournamentId);
  if (!row) return ZERO_PARTICIPATION_COUNTS;
  const { dropped, eliminated, disqualified } = row;
  return { dropped, eliminated, disqualified };
}

// The tally a registration row contributes to, or undefined for none: an
// active player, or an entry that is not confirmed (whose participationStatus
// is cleared — see patchRegistrationRow).
function countedStatus(
  row: Pick<
    Doc<"tournamentRegistrations">,
    "entryStatus" | "participationStatus"
  >,
): NonActiveStatus | undefined {
  if (
    row.entryStatus !== "confirmed" ||
    row.participationStatus === undefined ||
    row.participationStatus === "active"
  ) {
    return undefined;
  }
  return row.participationStatus;
}

// Accumulates the tally changes of one operation's transitions so the
// tally row is patched once at the end. Batches patch registrations
// concurrently (mapAsyncInBatches), and a get-then-patch of the tally
// inside each would interleave across awaits and lose increments; the
// synchronous += here cannot.
class ParticipationCountDelta {
  readonly counts: ParticipationCounts = { ...ZERO_PARTICIPATION_COUNTS };

  record(from: NonActiveStatus | undefined, to: NonActiveStatus | undefined) {
    if (from === to) {
      return;
    }
    if (from !== undefined) {
      this.counts[from] -= 1;
    }
    if (to !== undefined) {
      this.counts[to] += 1;
    }
  }

  // Applies the accumulated change. The first departure creates the row, so
  // a new, copied or reset event starts at zero without one. Two first
  // departures at once conflict on the empty index range, and one retries.
  // Clamped like the seat counter so a tally can never go negative.
  async apply(ctx: MutationCtx, tournamentId: Id<"tournaments">) {
    const delta = this.counts;
    if (
      delta.dropped === 0 &&
      delta.eliminated === 0 &&
      delta.disqualified === 0
    ) {
      return;
    }
    const row = await participationCountsRow(ctx, tournamentId);
    const current = row ?? ZERO_PARTICIPATION_COUNTS;
    const counts = {
      dropped: Math.max(0, current.dropped + delta.dropped),
      eliminated: Math.max(0, current.eliminated + delta.eliminated),
      disqualified: Math.max(0, current.disqualified + delta.disqualified),
    };
    if (row) await ctx.db.patch("participationCounts", row._id, counts);
    else
      await ctx.db.insert("participationCounts", { tournamentId, ...counts });
  }
}

// Writes the registration row of a transition. Every operation in this
// module funnels through here, so the transition contract (the union typing
// above) is enforced in exactly one place. Single transitions reload
// the row. Cut and rewind batches already hold distinct fresh rows from a
// single range read, including each stream's most recent version.
async function patchRegistrationRow(
  ctx: MutationCtx,
  existing: Doc<"tournamentRegistrations">,
  update: RegistrationStateArgs,
  delta: ParticipationCountDelta,
) {
  const registrationId = existing._id;
  const endFiling =
    existing.intakeChecked &&
    (update.entryStatus === "cancelled" || update.entryStatus === "rejected");
  if (endFiling) await eraseAnswers(ctx, registrationId);
  const {
    updatedAt = Date.now(),
    eliminatedByRoundId,
    awaitingReview,
    cancellationFact,
    ...fields
  } = update;
  // A drop or disqualification that doesn't mention eliminatedByRoundId
  // keeps the row's existing stamp (see RegistrationStateUpdate); every
  // other transition writes the field explicitly — eliminations set it, all
  // remaining states (and a drop/disqualification passing null) clear it.
  const keepExistingElimination =
    update.entryStatus === "confirmed" &&
    (update.participationStatus === "dropped" ||
      update.participationStatus === "disqualified") &&
    eliminatedByRoundId === undefined;
  // A non-confirmed entry carries no competitive state, so the registration
  // document legitimately clears its participationStatus.
  const participationStatus =
    update.entryStatus === "confirmed" ? update.participationStatus : undefined;
  const factVersion =
    existing.entryStatus === "confirmed" &&
    participationStatus &&
    participationStatus !== existing.participationStatus
      ? await recordParticipationChange(ctx, existing, participationStatus)
      : undefined;
  await ctx.db.patch("tournamentRegistrations", registrationId, {
    ...fields,
    // A first filing can have no revision. Once erased by withdrawal, even
    // an ordinary competitive entry must reject pre-withdrawal submissions.
    ...((endFiling && update.entryStatus === "cancelled") ||
    (existing.admissionRevision &&
      (existing.entryStatus !== update.entryStatus ||
        existing.awaitingReview !== (awaitingReview || undefined)))
      ? { admissionRevision: crypto.randomUUID() }
      : {}),
    ...(existing.waitlistTicket && update.entryStatus !== "waitlisted"
      ? { waitlistTicket: undefined }
      : {}),
    ...(factVersion === undefined ? {} : { factVersion }),
    ...(endFiling
      ? { intakeChecked: undefined, staffFilingToken: undefined }
      : {}),
    // Competitive status changes keep the same seat. Leaving it drops
    // its purchase, so a new admission cannot inherit an old payment.
    ...(update.entryStatus !== "confirmed"
      ? { seatOrderId: undefined, claimedGuestSeat: undefined }
      : {}),
    // A reused row is a different seat. Invalidate even an unresolved
    // revision so a delayed check-in cannot apply to the replacement.
    ...(existing.participationStatus === "active" &&
    participationStatus !== "active"
      ? {
          attendance: undefined,
          attendanceRevision: (existing.attendanceRevision ?? 0) + 1,
        }
      : {}),
    // Re-entering a line puts the player at its back.
    ...(update.entryStatus !== existing.entryStatus
      ? {
          checkInBy: undefined,
          missedCheckIn: undefined,
          ...(update.entryStatus === "confirmed" && { confirmedAt: updatedAt }),
        }
      : {}),
    participationStatus,
    // Only an undecided pending application carries the flag; every other
    // transition clears it, so a row leaving the review queue leaves it on
    // disk too.
    awaitingReview:
      update.entryStatus === "pending" && awaitingReview ? true : undefined,
    ...(keepExistingElimination
      ? {}
      : { eliminatedByRoundId: eliminatedByRoundId ?? undefined }),
    updatedAt,
  });
  if (update.entryStatus === "confirmed") {
    if (existing.entryStatus !== "confirmed")
      await recordFact(ctx, existing.tournamentId, {
        kind: "confirmed",
        registrationId,
      });
  } else if (update.entryStatus === "pending") {
    if (awaitingReview && !existing.awaitingReview)
      await recordFact(ctx, existing.tournamentId, {
        kind: "applied",
        registrationId,
      });
  } else if (update.entryStatus !== existing.entryStatus) {
    const kind =
      update.entryStatus === "cancelled"
        ? (cancellationFact ?? "withdrawn")
        : update.entryStatus;
    await recordFact(ctx, existing.tournamentId, { kind, registrationId });
  }
  delta.record(
    countedStatus(existing),
    countedStatus({ entryStatus: update.entryStatus, participationStatus }),
  );
}

// A single player's transition. The union typing makes illegal registration
// transitions unrepresentable.
export async function setRegistrationState(
  ctx: MutationCtx,
  registrationId: Id<"tournamentRegistrations">,
  update: RegistrationStateArgs,
) {
  const delta = new ParticipationCountDelta();
  const registration = await ctx.db.get(
    "tournamentRegistrations",
    registrationId,
  );
  if (!registration) throw new Error("Registration not found");
  const { tournamentId } = registration;
  const leavesConfirmed =
    registration.entryStatus === "confirmed" &&
    update.entryStatus !== "confirmed";
  // A standings row must keep its confirmed entry: ranking, pairing and
  // rewind all read the player through it. Every transition out of the
  // confirmed state today runs before play, where no rows exist. A caller
  // that can reach one must delete or rewrite the player's standings first.
  if (leavesConfirmed && (await latestStandingsRowFor(ctx, registrationId))) {
    throw new Error(
      "Registration cannot leave the confirmed state while it holds a standings row",
    );
  }
  await patchRegistrationRow(ctx, registration, update, delta);
  if (update.participationStatus === "disqualified") {
    // More than a status: the player gives up their place and everyone
    // below moves up one (CONTEXT.md "Disqualification (DQ)").
    await moveDisqualifiedToStandingsTail(ctx, tournamentId, registrationId);
  }
  await delta.apply(ctx, tournamentId);
  if (
    registration.participationStatus === "active" &&
    update.entryStatus === "confirmed" &&
    update.participationStatus !== "active"
  )
    await wakeLineOf(ctx, tournamentId);
  // The payment-status mirror reads differently on a confirmed seat (a
  // closed unpaid order owes nothing there), so a row entering or leaving
  // the confirmed state re-derives it — an enrollment or free restore of a
  // cancelled entry whose checkout lapsed writes no order of its own.
  if (
    leavesConfirmed ||
    (registration.entryStatus !== "confirmed" &&
      update.entryStatus === "confirmed")
  ) {
    await syncRegistrationPaymentStatusFor(ctx, registrationId);
  }
}

// Applies one transition to a batch of registrations. The tally changes once,
// after the batch.
async function applyStateBatch(
  ctx: MutationCtx,
  registrations: Doc<"tournamentRegistrations">[],
  update: RegistrationStateArgs,
) {
  if (registrations.length === 0) {
    return;
  }
  const delta = new ParticipationCountDelta();
  await mapAsyncInBatches(
    registrations,
    DATABASE_IO_BATCH_SIZE,
    (registration) => patchRegistrationRow(ctx, registration, update, delta),
  );
  await delta.apply(ctx, registrations[0].tournamentId);
  await wakeLineOf(ctx, registrations[0].tournamentId);
}

async function wakeLineOf(ctx: MutationCtx, tournamentId: Id<"tournaments">) {
  const tournament = await ctx.db.get("tournaments", tournamentId);
  if (tournament) await wakeLine(ctx, tournament);
}

// Dropped players whose elimination is not yet on record. Rows already
// carrying a preserved elimination keep it: the original round is the
// authoritative record of when the player left (e.g. an earlier cut a later
// cut must not overwrite).
function unstampedDrops(registrations: Doc<"tournamentRegistrations">[]) {
  return registrations.filter(
    (registration) => registration.eliminatedByRoundId === undefined,
  );
}

// The two halves of any elimination batch: active players leave play stamped
// "eliminated"; already-dropped players keep their drop but gain the
// stamp, so a later in-play reinstate restores them to eliminated instead of
// reviving them past the round that cut them.
async function applyEliminations(
  ctx: MutationCtx,
  args: {
    active: Doc<"tournamentRegistrations">[];
    dropped: Doc<"tournamentRegistrations">[];
    byRoundId: Id<"tournamentRounds">;
  },
) {
  const now = Date.now();
  await applyStateBatch(ctx, args.active, {
    entryStatus: "confirmed",
    participationStatus: "eliminated",
    eliminatedByRoundId: args.byRoundId,
    updatedAt: now,
  });
  await applyStateBatch(ctx, unstampedDrops(args.dropped), {
    entryStatus: "confirmed",
    participationStatus: "dropped",
    eliminatedByRoundId: args.byRoundId,
    updatedAt: now,
  });
}

// The players a completed bracket round put out, as its standings insertion
// partitioned them.
export async function eliminatePlayers(
  ctx: MutationCtx,
  args: {
    active: Doc<"tournamentRegistrations">[];
    dropped: Doc<"tournamentRegistrations">[];
    byRoundId: Id<"tournamentRounds">;
  },
) {
  await applyEliminations(ctx, args);
}

// Applies the elimination side of a cut (see the stamping invariant in
// model/cutoffs.ts): every active player outside the qualifiers is
// eliminated, and every dropped non-qualifier gets an elimination record, so
// no reinstate can grow the field past the cut it was drawn to. The round
// whose standings drew the cut keeps them as they were.
//
// A partition that walked those standings hands back the active players
// outside the cut. A seat-decided cut never read the active roster, so it is
// fetched now.
export async function eliminateNonQualifiers(
  ctx: MutationCtx,
  tournament: Doc<"tournaments">,
  cut: CutoffPartition,
  eliminatedByRoundId: Id<"tournamentRounds">,
) {
  let active = cut.activeNonQualifiers;
  if (active === null) {
    const qualifierIds = new Set(cut.qualifiers.map(({ _id }) => _id));
    active = (await activeRegistrations(ctx, tournament._id)).filter(
      ({ _id }) => !qualifierIds.has(_id),
    );
  }
  await applyEliminations(ctx, {
    active,
    dropped: cut.droppedNonQualifiers,
    byRoundId: eliminatedByRoundId,
  });
}

// Undoes the participation consequences of the rounds a rewind removes or
// reopens. The reopened round's standings are invalidated. The round before
// it becomes current again as it stood when it ended, with only the names,
// disqualifications and late entries it missed applied.
export async function restoreEliminationsForRewind(
  ctx: MutationCtx,
  tournament: Doc<"tournaments">,
  field: Doc<"tournamentRegistrations">[],
  rounds: {
    // The in-progress round the rewind deletes.
    removedRound: Doc<"tournamentRounds">;
    // The completed round it reopens; null when rewinding the tournament's
    // first round back to registration.
    reopenedRound: Doc<"tournamentRounds"> | null;
  },
) {
  const sourceIds = new Set<Id<"tournamentRounds">>([
    rounds.removedRound._id,
    ...(rounds.reopenedRound ? [rounds.reopenedRound._id] : []),
  ]);
  // The caller may have shortened lateEntry since loading the field.
  // Participation patches must leave that newer value intact.
  const affected = field.filter(
    (registration) =>
      registration.eliminatedByRoundId !== undefined &&
      sourceIds.has(registration.eliminatedByRoundId),
  );
  const restored = affected.filter(
    (r) => r.participationStatus === "eliminated",
  );
  // A removal survives rewind. Only clear its stale elimination reference.
  const clearedRemovals = affected.filter(
    (r) =>
      r.participationStatus === "dropped" ||
      r.participationStatus === "disqualified",
  );
  const now = Date.now();
  const delta = new ParticipationCountDelta();
  await mapAsyncInBatches(
    restored,
    DATABASE_IO_BATCH_SIZE,
    async (registration) =>
      await patchRegistrationRow(
        ctx,
        registration,
        {
          entryStatus: "confirmed",
          participationStatus: "active",
          updatedAt: now,
        },
        delta,
      ),
  );
  await mapAsyncInBatches(
    clearedRemovals,
    DATABASE_IO_BATCH_SIZE,
    async (registration) =>
      await patchRegistrationRow(
        ctx,
        registration,
        {
          entryStatus: "confirmed",
          participationStatus:
            registration.participationStatus === "disqualified"
              ? "disqualified"
              : "dropped",
          // null clears the preserved elimination the rewind just undid.
          eliminatedByRoundId: null,
          updatedAt: now,
        },
        delta,
      ),
  );
  await delta.apply(ctx, tournament._id);
  if (rounds.reopenedRound) {
    // A rewind changes neither names nor disqualifications, so the field the
    // caller loaded still has the right ones.
    await invalidateReopenedStandings(
      ctx,
      tournament,
      rounds.reopenedRound,
      new Map(field.map((registration) => [registration._id, registration])),
    );
  }
}
