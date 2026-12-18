import { recordFact } from "./outbox";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { DATABASE_IO_BATCH_SIZE, mapAsyncInBatches } from "./batching";
import type { CutoffPartition } from "./cutoffs";
import { syncRegistrationPaymentStatusFor } from "./payments";
import { MAX_TOURNAMENT_PLAYERS, activeRegistrations } from "./registrations";
import {
  deleteStandingsForReopenedRound,
  moveDisqualifiedToStandingsTail,
  standingsInRankOrder,
} from "./standings";

// The player-participation module: the one place that knows how a change to a
// player's participation reaches EVERY copy of that fact — the registration
// row (the source of truth), the participationStatus denormalized onto the
// player's row in the tournament's latest completed round's standings, which
// is what every player's standings query reads (see getLatestStandings in
// tournaments/player.ts), and the per-status tally on the tournament row that
// the organizer board reads (participationCounts in schema.ts). One status
// changes more than the copy: a disqualified player takes no place in the
// standings, so that transition also moves their row to the tail and
// everyone below up a place. Callers name
// the participation change they want: a
// single transition through setRegistrationState, a round's eliminations
// through eliminatePlayers, a cut through eliminateNonQualifiers, or a
// rewind's unwind through restoreEliminationsForRewind. How the standings
// copy is repaired — which rows, at what read cost, in what order relative to
// deletions — is decided here and nowhere else.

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
  waitlistTicket?: number;
  seatOrderId?: Id<"paymentOrders">;
  cancellationFact?: "removed" | "withdrawn" | "checkout_closed";
  // Set by organizer enrollment, cleared (explicit undefined) by a player's
  // own re-entry, untouched (absent) by every other transition. See the
  // schema field.
  entryFeeExempt?: true | undefined;
  // Cleared (explicit undefined) by a player's own re-entry, which stamps
  // the row from the account alongside; untouched (absent) by every other
  // transition. See the schema field.
  organizerNamed?: true | undefined;
  playerName?: string;
  organizerLabel?: string;
  tournamentStartDate?: number;
  updatedAt?: number;
};

// The two fields a status repair touches on a standings row. Kept this narrow
// so already-held rows can feed a batch without a full Doc<"roundStandings">
// (which a fresh insert cannot supply — it lacks _creationTime). A full Doc
// satisfies it.
type StandingsRowRef = Pick<
  Doc<"roundStandings">,
  "_id" | "participationStatus"
>;

type NonActiveStatus = "dropped" | "eliminated" | "disqualified";

// The third copy of a participation fact: the tournament's tally of confirmed
// entrants per non-active status (tournaments.participationCounts), which the
// organizer board reads in place of scanning the non-active roster.
export type ParticipationCounts = Record<NonActiveStatus, number>;

export const ZERO_PARTICIPATION_COUNTS: ParticipationCounts = {
  dropped: 0,
  eliminated: 0,
  disqualified: 0,
};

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
// tournament row is patched once at the end. Batches patch registrations
// concurrently (mapAsyncInBatches), and a get-then-patch of the tournament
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

  // Applies the accumulated change to the tournament. Read fresh rather than
  // from a caller's held Doc: the same transaction may already have patched
  // the tournament (a lifecycle change, the seat counter), and a stale base
  // would write the tally back wrong. Clamped like the seat counter so a
  // tally can never go negative.
  async apply(ctx: MutationCtx, tournamentId: Id<"tournaments">) {
    const delta = this.counts;
    if (
      delta.dropped === 0 &&
      delta.eliminated === 0 &&
      delta.disqualified === 0
    ) {
      return;
    }
    const tournament = await ctx.db.get(tournamentId);
    if (!tournament) {
      throw new Error("Tournament not found");
    }
    const current = tournament.participationCounts ?? ZERO_PARTICIPATION_COUNTS;
    await ctx.db.patch(tournamentId, {
      participationCounts: {
        dropped: Math.max(0, current.dropped + delta.dropped),
        eliminated: Math.max(0, current.eliminated + delta.eliminated),
        disqualified: Math.max(0, current.disqualified + delta.disqualified),
      },
      updatedAt: Date.now(),
    });
  }
}

