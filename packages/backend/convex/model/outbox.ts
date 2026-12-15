import type { Infer } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { fact } from "../outboxValues";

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
export async function renewCaptureEligibility(
  ctx: MutationCtx,
  registration: Doc<"tournamentRegistrations">,
) {
  const route = await ctx.db
    .query("captureRoutes")
    .withIndex("by_registrationId", (q) =>
      q.eq("registrationId", registration._id),
    )
    .unique();
  if (route)
    await ctx.db.patch(route._id, {
      afterPublication: await latestVersion(ctx, registration.tournamentId),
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
              fact.kind !== "pairings_published" &&
              fact.kind !== "tournament_started"
            ? fact.roundId
            : ownerId;
  const version = 1 + (await latestVersion(ctx, stream));
  const occurredAt = Date.now();
  const eventId = await ctx.db.insert("domainEvents", {
    ownerId,
    stream,
    version,
    occurredAt,
    schemaVersion: 1,
    correlationId: correlationId(ctx),
    fact,
  });

  if (fact.kind === "invitation_requested") return eventId;

  // Only consumers with actual work need a cursor. Future channels get
  // their own rows and jobs; no other consumer waits on provider I/O.
  const pairing =
    fact.kind === "pairings_published" && fact.release !== "completion";
  const deadline =
    fact.kind === "timer_changed" && fact.timer?.kind === "running"
      ? fact.timer.endsAt
      : null;
  if (
    !pairing &&
    deadline === null &&
    fact.kind !== "extension_changed" &&
    fact.kind !== "table_reopened"
  )
    return;
  const tournamentId = ctx.db.normalizeId("tournaments", ownerId);
  if (!tournamentId) throw new Error("Publication needs a tournament");
  const route = await ctx.db
    .query("captureRoutes")
    .withIndex("by_ownerId", (q) => q.eq("ownerId", tournamentId))
    .first();
  if (!route) return;
  if (fact.kind === "extension_changed" || fact.kind === "table_reopened") {
    await ctx.scheduler.runAfter(0, internal.outbox.checkDeadline, {
      matchId: fact.matchId,
    });
    return;
  }
  const dueAt = deadline ?? occurredAt;
  const id = await ctx.db.insert("outboxConsumers", {
    ownerId: tournamentId,
    eventId,
    consumer: pairing ? "pairing_push" : "result_deadline",
    cursor: null,
    dueAt,
  });
  await ctx.scheduler.runAt(dueAt, internal.outbox.fanOut, { id });
}

export async function recordPairing(
  ctx: MutationCtx,
  tournament: Doc<"tournaments">,
  roundId: Id<"tournamentRounds">,
  first: boolean,
) {
  if (first)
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
