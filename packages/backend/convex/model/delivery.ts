import { extendRoundTimer } from "@paper-pairings/shared/timer-utils";
import type { Infer } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type {
  confirmation as confirmationValidator,
  outcome,
  suppression,
} from "../outboxValues";
import { checkMail } from "./invitationMail";
import { latestVersion, recordFact } from "./outbox";
import { currentMatchForPlayer } from "./playerView";
import { registrationForUser } from "./registrations";
import { isPairingsVisibleToPlayers, matchPlayers } from "./tournaments";

type Delivery = Doc<"deliveries">;
type Outcome = Infer<typeof outcome>;
const minute = 60_000;
const leaseMs = 15_000;
const slots = 8;
const pageSize = 16;

// Capture has no provider deduplication guarantee. Its stable provider key is
// the logical delivery ID. Installation IDs are synthetic, never raw tokens.
export async function configureCapture(
  ctx: MutationCtx,
  registrationId: Id<"tournamentRegistrations">,
  enabled: boolean,
  response: Outcome,
  retryAfterMs?: number,
) {
  const registration = await ctx.db.get(registrationId);
  if (!registration) throw new Error("Missing registration");
  const ownerId = registration.tournamentId;
  const userId = (await ctx.db.get(registration.participantId))?.userId;
  const tournament = await ctx.db.get(ownerId);
  if (!userId || !tournament || tournament.pendingCleanup)
    throw new Error("Capture requires an account and tournament");
  if (
    retryAfterMs !== undefined &&
    (!Number.isSafeInteger(retryAfterMs) || retryAfterMs < 0)
  )
    throw new Error("Invalid delay");
  const existing = await routeFor(ctx, registrationId);
  // Changing the simulated provider outcome keeps the installation and
  // publication boundary intact. Opt-out or transfer invalidates old attempts.
  if (
    existing &&
    existing.enabled === enabled &&
    existing.userId === userId &&
    existing.participantId === registration.participantId
  ) {
    await ctx.db.patch(existing._id, { response, retryAfterMs });
    return existing._id;
  }
  const route = {
    ownerId,
    registrationId,
    userId,
    participantId: registration.participantId,
    enabled,
    response,
    retryAfterMs,
    tokenVersion: (existing?.tokenVersion ?? 0) + 1,
    afterPublication: await latestVersion(ctx, ownerId),
  };
  if (existing) {
    await ctx.db.replace(existing._id, route);
    return existing._id;
  }
  return ctx.db.insert("captureRoutes", route);
}

function routeFor(
  ctx: QueryCtx,
  registrationId: Id<"tournamentRegistrations">,
) {
  return ctx.db
    .query("captureRoutes")
    .withIndex("by_registrationId", (q) =>
      q.eq("registrationId", registrationId),
    )
    .unique();
}

// Capture rehearsal only. Record the outstanding-result fact at the live
// adjusted deadline. F16 owns offsets, recipient policy and reminder sends.
// Rechecking from current anchors makes stale timer and extension jobs safe.
export async function checkDeadline(
  ctx: MutationCtx,
  matchId: Id<"tournamentMatches">,
) {
  const match = await ctx.db.get(matchId);
  if (
    !match ||
    match.tableEmpty ||
    match.matchStatus !== "upcoming" ||
    match.currentResultRevisionId ||
    match.tableNumber === undefined
  )
    return;
  const tournament = await ctx.db.get(match.tournamentId);
  if (
    !tournament ||
    tournament.pendingCleanup ||
    tournament.lifecycle !== "in_progress"
  )
    return;
  const timer = extendRoundTimer(tournament.roundTimer, match.timeExtension);
  const roundId = match.tournamentRoundId;
  if (timer?.kind !== "running" || timer.roundId !== roundId) return;
  const round = await ctx.db.get(roundId);
  if (
    !round ||
    round.roundStatus !== "in_progress" ||
    !isPairingsVisibleToPlayers(round)
  )
    return;
  if (timer.endsAt > Date.now()) {
    await ctx.scheduler.runAt(timer.endsAt, internal.outbox.checkDeadline, {
      matchId,
    });
    return;
  }
  const prior = await ctx.db
    .query("domainEvents")
    .withIndex("by_stream_and_fact_kind", (q) =>
      q.eq("stream", matchId).eq("fact.kind", "reminder_due"),
    )
    .unique();
  if (!prior)
    await recordFact(ctx, match.tournamentId, {
      kind: "reminder_due",
      roundId,
      matchId,
      deadline: timer.endsAt,
    });
}

