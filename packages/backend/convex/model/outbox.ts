import type { Infer } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { fact } from "../outboxValues";
import { setReminderClock, tournamentClock } from "./clock";

type Fact = Infer<typeof fact>;
const correlations = new WeakMap<MutationCtx, string>();

// One mutation can change multiple entities (e.g. start, pair, award a bye,
// publish). Group its facts without relying on timestamps or the audit log.
function correlationId(ctx: MutationCtx) {
  let id = correlations.get(ctx);
  if (!id) {
    id = crypto.randomUUID();
    correlations.set(ctx, id);
  }
  return id;
}

export async function latestVersion(ctx: QueryCtx, stream: string) {
  const prior = await ctx.db
    .query("domainEvents")
    .withIndex("by_stream_and_version", (q) => q.eq("stream", stream))
    .order("desc")
    .first();
  return prior?.version ?? 0;
}

// A dropped player can keep a bye seat. Reinstatement restores access to it,
// but cannot revive an alert from before the player became eligible again.
export async function alertBoundary(ctx: QueryCtx, ownerId: Id<"tournaments">) {
  return (
    await ctx.db
      .query("domainEvents")
      .withIndex("by_ownerId", (q) => q.eq("ownerId", ownerId))
      .order("desc")
      .first()
  )?._creationTime;
}
export async function renewCaptureEligibility(
  ctx: MutationCtx,
  registration: Doc<"tournamentRegistrations">,
) {
  await ctx.db.patch("tournamentRegistrations", registration._id, {
    alertsAfter: await alertBoundary(ctx, registration.tournamentId),
  });
  const route = await ctx.db
    .query("captureRoutes")
    .withIndex("by_registrationId", (q) =>
      q.eq("registrationId", registration._id),
    )
    .unique();
  if (route)
    await ctx.db.patch("captureRoutes", route._id, {
      afterPublication: await latestVersion(ctx, registration.tournamentId),
    });
}

// A field-sized transition already holds each distinct registration. Write
// the returned version with the status in that same patch. Opening a range
// per stream here would exhaust the transaction budget on a full cut.
export async function recordParticipationChange(
  ctx: MutationCtx,
  registration: Doc<"tournamentRegistrations">,
  status: NonNullable<Doc<"tournamentRegistrations">["participationStatus"]>,
) {
  const version = (registration.factVersion ?? 0) + 1;
  await insertFact(ctx, registration.tournamentId, registration._id, version, {
    kind: "participation_changed",
    registrationId: registration._id,
    status,
  });
  return version;
}

async function insertFact(
  ctx: MutationCtx,
  ownerId: Doc<"domainEvents">["ownerId"],
  stream: string,
  version: number,
  fact: Fact,
  occurredAt = Date.now(),
) {
  return await ctx.db.insert("domainEvents", {
    ownerId,
    stream,
    version,
    occurredAt,
    schemaVersion: 1,
    correlationId: correlationId(ctx),
    fact,
  });
}

export async function recordFact(
  ctx: MutationCtx,
  ownerId: Doc<"domainEvents">["ownerId"],
  fact: Fact,
) {
  // Publications share the tournament stream so capture enrollment can
  // exclude everything through its last observed release atomically.
  const stream =
    "invitationId" in fact
      ? fact.invitationId
      : "registrationId" in fact
        ? fact.registrationId
        : "matchId" in fact
          ? fact.matchId
          : "roundId" in fact &&
              fact.roundId &&
              fact.kind !== "pairings_published" &&
              fact.kind !== "tournament_started"
            ? fact.roundId
            : ownerId;
  const version = 1 + (await latestVersion(ctx, stream));
  if ("registrationId" in fact) {
    const id = ctx.db.normalizeId(
      "tournamentRegistrations",
      fact.registrationId,
    );
    if (id)
      await ctx.db.patch("tournamentRegistrations", id, {
        factVersion: version,
      });
  }
  const occurredAt = Date.now();
  const eventId = await insertFact(
    ctx,
    ownerId,
    stream,
    version,
    fact,
    occurredAt,
  );

  if (fact.kind === "invitation_requested") return eventId;

  // Only consumers with actual work need a cursor. Future channels get
  // their own rows and jobs; no other consumer waits on provider I/O.
  const pairing =
    fact.kind === "pairings_published" && fact.release !== "completion";
  const clock =
    fact.kind === "timer_changed" || fact.kind === "reminder_schedule_changed";
  const table =
    fact.kind === "extension_changed" || fact.kind === "table_reopened";
  if (
    !pairing &&
    !clock &&
    !table &&
    fact.kind !== "tournament_started" &&
    fact.kind !== "round_started" &&
    fact.kind !== "check_in_started"
  )
    return eventId;
  const tournamentId = ctx.db.normalizeId("tournaments", ownerId);
  if (!tournamentId) throw new Error("Expected a tournament");
  const tournament = await ctx.db.get("tournaments", tournamentId);
  if (!tournament || tournament.pendingCleanup) return eventId;
  if (clock) await setReminderClock(ctx, tournamentId, eventId);
  const timer =
    fact.kind === "timer_changed"
      ? fact.timer
      : clock || table
        ? (await tournamentClock(ctx, tournamentId)).roundTimer
        : undefined;
  if ((clock || table) && timer?.kind !== "running") return eventId;
  // Preserve F13's synthetic rehearsal without enabling player reminders.
  if (
    pairing ||
    ((clock || table) && tournament.reminderMinutes === undefined)
  ) {
    const capture = await ctx.db
      .query("captureRoutes")
      .withIndex("by_ownerId", (q) => q.eq("ownerId", tournamentId))
      .first();
    if (!capture && !pairing) return eventId;
    if (!capture && !(await ctx.db.query("pushDevices").first()))
      return eventId;
  }
  if (table) {
    await ctx.scheduler.runAfter(0, internal.outbox.checkDeadline, {
      matchId: fact.matchId,
    });
    return eventId;
  }
  if (fact.kind === "tournament_started" && tournament.autoPublishPairings)
    return eventId;
  if (
    (fact.kind === "tournament_started" ||
      fact.kind === "round_started" ||
      fact.kind === "check_in_started") &&
    !(await ctx.db.query("pushDevices").first())
  )
    return eventId;
  const dueAt =
    clock && timer?.kind === "running"
      ? Math.max(
          occurredAt,
          timer.endsAt + (tournament.reminderMinutes ?? 0) * 60000,
        )
      : occurredAt;
  const id = await ctx.db.insert("outboxConsumers", {
    ownerId: tournamentId,
    eventId,
    consumer: pairing
      ? "pairing_push"
      : clock
        ? "result_deadline"
        : fact.kind === "round_started"
          ? "round_push"
          : fact.kind === "check_in_started"
            ? "check_in_push"
            : "start_push",
    cursor: null,
    dueAt,
  });
  await ctx.scheduler.runAt(dueAt, internal.outbox.fanOut, { id });
  return eventId;
}

export async function recordPairing(
  ctx: MutationCtx,
  tournament: Doc<"tournaments">,
  roundId: Id<"tournamentRounds">,
  startsPlay: boolean,
) {
  if (startsPlay)
    await recordFact(ctx, tournament._id, {
      kind: "tournament_started",
      roundId,
    });
  await recordFact(ctx, tournament._id, {
    kind: "pairings_generated",
    roundId,
  });
  if (tournament.autoPublishPairings)
    await recordFact(ctx, tournament._id, {
      kind: "pairings_published",
      roundId,
      release: "automatic",
    });
}