// Writes the registration-row half of a transition. Every operation in this
// module funnels through here, so the transition contract (the union typing
// above) is enforced in exactly one place; what varies per operation is only
// how the standings copy is repaired afterwards. Single transitions reload
// the row. Cut and rewind batches already hold distinct fresh rows from a
// single range read and must leave room for the event-version lookup.
async function patchRegistrationRow(
  ctx: MutationCtx,
  existing: Doc<"tournamentRegistrations">,
  update: RegistrationStateArgs,
  delta: ParticipationCountDelta,
): Promise<{
  participationStatus: Doc<"tournamentRegistrations">["participationStatus"];
  updatedAt: number;
  tournamentId: Id<"tournaments">;
  // Whether the row entered or left the confirmed state, which is what the
  // payment-status mirror reads (setRegistrationState resyncs it then).
  crossedConfirmed: boolean;
}> {
  const registrationId = existing._id;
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
  // document legitimately clears its participationStatus. The standings copy
  // is another matter — see the guard in syncStatusOntoStandingsRow.
  const participationStatus =
    update.entryStatus === "confirmed" ? update.participationStatus : undefined;
  await ctx.db.patch(registrationId, {
    ...fields,
    ...(existing.admissionRevision &&
    (existing.entryStatus !== update.entryStatus ||
      existing.awaitingReview !== (awaitingReview || undefined))
      ? { admissionRevision: crypto.randomUUID() }
      : {}),
    ...(existing.waitlistTicket && update.entryStatus !== "waitlisted"
      ? { waitlistTicket: undefined }
      : {}),
    // Competitive status changes keep the same seat. Leaving it drops
    // its purchase, so a new admission cannot inherit an old payment.
    ...(update.entryStatus !== "confirmed" ? { seatOrderId: undefined } : {}),
    // A reused row is a different seat. Invalidate even an unresolved
    // revision so a delayed check-in cannot apply to the replacement.
    ...(existing.participationStatus === "active" &&
    participationStatus !== "active"
      ? {
          attendance: undefined,
          attendanceRevision: (existing.attendanceRevision ?? 0) + 1,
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
    else if (
      participationStatus &&
      participationStatus !== existing.participationStatus
    )
      await recordFact(ctx, existing.tournamentId, {
        kind: "participation_changed",
        registrationId,
        status: participationStatus,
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
  return {
    participationStatus,
    updatedAt,
    tournamentId: existing.tournamentId,
    crossedConfirmed:
      (existing.entryStatus === "confirmed") !==
      (update.entryStatus === "confirmed"),
  };
}

// Writes a new participation status through to a standings row, or returns
// undefined when the player has none to repair. Returns the row's resulting
// state so a batch can keep its held copy in step with disk.
async function syncStatusOntoStandingsRow(
  ctx: MutationCtx,
  participationStatus: Doc<"tournamentRegistrations">["participationStatus"],
  updatedAt: number,
  row: StandingsRowRef | undefined,
): Promise<StandingsRowRef | undefined> {
  if (!row) {
    return undefined;
  }
  // A registration leaving the confirmed state clears its participation
  // status (see patchRegistrationRow), but a standings row has no way to say
  // "no longer entered": every reader renders an absent status as "Active" —
  // the one thing a cancelled or rejected player is not — and the rewind
  // repair in deleteStandingsForReopenedRound would re-derive the same
  // "active" for a row whose registration is in no confirmed index range. No
  // stampable value is honest, and skipping the patch would freeze a stale
  // status instead, so a standings row implies a confirmed registration and
  // this refuses to break that invariant silently. Every non-confirmed
  // transition today runs in lifecycle "registration", where no standings
  // rows exist and the row lookup already came back empty; a caller adding
  // one that can reach a row (approval/rejection of a mid-play entry, a
  // mid-play cancel) trips this and must decide the row's fate explicitly —
  // keep the entry confirmed (e.g. "dropped"), or add a participation
  // operation that deletes or rewrites the player's standings in the same
  // transaction and skips this sync, the way restoreEliminationsForRewind
  // does. Checked before the unchanged-status short-circuit below: a row
  // whose stored status is absent (reads as active) would compare equal to
  // the cleared status and slip through exactly this case.
  if (participationStatus === undefined) {
    throw new Error(
      "Registration cannot leave the confirmed state while it holds a standings row: " +
        "standings render a missing participation status as active. Route the change " +
        "through a participation operation that deletes or rewrites the player's " +
        "standings in the same transaction, or keep the entry confirmed.",
    );
  }
  if (row.participationStatus === participationStatus) {
    return row;
  }
  await ctx.db.patch(row._id, { participationStatus, updatedAt });
  return { _id: row._id, participationStatus };
}

// A player's row in the tournament's latest completed round, found in a
// single document read.
//
// Standings rows are per-round snapshots, but the status shown beside a name
// ("Dropped", "Eliminated") has to be live: a status change lands BETWEEN
// rounds — a self-drop, an organizer drop or reinstate, the elimination batch
// a cut applies while the next phase's first round is being paired — always
// after the standings that display it were written. Refreshing the copy once
// per change keeps it exact without the player standings query having to
// re-derive it on every execution for every subscribed client.
//
// Which row: replaceStandingsForRound is the only writer, and it inserts one
// batch per round completion, so a player's most recently created row is their
// row in the tournament's latest completed round — the only round
// getLatestStandings ever reads. Rewinds delete the reopened round's rows, so
// the newest survivor is again the latest completed round's. A player with no
// rows at all (registered after the last round completed, so not yet ranked
// anywhere) has nothing to update.
async function latestStandingsRowFor(
  ctx: MutationCtx,
  registrationId: Id<"tournamentRegistrations">,
): Promise<StandingsRowRef | undefined> {
  return (
    await ctx.db
      .query("roundStandings")
      .withIndex("by_playerId", (q) => q.eq("playerId", registrationId))
      .order("desc")
      .take(1)
  )[0];
}

// A single player's transition: one registration patch, one standings-row
// lookup, one repair patch. The union typing makes illegal registration
// transitions unrepresentable; the standings copy follows automatically.
export async function setRegistrationState(
  ctx: MutationCtx,
  registrationId: Id<"tournamentRegistrations">,
  update: RegistrationStateArgs,
) {
  const delta = new ParticipationCountDelta();
  const registration = await ctx.db.get(registrationId);
  if (!registration) throw new Error("Registration not found");
  const { participationStatus, updatedAt, tournamentId, crossedConfirmed } =
    await patchRegistrationRow(ctx, registration, update, delta);
  if (participationStatus === "disqualified") {
    // More than a status stamp: the player gives up their place and
    // everyone below moves up one (CONTEXT.md "Disqualification (DQ)").
    await moveDisqualifiedToStandingsTail(ctx, tournamentId, registrationId);
  } else {
    await syncStatusOntoStandingsRow(
      ctx,
      participationStatus,
      updatedAt,
      await latestStandingsRowFor(ctx, registrationId),
    );
  }
  await delta.apply(ctx, tournamentId);
  // The payment-status mirror reads differently on a confirmed seat (a
  // closed unpaid order owes nothing there), so a row entering or leaving
  // the confirmed state re-derives it — an enrollment or free restore of a
  // cancelled entry whose checkout lapsed writes no order of its own.
  if (crossedConfirmed) {
    await syncRegistrationPaymentStatusFor(ctx, registrationId);
  }
}

function standingsRowsByPlayer(
  rows: ReadonlyArray<
    StandingsRowRef & { playerId: Id<"tournamentRegistrations"> }
  >,
): Map<Id<"tournamentRegistrations">, StandingsRowRef> {
  return new Map(
    rows.map((row) => [
      row.playerId,
      { _id: row._id, participationStatus: row.participationStatus },
    ]),
  );
}

// One row lookup per affected player. Right for the bracket-sized batches
// (fewer reads than a whole standings range); wrong for cut-sized ones,
// which go through eliminateNonQualifiers and cover the field in one range.
async function lookupStandingsRowsFor(
  ctx: MutationCtx,
  registrations: Doc<"tournamentRegistrations">[],
): Promise<Map<Id<"tournamentRegistrations">, StandingsRowRef>> {
  const rows = new Map<Id<"tournamentRegistrations">, StandingsRowRef>();
  await mapAsyncInBatches(
    registrations,
    DATABASE_IO_BATCH_SIZE,
    async (registration) => {
      const row = await latestStandingsRowFor(ctx, registration._id);
      if (row) {
        rows.set(registration._id, {
          _id: row._id,
          participationStatus: row.participationStatus,
        });
      }
    },
  );
  return rows;
}

// Applies one transition to a batch of registrations, repairing each player's
// standings copy from the held rows. A player absent from the map has no row
// in the latest completed round — exactly what the per-player lookup finds
// for a player with no standings at all. The tally change lands on the
// tournament once, after the batch.
async function applyStateBatch(
  ctx: MutationCtx,
  registrations: Doc<"tournamentRegistrations">[],
  update: RegistrationStateArgs,
  rows: Map<Id<"tournamentRegistrations">, StandingsRowRef>,
) {
  if (registrations.length === 0) {
    return;
  }
  const delta = new ParticipationCountDelta();
  await mapAsyncInBatches(
    registrations,
    DATABASE_IO_BATCH_SIZE,
    async (registration) => {
      const { participationStatus, updatedAt } = await patchRegistrationRow(
        ctx,
        registration,
        update,
        delta,
      );
      const synced = await syncStatusOntoStandingsRow(
        ctx,
        participationStatus,
        updatedAt,
        rows.get(registration._id),
      );
      // Keep the held copy in step with disk so a second change to the same
      // player inside one transaction still short-circuits on an unchanged
      // status.
      if (synced) {
        rows.set(registration._id, synced);
      }
    },
  );
  await delta.apply(ctx, registrations[0].tournamentId);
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
// stamp (unless one exists), so a later in-play reinstate restores them to
// eliminated instead of reviving them past the round that cut them.
async function applyEliminations(
  ctx: MutationCtx,
  args: {
    active: Doc<"tournamentRegistrations">[];
    droppedToStamp: Doc<"tournamentRegistrations">[];
    byRoundId: Id<"tournamentRounds">;
    rows: Map<Id<"tournamentRegistrations">, StandingsRowRef>;
  },
) {
  const now = Date.now();
  await applyStateBatch(
    ctx,
    args.active,
    {
      entryStatus: "confirmed",
      participationStatus: "eliminated",
      eliminatedByRoundId: args.byRoundId,
      updatedAt: now,
    },
    args.rows,
  );
  await applyStateBatch(
    ctx,
    args.droppedToStamp,
    {
      entryStatus: "confirmed",
      participationStatus: "dropped",
      eliminatedByRoundId: args.byRoundId,
      updatedAt: now,
    },
    args.rows,
  );
}

// Records a round's eliminations: the active players its results remove from
// play, and the already-dropped players whose elimination it also has to
// record (a dropped player who lost on games — their drop stands, the
// stamp keeps the loss on record).
//
// `byRoundId` must be the tournament's latest completed round. Both producers
// of eliminations satisfy that by construction — a bracket round's losers are
// recorded the moment the round completes — and it is what lands the
// standings-status repair on that round's rows. Each exit needs one row
// lookup, including drops before an opening no-cut bracket. A cut's
// field-sized batch goes through eliminateNonQualifiers instead.
export async function eliminatePlayers(
  ctx: MutationCtx,
  args: {
    active: Doc<"tournamentRegistrations">[];
    dropped: Doc<"tournamentRegistrations">[];
    byRoundId: Id<"tournamentRounds">;
  },
) {
  const droppedToStamp = unstampedDrops(args.dropped);
  const rows = await lookupStandingsRowsFor(ctx, [
    ...args.active,
    ...droppedToStamp,
  ]);
  await applyEliminations(ctx, {
    active: args.active,
    droppedToStamp,
    byRoundId: args.byRoundId,
    rows,
  });
}

// Applies the elimination side of a cut (see the stamping invariant in
// model/cutoffs.ts): every active player outside the qualifiers is
// eliminated, and every dropped non-qualifier gets an elimination record, so
// no reinstate can grow the field past the cut it was drawn to.
//
// The cut is drawn from the round it stamps, and generateNextRound only
// reaches here with that round completed and the next one not yet played, so
// it is the tournament's latest completed round — the one whose standings
// carry the denormalized status. A partition that walked those standings
// hands back the active players outside the cut and the rows it walked, so
// nothing is re-read here; a seat-decided cut read neither, so both are
// fetched now — one roster range and one standings range for the whole batch
// either way.
export async function eliminateNonQualifiers(
  ctx: MutationCtx,
  tournament: Doc<"tournaments">,
  cut: CutoffPartition,
  eliminatedByRoundId: Id<"tournamentRounds">,
) {
  const { activeNonQualifiers, rows } = cut.elimination
    ? {
        activeNonQualifiers: cut.elimination.activeNonQualifiers,
        rows: standingsRowsByPlayer(cut.elimination.standings),
      }
    : await seatDecidedElimination(ctx, tournament, cut, eliminatedByRoundId);
  await applyEliminations(ctx, {
    active: activeNonQualifiers,
    droppedToStamp: unstampedDrops(cut.droppedNonQualifiers),
    byRoundId: eliminatedByRoundId,
    rows,
  });
}

// The elimination side of a cut whose partition never read the standings or
// the active roster (a live player meeting's seats decided it): everyone
// active outside the qualifying seats, plus the cut round's standings rows
// for the status repair.
async function seatDecidedElimination(
  ctx: MutationCtx,
  tournament: Doc<"tournaments">,
  cut: CutoffPartition,
  eliminatedByRoundId: Id<"tournamentRounds">,
) {
  const qualifierIds = new Set(
    cut.qualifiers.map((registration) => registration._id),
  );
  const [active, standings] = await Promise.all([
    activeRegistrations(ctx, tournament._id),
    standingsInRankOrder(ctx, eliminatedByRoundId),
  ]);
  return {
    activeNonQualifiers: active.filter(
      (registration) => !qualifierIds.has(registration._id),
    ),
    rows: standingsRowsByPlayer(standings),
  };
}

// Undoes the participation consequences of the rounds a rewind removes or
// reopens, and repairs the standings the rewind promotes back to "latest
// completed" — one operation, because only one internal ordering makes it
// correct.
//
// The registration restores run first, with no standings sync at all: the
// rows a sync would patch are the reopened round's — the latest completed
// round while this runs — and the deletion below throws every one of them
// away in the same transaction. Then deleteStandingsForReopenedRound deletes
// those rows and rebuilds the promoted round's denormalized statuses from
// the live registrations, which is exactly why it must run after the
// restores: run first, it would stamp the promoted rows from still-stale
// registrations. With no reopened round the tournament has no completed
// round and therefore no standings row anywhere, so there is nothing to
// delete or repair either way.
export async function restoreEliminationsForRewind(
  ctx: MutationCtx,
  tournament: Doc<"tournaments">,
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
  const confirmedWithStatus = (
    participationStatus: "eliminated" | "dropped" | "disqualified",
  ) =>
    ctx.db
      .query("tournamentRegistrations")
      .withIndex(
        "by_tournamentId_and_entryStatus_and_participationStatus",
        (q) =>
          q
            .eq("tournamentId", tournament._id)
            .eq("entryStatus", "confirmed")
            .eq("participationStatus", participationStatus),
      )
      .take(MAX_TOURNAMENT_PLAYERS);
  const [eliminated, dropped, disqualified] = await Promise.all([
    confirmedWithStatus("eliminated"),
    confirmedWithStatus("dropped"),
    confirmedWithStatus("disqualified"),
  ]);
  const restored = eliminated.filter(
    (registration) =>
      registration.eliminatedByRoundId !== undefined &&
      sourceIds.has(registration.eliminatedByRoundId),
  );
  // Dropped and disqualified players can carry a preserved elimination (a
  // drop or disqualification after being eliminated). The rewind undoes the
  // elimination but the drop or disqualification stands, so only the stale
  // round reference is cleared.
  const clearedRemovals = [...dropped, ...disqualified].filter(
    (registration) =>
      registration.eliminatedByRoundId !== undefined &&
      sourceIds.has(registration.eliminatedByRoundId),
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
    await deleteStandingsForReopenedRound(
      ctx,
      tournament,
      rounds.reopenedRound,
    );
  }
}