// Published matches have immutable seats. A Claim or an installation enabled
// during the walk cannot join the publication's original audience.
export async function fanOutPage(ctx: MutationCtx, id: Id<"outboxConsumers">) {
  const job = await ctx.db.get(id);
  if (!job || job.dueAt === undefined || job.dueAt > Date.now()) return;
  const event = await ctx.db.get(job.eventId);
  const tournament = await ctx.db.get(job.ownerId);
  if (
    !event ||
    !tournament ||
    tournament.pendingCleanup ||
    (event.fact.kind !== "pairings_published" &&
      event.fact.kind !== "timer_changed") ||
    (event.fact.kind === "timer_changed" &&
      (tournament.roundTimer?.kind !== "running" ||
        tournament.roundTimer.roundId !== event.fact.roundId ||
        event.fact.timer?.kind !== "running" ||
        tournament.roundTimer.endsAt !== event.fact.timer.endsAt))
  ) {
    await ctx.db.patch(id, { dueAt: undefined });
    return;
  }
  const roundId = event.fact.roundId;
  const page = await ctx.db
    .query("tournamentMatches")
    .withIndex("by_tournamentRoundId", (q) =>
      q.eq("tournamentRoundId", roundId),
    )
    .paginate({ cursor: job.cursor, numItems: pageSize });
  for (const match of page.page) {
    if (job.consumer === "result_deadline") {
      await checkDeadline(ctx, match._id);
      continue;
    }
    for (const { playerId: registrationId } of await matchPlayers(
      ctx,
      match._id,
    )) {
      const route = await routeFor(ctx, registrationId);
      if (
        !route?.enabled ||
        route.ownerId !== job.ownerId ||
        route.afterPublication >= event.version
      )
        continue;
      const existing = await ctx.db
        .query("deliveries")
        .withIndex("by_roundId_and_registrationId_and_channel", (q) =>
          q
            .eq("roundId", roundId)
            .eq("registrationId", registrationId)
            .eq("channel", "push"),
        )
        .unique();
      if (existing) continue;
      await ctx.db.insert("deliveries", {
        ownerId: job.ownerId,
        eventId: event._id,
        registrationId,
        roundId,
        matchId: match._id,
        installationId: route._id,
        tokenVersion: route.tokenVersion,
        channel: "push",
        state: "ready",
        attempt: 0,
        handoffs: 0,
        dueAt: event.occurredAt,
        expiresAt: event.occurredAt + minute,
      });
    }
  }
  await ctx.db.patch(id, {
    cursor: page.continueCursor,
    dueAt: page.isDone ? undefined : Date.now(),
  });
  if (!page.isDone)
    await ctx.scheduler.runAfter(0, internal.outbox.fanOut, { id });
  if (job.consumer === "pairing_push")
    await ctx.scheduler.runAfter(0, internal.outbox.pump, {});
}

export function byState(ctx: QueryCtx, state: Delivery["state"]) {
  return ctx.db
    .query("deliveries")
    .withIndex("by_state_and_dueAt", (q) => q.eq("state", state));
}
export function pendingPages(ctx: QueryCtx) {
  return ctx.db
    .query("outboxConsumers")
    .withIndex("by_dueAt", (q) => q.gt("dueAt", undefined));
}
export function currentAttempt(ctx: QueryCtx, d: Delivery) {
  return ctx.db
    .query("deliveryAttempts")
    .withIndex("by_deliveryId_and_attempt", (q) =>
      q.eq("deliveryId", d._id).eq("attempt", d.attempt),
    )
    .unique();
}

// The indexed lease set is also the concurrency limit. Concurrent pumps
// conflict transactionally on the same ranges and cannot overbook the pool.
export async function pump(ctx: MutationCtx) {
  const now = Date.now();
  let available = slots;
  for (const state of ["leased", "sending"] as const) {
    for (const d of await byState(ctx, state).take(slots)) {
      if (d.dueAt! > now) {
        available--;
        continue;
      }
      const attempt = await currentAttempt(ctx, d);
      if (!attempt) continue;
      // A lost worker before handoff is safe to replace. After the boundary
      // we cannot tell whether the provider already accepted the request.
      const uncertain = state === "sending";
      await ctx.db.patch(attempt._id, {
        finishedAt: now,
        outcome: uncertain ? "uncertain" : "abandoned",
        retryAt: uncertain ? undefined : now,
      });
      await ctx.db.patch(d._id, {
        state: uncertain ? "parked" : "ready",
        dueAt: uncertain ? undefined : now,
      });
    }
  }
  if (available <= 0) return;
  const due = await ctx.db
    .query("deliveries")
    .withIndex("by_state_and_dueAt", (q) =>
      q.eq("state", "ready").lte("dueAt", now),
    )
    .take(available);
  let skipped = false;
  for (const d of due) {
    if (now >= d.expiresAt) {
      skipped = true;
      await ctx.db.patch(d._id, {
        state: "suppressed",
        suppression: "expired",
        dueAt: undefined,
      });
      continue;
    }
    const owner = await ctx.db.get(d.ownerId);
    if (!owner || ("pendingCleanup" in owner && owner.pendingCleanup)) {
      skipped = true;
      await ctx.db.patch(d._id, {
        state: "suppressed",
        suppression: "access",
        dueAt: undefined,
      });
      continue;
    }
    const attempt = d.attempt + 1;
    await ctx.db.patch(d._id, {
      state: "leased",
      attempt,
      dueAt: now + leaseMs,
    });
    await ctx.db.insert("deliveryAttempts", {
      ownerId: d.ownerId,
      deliveryId: d._id,
      attempt,
      installationId: d.channel === "push" ? d.installationId : undefined,
      tokenVersion: d.channel === "push" ? d.tokenVersion : undefined,
      startedAt: now,
    });
    await ctx.scheduler.runAfter(0, internal.outbox.dispatch, {
      id: d._id,
      attempt,
    });
  }
  // A skipped delivery has no worker to release its slot and continue.
  if (skipped && due.length === available)
    await ctx.scheduler.runAfter(0, internal.outbox.pump, {});
}

type Suppression = Infer<typeof suppression>;
async function check(
  ctx: QueryCtx,
  d: Extract<Delivery, { channel: "push" }>,
): Promise<
  | Suppression
  | {
      response: Outcome;
      retryAfterMs?: number;
      table: number | null;
      round: number;
    }
> {
  if (Date.now() >= d.expiresAt) return "expired";
  const tournament = await ctx.db.get(d.ownerId);
  if (
    !tournament ||
    tournament.pendingCleanup ||
    tournament.lifecycle !== "in_progress"
  )
    return "access";
  const route = await ctx.db.get(d.installationId);
  if (
    !route?.enabled ||
    route.registrationId !== d.registrationId ||
    route.ownerId !== d.ownerId ||
    route.tokenVersion !== d.tokenVersion
  )
    return "destination";
  const publication = await ctx.db.get(d.eventId);
  if (!publication || route.afterPublication >= publication.version)
    return "access";
  const registration = await registrationForUser(ctx, d.ownerId, route.userId);
  if (
    !registration ||
    registration._id !== d.registrationId ||
    registration.participantId !== route.participantId ||
    registration.entryStatus !== "confirmed" ||
    registration.participationStatus !== "active" ||
    !(await ctx.db.get(route.userId))
  )
    return "access";
  const round = await ctx.db.get(d.roundId);
  if (!round || round.alertsRetired || round.tournamentId !== d.ownerId)
    return "assignment";
  // Use the same released view as the signed-in player. Never construct an
  // alert from the organizer pairing sheet or the historical event.
  const view = await currentMatchForPlayer(ctx, tournament, registration);
  if (view.kind !== "match" || view.match._id !== d.matchId)
    return "assignment";
  if (!view.me.isBye && view.match.tableNumber === null) return "assignment";
  if (!view.me.isBye && view.match.matchStatus !== "upcoming")
    return "finished";
  return {
    response: route.response,
    retryAfterMs: route.retryAfterMs,
    table: view.me.isBye ? null : view.match.tableNumber,
    round: view.round.roundNumber,
  };
}

export async function handoff(
  ctx: MutationCtx,
  id: Delivery["_id"],
  attempt: number,
) {
  const d = await ctx.db.get(id);
  if (
    !d ||
    d.state !== "leased" ||
    d.attempt !== attempt ||
    d.dueAt! <= Date.now()
  )
    return null;
  const row = await currentAttempt(ctx, d);
  if (!row) return null;
  const result =
    d.channel === "email" ? await checkMail(ctx, d) : await check(ctx, d);
  if (typeof result === "string") {
    await ctx.db.patch(id, {
      state: "suppressed",
      suppression: result,
      dueAt: undefined,
    });
    await ctx.db.patch(row._id, {
      outcome: "suppressed",
      finishedAt: Date.now(),
    });
    await ctx.scheduler.runAfter(0, internal.outbox.pump, {});
    return null;
  }
  await ctx.db.patch(id, {
    state: "sending",
    handoffs: d.handoffs + 1,
    dueAt: Date.now() + leaseMs,
  });
  await ctx.db.patch(row._id, {
    handoffAt: Date.now(),
    capture:
      "round" in result
        ? { round: result.round, table: result.table }
        : undefined,
  });
  return { ...result, key: id };
}

export function retryAt(
  kind: "pairing" | "invitation",
  failure: number,
  now: number,
  expiresAt: number,
  providerDelay = 0,
) {
  const delay = (
    kind === "pairing" ? [10_000] : [minute, 5 * minute, 30 * minute]
  )[failure - 1];
  if (delay === undefined) return undefined;
  const due = now + Math.max(delay, providerDelay);
  return due < expiresAt ? due : undefined;
}

export async function finish(
  ctx: MutationCtx,
  id: Delivery["_id"],
  attempt: number,
  response: Outcome,
  retryAfterMs?: number,
  providerRef?: string,
) {
  const d = await ctx.db.get(id);
  if (
    !d ||
    d.state !== "sending" ||
    d.attempt !== attempt ||
    d.dueAt! <= Date.now()
  )
    return;
  const row = await currentAttempt(ctx, d);
  if (!row) return;
  const now = Date.now();
  const dueAt =
    response === "temporary"
      ? retryAt(
          d.channel === "email" ? "invitation" : "pairing",
          d.handoffs,
          now,
          d.expiresAt,
          retryAfterMs,
        )
      : undefined;
  const state =
    response === "accepted"
      ? "accepted"
      : response === "uncertain"
        ? "parked"
        : dueAt !== undefined
          ? "ready"
          : "failed";
  await ctx.db.patch(row._id, {
    finishedAt: now,
    outcome: response,
    providerRef: response === "accepted" ? (providerRef ?? id) : undefined,
    retryAt: dueAt,
  });
  await ctx.db.patch(id, {
    state,
    dueAt,
    retryNotBefore:
      response === "temporary" && retryAfterMs !== undefined
        ? now + retryAfterMs
        : undefined,
  });
  if (dueAt !== undefined)
    await ctx.scheduler.runAt(dueAt, internal.outbox.pump, {});
  await ctx.scheduler.runAfter(0, internal.outbox.pump, {});
}

// A receipt proves acceptance, even when final delivery failed. Confirmation
// wins over a reordered failure. Neither can initiate another send.
export async function reconcile(
  ctx: MutationCtx,
  id: Delivery["_id"],
  attempt: number,
  confirmation: Infer<typeof confirmationValidator>,
  providerRef?: string,
) {
  const d = await ctx.db.get(id);
  if (
    !d ||
    d.attempt !== attempt ||
    !["sending", "accepted", "parked"].includes(d.state) ||
    d.confirmation === "confirmed" ||
    d.confirmation === confirmation
  )
    return;
  const row = await currentAttempt(ctx, d);
  if (!row || row.handoffAt === undefined) return;
  await ctx.db.patch(row._id, {
    providerRef: providerRef ?? id,
    confirmation,
    finishedAt: row.finishedAt ?? Date.now(),
    outcome: row.outcome ?? "accepted",
  });
  await ctx.db.patch(id, { state: "accepted", confirmation, dueAt: undefined });
  if (d.state === "sending")
    await ctx.scheduler.runAfter(0, internal.outbox.pump, {});
}

export async function requeue(ctx: MutationCtx, id: Delivery["_id"]) {
  const d = await ctx.db.get(id);
  if (!d || d.state !== "failed" || Date.now() >= d.expiresAt) return false;
  const result =
    d.channel === "email" ? await checkMail(ctx, d) : await check(ctx, d);
  if (typeof result === "string") {
    await ctx.db.patch(id, { state: "suppressed", suppression: result });
    return false;
  }
  if (d.retryNotBefore !== undefined && d.retryNotBefore > Date.now())
    return false;
  await ctx.db.patch(id, { state: "ready", dueAt: Date.now() });
  await ctx.scheduler.runAfter(0, internal.outbox.pump, {});
  return true;
}
