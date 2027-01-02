import { choices, preferred, retire, liveEnvironment } from "./push";
import { schedule } from "./reminders";
import { tournamentClock } from "./clock";
import { resultsAudience } from "./publication";
import type { Infer } from "convex/values";
import type { categories } from "../pushValues";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type {
  confirmation as confirmationValidator,
  outcome,
  suppression,
} from "../outboxValues";
import { checkMail } from "./invitationMail";
import { checkInDeadline } from "./lineEntries";
import { latestVersion, recordFact } from "./outbox";
import { playerViewWithRows } from "./playerView";
import { registrationForUser } from "./registrations";
import { isPairingsVisibleToPlayers, matchPlayers } from "./tournaments";

type Delivery = Doc<"deliveries">;
type PushDelivery = Extract<Delivery, { channel: "push" }>;
type Outcome = Infer<typeof outcome>;
const minute = 60_000;
export const leaseMs = 15_000;
// Keep slow mail from filling the action scheduler. Count push leases per
// recipient even when several share a single provider request.
export const deliverySlots = { push: 64, email: 4 } as const;
export const pushBatchSize = 16;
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
  const registration = await ctx.db.get(
    "tournamentRegistrations",
    registrationId,
  );
  if (!registration) throw new Error("Missing registration");
  const ownerId = registration.tournamentId;
  const userId = (await ctx.db.get("participants", registration.participantId))
    ?.userId;
  const tournament = await ctx.db.get("tournaments", ownerId);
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
    await ctx.db.patch("captureRoutes", existing._id, {
      response,
      retryAfterMs,
    });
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
    await ctx.db.replace("captureRoutes", existing._id, route);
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

type Categories = Infer<typeof categories>;
type Event = Doc<"domainEvents">;
type Tournament = Doc<"tournaments">;
type Match = Doc<"tournamentMatches">;

async function enqueue(
  ctx: MutationCtx,
  tournament: Tournament,
  event: Event,
  round: Doc<"tournamentRounds">,
  registration: Doc<"tournamentRegistrations">,
  notice: keyof Categories,
  match?: Match,
  key?: string,
) {
  const registrationId = registration._id;
  const userId = (await ctx.db.get("participants", registration.participantId))
    ?.userId;
  if (
    !userId ||
    registration.entryStatus !== "confirmed" ||
    registration.tournamentId !== tournament._id ||
    registration._creationTime > event._creationTime ||
    (registration.alertsAfter ?? 0) >= event._creationTime ||
    registration.lateEntry?.roundIds.includes(round._id)
  )
    return;
  const capture =
    notice === "pairing" ? await routeFor(ctx, registrationId) : null;
  const combined =
    notice === "pairing" &&
    round.roundNumber === 1 &&
    event.fact.kind === "pairings_published" &&
    event.fact.release === "automatic" &&
    // A drafted event started when its first draft was seated.
    (await ctx.db.get("tournamentPhases", round.tournamentPhaseId))
      ?.draftStatus === undefined;
  const route = capture ?? (await preferred(ctx, userId, event._creationTime));
  if (!route) return;
  if (capture) {
    if (
      !capture.enabled ||
      capture.afterPublication >= event.version ||
      capture.userId !== userId
    )
      return;
  } else {
    if (registration.participationStatus !== "active") return;
    const { push } = (await choices(ctx, userId, tournament._id)).effective;
    if (!push[notice] && !(combined && push.tournament)) return;
  }
  const roundId = round._id;
  const existing = await ctx.db
    .query("deliveries")
    .withIndex(
      "by_roundId_and_registrationId_and_channel_and_notice_and_matchId",
      (q) => {
        const range = q
          .eq("roundId", roundId)
          .eq("registrationId", registrationId)
          .eq("channel", "push")
          .eq("notice", notice);
        return notice === "reminder" ? range.eq("matchId", match?._id) : range;
      },
    )
    .unique();
  const values = {
    ownerId: tournament._id,
    eventId: event._id,
    registrationId,
    userId,
    roundId,
    matchId: match?._id,
    installationId: route._id,
    tokenVersion: route.tokenVersion,
    notice,
    combined,
    simulated: !!capture || !liveEnvironment(),
    schedule: key,
    channel: "push" as const,
    state: "ready" as const,
    dueAt: event.occurredAt,
    expiresAt: event.occurredAt + minute,
    suppression: undefined,
  };
  if (existing) {
    // Keep a single logical reminder across clock changes. A refusal can
    // consume the remaining retry, but never reset the handoff budget.
    if (
      notice !== "reminder" ||
      existing.channel !== "push" ||
      existing.schedule === key ||
      existing.userId !== userId ||
      existing.handoffs >= 2 ||
      !["ready", "leased", "suppressed", "sending", "failed"].includes(
        existing.state,
      ) ||
      (existing.state === "failed" &&
        (await currentAttempt(ctx, existing))?.outcome !== "temporary") ||
      // Expiry is scoped to the old deadline just like a schedule mismatch.
      (existing.state === "suppressed" &&
        existing.suppression !== "schedule" &&
        existing.suppression !== "expired")
    )
      return;
    if (existing.state === "sending") {
      // Preserve the active lease and its token. A definite refusal may use
      // the new deadline. Accepted and uncertain outcomes still stop here.
      await ctx.db.patch("deliveries", existing._id, {
        eventId: event._id,
        schedule: key,
        expiresAt: values.expiresAt,
      });
      return;
    }
    if (existing.state === "leased") {
      const row = await currentAttempt(ctx, existing);
      if (row)
        await ctx.db.patch("deliveryAttempts", row._id, {
          outcome: "abandoned",
          finishedAt: Date.now(),
        });
    }
    const dueAt = Math.max(
      values.dueAt,
      existing.retryNotBefore ?? 0,
      existing.dueAt && existing.state === "ready" ? existing.dueAt : 0,
    );
    if (dueAt >= values.expiresAt) return;
    await ctx.db.patch("deliveries", existing._id, { ...values, dueAt });
    if (dueAt > Date.now()) {
      await ctx.scheduler.runAt(dueAt, internal.outbox.pump, {
        channel: "push",
      });
      return;
    }
    return true;
  }
  await ctx.db.insert("deliveries", {
    ...values,
    reference: crypto.randomUUID(),
    attempt: 0,
    handoffs: 0,
  });
  return true;
}

// Asks each of these players to check in, until the deadline takes their seat.
// Its own job does this once, so no row can repeat it.
async function askToCheckIn(
  ctx: MutationCtx,
  session: Tournament,
  event: Event,
) {
  if (event.fact.kind !== "check_in_started") return;
  const { registrationIds, deadline } = event.fact;
  let queued = false;
  for (const registrationId of registrationIds) {
    const entry = await ctx.db.get("tournamentRegistrations", registrationId);
    if (!entry || !mustCheckIn(session, entry, deadline)) continue;
    const userId = (await ctx.db.get("participants", entry.participantId))
      ?.userId;
    const route = userId && (await preferred(ctx, userId, event._creationTime));
    if (!route) continue;
    const { effective } = await choices(ctx, userId, session._id);
    if (!effective.push.tournament) continue;
    await ctx.db.insert("deliveries", {
      ownerId: session._id,
      eventId: event._id,
      registrationId,
      userId,
      installationId: route._id,
      tokenVersion: route.tokenVersion,
      notice: "check_in",
      simulated: !liveEnvironment(),
      channel: "push",
      state: "ready",
      dueAt: event.occurredAt,
      expiresAt: deadline,
      reference: crypto.randomUUID(),
      attempt: 0,
      handoffs: 0,
    });
    queued = true;
  }
  return queued;
}

// A player who lost the seat and got it back has a later deadline.
function mustCheckIn(
  session: Tournament,
  entry: Doc<"tournamentRegistrations">,
  deadline: number,
) {
  return (
    entry.tournamentId === session._id &&
    entry.entryStatus === "confirmed" &&
    entry.participationStatus === "active" &&
    checkInDeadline(session, entry) === deadline
  );
}

export async function checkDeadline(
  ctx: MutationCtx,
  matchId: Id<"tournamentMatches">,
  expected?: string,
) {
  const match = await ctx.db.get("tournamentMatches", matchId);
  if (!match) return;
  const tournament = await ctx.db.get("tournaments", match.tournamentId);
  if (!tournament) return;
  const plan = await schedule(ctx, tournament, match);
  if (!plan || (expected && expected !== plan.key)) return;
  const roundId = match.tournamentRoundId;
  const round = await ctx.db.get("tournamentRounds", roundId);
  if (
    !round ||
    round.alertsRetired ||
    round.roundStatus !== "in_progress" ||
    !isPairingsVisibleToPlayers(round)
  )
    return;
  if (plan.due > Date.now()) {
    await ctx.scheduler.runAt(plan.due, internal.outbox.checkDeadline, {
      matchId,
      expected: plan.key,
    });
    return;
  }
  const prior = await ctx.db
    .query("domainEvents")
    .withIndex("by_stream_and_fact_kind", (q) =>
      q.eq("stream", matchId).eq("fact.kind", "reminder_due"),
    )
    .order("desc")
    .first();
  const rehearsal = tournament.reminderMinutes === undefined;
  if (
    prior?.fact.kind === "reminder_due" &&
    (rehearsal || prior.fact.schedule === plan.key)
  )
    return;
  const eventId = await recordFact(ctx, match.tournamentId, {
    kind: "reminder_due",
    roundId,
    matchId,
    deadline: plan.deadline,
    schedule: plan.key,
  });
  if (rehearsal) return;
  const event = await ctx.db.get("domainEvents", eventId);
  if (!event) return;
  const players = await matchPlayers(ctx, matchId);
  if (
    players.length !== 2 ||
    players.some(
      (p, i) => p.isBye || p.opponentPlayerId !== players[1 - i].playerId,
    )
  )
    return;
  let queued = false;
  const recipients = [...(match.inAppReminders ?? [])];
  for (const seat of players) {
    const reg = await ctx.db.get("tournamentRegistrations", seat.playerId);
    if (
      !reg ||
      reg.entryStatus !== "confirmed" ||
      reg.participationStatus !== "active" ||
      reg.lateEntry?.roundIds.includes(roundId)
    )
      continue;
    const user = (await ctx.db.get("participants", reg.participantId))?.userId;
    if (!user) continue;
    const { effective } = await choices(ctx, user, tournament._id);
    if (
      !recipients.some((row) => row.registrationId === reg._id) &&
      effective.inApp.reminder
    )
      recipients.push({ registrationId: reg._id, schedule: plan.key });
    if (effective.push.reminder) {
      const ready = await enqueue(
        ctx,
        tournament,
        event,
        round,
        reg,
        "reminder",
        match,
        plan.key,
      );
      if (ready) queued = true;
    }
  }
  if (recipients.length !== (match.inAppReminders?.length ?? 0))
    await ctx.db.patch("tournamentMatches", matchId, {
      inAppReminders: recipients,
    });
  return queued;
}

export async function fanOutPage(ctx: MutationCtx, id: Id<"outboxConsumers">) {
  const job = await ctx.db.get("outboxConsumers", id);
  if (!job || job.dueAt === undefined || job.dueAt > Date.now()) return;
  const event = await ctx.db.get("domainEvents", job.eventId);
  const tournament = await ctx.db.get("tournaments", job.ownerId);
  if (job.consumer === "check_in_push") {
    await ctx.db.patch("outboxConsumers", id, { dueAt: undefined });
    if (
      event &&
      tournament &&
      !tournament.pendingCleanup &&
      (await askToCheckIn(ctx, tournament, event))
    )
      await ctx.scheduler.runAfter(0, internal.outbox.pump, {
        channel: "push",
      });
    return;
  }
  const roundId = event && "roundId" in event.fact && event.fact.roundId;
  const round = roundId && (await ctx.db.get("tournamentRounds", roundId));
  if (
    !event ||
    !tournament ||
    tournament.pendingCleanup ||
    !round ||
    round.alertsRetired ||
    round.roundStatus !== "in_progress" ||
    tournament.lifecycle !== "in_progress" ||
    (job.consumer === "result_deadline" &&
      (await tournamentClock(ctx, tournament._id)).reminderClock !== event._id)
  ) {
    await ctx.db.patch("outboxConsumers", id, { dueAt: undefined });
    return;
  }
  const options = { cursor: job.cursor, numItems: pageSize };
  // Held seats can still be broken and re-paired. Start targets the
  // original active roster, never a provisional table.
  let queued = false;
  let page;
  if (job.consumer === "start_push") {
    page = await ctx.db
      .query("tournamentRegistrations")
      .withIndex(
        "by_tournamentId_and_entryStatus_and_participationStatus",
        (q) =>
          q
            .eq("tournamentId", job.ownerId)
            .eq("entryStatus", "confirmed")
            .eq("participationStatus", "active"),
      )
      .paginate(options);
    for (const reg of page.page)
      if (await enqueue(ctx, tournament, event, round, reg, "tournament"))
        queued = true;
  } else {
    page = await ctx.db
      .query("tournamentMatches")
      .withIndex("by_tournamentRoundId", (q) =>
        q.eq("tournamentRoundId", round._id),
      )
      .paginate(options);
    for (const match of page.page) {
      if (job.consumer === "result_deadline") {
        if (await checkDeadline(ctx, match._id)) queued = true;
        continue;
      }
      for (const seat of await matchPlayers(ctx, match._id)) {
        const reg = await ctx.db.get("tournamentRegistrations", seat.playerId);
        if (
          reg &&
          (await enqueue(
            ctx,
            tournament,
            event,
            round,
            reg,
            job.consumer === "round_push" ? "round" : "pairing",
            match,
          ))
        )
          queued = true;
      }
    }
  }
  await ctx.db.patch("outboxConsumers", id, {
    cursor: page.continueCursor,
    dueAt: page.isDone ? undefined : Date.now(),
  });
  if (!page.isDone)
    await ctx.scheduler.runAfter(0, internal.outbox.fanOut, { id });
  // One wake-up per page with newly ready work, even at a shared deadline.
  if (queued)
    await ctx.scheduler.runAfter(0, internal.outbox.pump, { channel: "push" });
}

export function byState(
  ctx: QueryCtx,
  channel: Delivery["channel"],
  state: Delivery["state"],
) {
  return ctx.db
    .query("deliveries")
    .withIndex("by_channel_and_state_and_dueAt", (q) =>
      q.eq("channel", channel).eq("state", state),
    );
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
export async function pump(ctx: MutationCtx, channel?: Delivery["channel"]) {
  if (channel) return pumpChannel(ctx, channel);
  await pumpChannel(ctx, "push");
  await pumpChannel(ctx, "email");
}

// An action runs at most once, so a worker can vanish without releasing its
// lease. While any lease is out, one pump per channel is set for the moment the
// first of them ends. The pump that leases from an empty pool sets it, and it
// sets the next until it finds the pool empty. A watch that is no longer the
// one on record is an ordinary pump.
export async function pumpChannel(
  ctx: MutationCtx,
  channel: Delivery["channel"],
  watchAt?: number,
) {
  const now = Date.now();
  const slots = deliverySlots[channel];
  let live = 0;
  let firstEnd = now + leaseMs;
  for (const state of ["leased", "sending"] as const) {
    for (const d of await byState(ctx, channel, state).take(slots)) {
      if (d.dueAt! > now) {
        live += 1;
        firstEnd = Math.min(firstEnd, d.dueAt!);
        continue;
      }
      const attempt = await currentAttempt(ctx, d);
      if (!attempt) continue;
      // A lost worker before handoff is safe to replace. After the boundary
      // we cannot tell whether the provider already accepted the request.
      const uncertain = state === "sending";
      await ctx.db.patch("deliveryAttempts", attempt._id, {
        finishedAt: now,
        outcome: uncertain ? "uncertain" : "abandoned",
        retryAt: uncertain ? undefined : now,
      });
      await ctx.db.patch("deliveries", d._id, {
        state: uncertain ? "parked" : "ready",
        dueAt: uncertain ? undefined : now,
      });
    }
  }
  const available = Math.max(0, slots - live);
  const ready = available
    ? await ctx.db
        .query("deliveries")
        .withIndex("by_channel_and_state_and_dueAt", (q) =>
          q.eq("channel", channel).eq("state", "ready").lte("dueAt", now),
        )
        .take(available)
    : [];
  const pushes: { id: Id<"deliveries">; attempt: number }[] = [];
  let leased = false;
  let skipped = false;
  for (const d of ready) {
    if (now >= d.expiresAt) {
      skipped = true;
      await ctx.db.patch("deliveries", d._id, {
        state: "suppressed",
        suppression: "expired",
        dueAt: undefined,
      });
      continue;
    }
    const tournamentId = ctx.db.normalizeId("tournaments", d.ownerId);
    const owner = tournamentId
      ? await ctx.db.get("tournaments", tournamentId)
      : await ctx.db.get("organizations", d.ownerId as Id<"organizations">);
    if (!owner || ("pendingCleanup" in owner && owner.pendingCleanup)) {
      skipped = true;
      await ctx.db.patch("deliveries", d._id, {
        state: "suppressed",
        suppression: "access",
        dueAt: undefined,
      });
      continue;
    }
    const attempt = d.attempt + 1;
    await ctx.db.patch("deliveries", d._id, {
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
    leased = true;
    const lease = { id: d._id, attempt };
    if (d.channel === "push" && !d.retryIndividually) pushes.push(lease);
    else await ctx.scheduler.runAfter(0, internal.outbox.dispatch, lease);
  }
  for (let i = 0; i < pushes.length; i += pushBatchSize) {
    await ctx.scheduler.runAfter(0, internal.outbox.dispatchPush, {
      leases: pushes.slice(i, i + pushBatchSize),
    });
  }
  // Other pumps leave the watch alone, so a large release never waits on it.
  if (watchAt !== undefined || (leased && !live))
    await setWatch(ctx, channel, {
      now,
      previous: watchAt,
      next: live || leased ? firstEnd : undefined,
    });
  // A skipped delivery has no worker to release its slot and continue.
  if (skipped && ready.length === available)
    await ctx.scheduler.runAfter(0, internal.outbox.pump, { channel });
}

async function setWatch(
  ctx: MutationCtx,
  channel: Delivery["channel"],
  { now, previous, next }: { now: number; previous?: number; next?: number },
) {
  const watch = await ctx.db
    .query("deliveryWatches")
    .withIndex("by_channel", (q) => q.eq("channel", channel))
    .unique();
  // Another is still to come, in time for every lease out now.
  if (watch && watch.at !== previous && watch.at > now) return;
  if (next === undefined) {
    // A pump leasing at this moment may be counting on this watch. Removing the
    // row makes one of the two run again.
    if (watch) await ctx.db.delete("deliveryWatches", watch._id);
    return;
  }
  if (watch) await ctx.db.patch("deliveryWatches", watch._id, { at: next });
  else await ctx.db.insert("deliveryWatches", { channel, at: next });
  await ctx.scheduler.runAt(next, internal.outbox.watch, { channel, at: next });
}

type Suppression = Infer<typeof suppression>;
type Handoff = {
  response: Outcome;
  retryAfterMs?: number;
  table: number | null;
  // Null before the event has any.
  round: number | null;
  installationId: PushDelivery["installationId"];
  tokenVersion: number;
  token?: string;
  renderedNotice?: PushDelivery["notice"];
  preview?: { reference: string; body: string; expiresAt: number };
};

async function check(
  ctx: QueryCtx,
  d: PushDelivery,
): Promise<Suppression | Handoff> {
  if (Date.now() >= d.expiresAt) return "expired";
  const tournament = await ctx.db.get("tournaments", d.ownerId);
  if (
    !tournament ||
    tournament.pendingCleanup ||
    tournament.suspended ||
    tournament.lifecycle !==
      (d.notice === "check_in" ? "upcoming" : "in_progress")
  )
    return "access";
  const event = await ctx.db.get("domainEvents", d.eventId);
  const registration = await registrationForUser(ctx, d.ownerId, d.userId);
  if (
    !event ||
    !registration ||
    registration._id !== d.registrationId ||
    registration.entryStatus !== "confirmed" ||
    registration.participationStatus !== "active" ||
    (registration.alertsAfter ?? 0) >= event._creationTime ||
    !(await ctx.db.get("users", d.userId))
  )
    return "access";
  if (d.notice === "check_in")
    return await checkCheckIn(ctx, d, tournament, registration, event);
  const round = d.roundId && (await ctx.db.get("tournamentRounds", d.roundId));
  if (
    !round ||
    round.alertsRetired ||
    round.roundStatus !== "in_progress" ||
    round.tournamentId !== d.ownerId
  )
    return "assignment";
  const synthetic = ctx.db.normalizeId("captureRoutes", d.installationId);
  const route = synthetic
    ? await ctx.db.get("captureRoutes", synthetic)
    : await preferred(ctx, d.userId, event._creationTime);
  if (!route || route.userId !== d.userId) return "destination";
  if (
    "response" in route &&
    (!route.enabled ||
      route.registrationId !== d.registrationId ||
      route.participantId !== registration.participantId ||
      route.tokenVersion !== d.tokenVersion ||
      route.afterPublication >= event.version)
  )
    return "destination";
  const view = await playerViewWithRows(ctx, tournament, registration);
  const assignment = view.kind === "match" ? view : null;
  if (d.notice !== "tournament") {
    if (
      !resultsAudience(tournament, true).pairings ||
      !assignment ||
      assignment.match._id !== d.matchId ||
      (!assignment.me.isBye && assignment.match.tableNumber === null)
    )
      return "assignment";
    if (!assignment.me.isBye && assignment.match.matchStatus !== "upcoming")
      return "finished";
    if (
      d.notice === "round" &&
      (!round.clockStarted ||
        (await tournamentClock(ctx, tournament._id)).roundTimer?.roundId !==
          round._id)
    )
      return "assignment";
    if (d.notice === "reminder") {
      const { match, players: seats = [] } = view.rows ?? {};
      const plan = match && (await schedule(ctx, tournament, match));
      if (
        !plan ||
        plan.key !== d.schedule ||
        plan.due > Date.now() ||
        tournament.reminderMinutes === undefined
      )
        return "schedule";
      if (assignment.me.isBye || !assignment.opponent) return "assignment";
      if (
        seats.length !== 2 ||
        seats.some(
          (seat, i) =>
            seat.isBye || seat.opponentPlayerId !== seats[1 - i].playerId,
        )
      )
        return "assignment";
    }
  }
  const info = {
    round: round.roundNumber,
    table:
      assignment && !assignment.me.isBye ? assignment.match.tableNumber : null,
    installationId: route._id,
    tokenVersion: route.tokenVersion,
  };
  if ("response" in route)
    return {
      ...info,
      response: route.response,
      retryAfterMs: route.retryAfterMs,
    };
  if (!d.simulated && !liveEnvironment()) return "destination";
  const {
    settings,
    effective: { push },
  } = await choices(ctx, d.userId, d.ownerId);
  if (!push[d.notice] && !(d.combined && push.tournament)) return "preferences";
  let body = "Tournament started.";
  if (d.notice === "tournament" && view.kind === "pairings_pending")
    body += " Waiting for pairings.";
  if (d.notice === "round") body = "The round clock has started.";
  if (d.notice === "reminder") body = "Your match still needs a result.";
  if (d.notice === "pairing" && push.pairing) {
    const opponent = assignment?.opponent?.name
      ?.trim()
      .split(/\s+/)[0]
      ?.slice(0, 40);
    const seat =
      info.table === null
        ? "You have a bye."
        : settings.detailed
          ? `Table ${info.table}${opponent && !opponent.includes("@") ? ` · ${opponent}` : ""}`
          : "Your pairing is ready.";
    body = (d.combined && push.tournament ? "Tournament started. " : "") + seat;
  }
  return {
    ...info,
    // A combined publication can render as a start alone. When a pairing is
    // included it owns the foreground toast, even if the start is also shown.
    renderedNotice: d.combined && !push.pairing ? "tournament" : d.notice,
    token: d.simulated ? undefined : route.token,
    response: "accepted",
    preview: { body, reference: d.reference, expiresAt: d.expiresAt },
  };
}

async function checkCheckIn(
  ctx: QueryCtx,
  d: PushDelivery,
  session: Tournament,
  entry: Doc<"tournamentRegistrations">,
  event: Event,
): Promise<Suppression | Handoff> {
  if (!mustCheckIn(session, entry, d.expiresAt)) return "finished";
  const route = await preferred(ctx, d.userId, event._creationTime);
  if (!route || (!d.simulated && !liveEnvironment())) return "destination";
  const { effective } = await choices(ctx, d.userId, d.ownerId);
  if (!effective.push.tournament) return "preferences";
  return {
    round: null,
    table: null,
    installationId: route._id,
    tokenVersion: route.tokenVersion,
    renderedNotice: "check_in",
    token: d.simulated ? undefined : route.token,
    response: "accepted",
    preview: {
      body: "You have a seat. Check in now to keep it.",
      reference: d.reference,
      expiresAt: d.expiresAt,
    },
  };
}

export async function handoff(
  ctx: MutationCtx,
  id: Delivery["_id"],
  attempt: number,
  { wake = true } = {},
) {
  const now = Date.now();
  const d = await ctx.db.get("deliveries", id);
  if (!d || d.state !== "leased" || d.attempt !== attempt || d.dueAt! <= now)
    return null;
  const row = await currentAttempt(ctx, d);
  if (!row) return null;
  const result =
    d.channel === "email" ? await checkMail(ctx, d) : await check(ctx, d);
  if (typeof result === "string") {
    await ctx.db.patch("deliveries", id, {
      state: "suppressed",
      suppression: result,
      dueAt: undefined,
    });
    await ctx.db.patch("deliveryAttempts", row._id, {
      outcome: "suppressed",
      finishedAt: now,
    });
    if (wake)
      await ctx.scheduler.runAfter(0, internal.outbox.pump, {
        channel: d.channel,
      });
    return null;
  }
  const sending = {
    state: "sending" as const,
    handoffs: d.handoffs + 1,
    dueAt: now + leaseMs,
  };
  if ("to" in result) {
    await ctx.db.patch("deliveries", id, sending);
    await ctx.db.patch("deliveryAttempts", row._id, { handoffAt: now });
    return { ...result, key: id };
  }
  const { installationId, tokenVersion, renderedNotice, round } = result;
  await ctx.db.patch("deliveries", id, {
    ...sending,
    installationId,
    tokenVersion,
    renderedNotice,
  });
  await ctx.db.patch("deliveryAttempts", row._id, {
    handoffAt: now,
    installationId,
    tokenVersion,
    capture:
      d.channel === "push" && d.simulated && round !== null
        ? { round, table: result.table }
        : undefined,
  });
  return {
    key: id,
    round,
    table: result.table,
    response: result.response,
    retryAfterMs: result.retryAfterMs,
    token: result.token,
    preview: result.preview,
  };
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
  result: {
    id: Delivery["_id"];
    attempt: number;
    response: Outcome;
    retryAfterMs?: number;
    providerRef?: string;
    invalid?: boolean;
    retryIndividually?: boolean;
  },
  { wake = true } = {},
) {
  const { id, attempt, response, retryAfterMs, providerRef, invalid } = result;
  const d = await ctx.db.get("deliveries", id);
  if (!d || d.attempt !== attempt) return;
  // A late acceptance ticket can safely resolve this exact parked attempt.
  // A late refusal must never release its lease or restart delivery.
  const hasProviderTicket =
    response === "accepted" &&
    !!providerRef &&
    (d.channel === "push" ? !d.simulated : d.mode === "resend");
  if (
    d.state === "parked"
      ? !hasProviderTicket
      : d.state !== "sending" || (d.dueAt! <= Date.now() && !hasProviderTicket)
  )
    return;
  const row = await currentAttempt(ctx, d);
  if (!row) return;
  if (d.channel === "push" && invalid) await retire(ctx, row);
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
  await ctx.db.patch("deliveryAttempts", row._id, {
    finishedAt: now,
    outcome: response,
    providerRef: response === "accepted" ? (providerRef ?? id) : undefined,
    retryAt: dueAt,
  });
  const retryFloorMs =
    d.channel === "push" ? Math.max(10_000, retryAfterMs ?? 0) : retryAfterMs;
  await ctx.db.patch("deliveries", id, {
    state,
    dueAt,
    ...(d.channel === "push" && result.retryIndividually
      ? { retryIndividually: true }
      : {}),
    retryNotBefore:
      response === "temporary" && retryFloorMs !== undefined
        ? now + retryFloorMs
        : undefined,
  });
  if (d.channel === "push" && hasProviderTicket)
    await ctx.scheduler.runAfter(15 * minute, internal.outbox.pollReceipt, {
      id,
      attempt,
      poll: 0,
    });
  if (!wake) return dueAt;
  if (dueAt !== undefined)
    await ctx.scheduler.runAt(dueAt, internal.outbox.pump, {
      channel: d.channel,
    });
  await ctx.scheduler.runAfter(0, internal.outbox.pump, {
    channel: d.channel,
  });
}

// A receipt proves acceptance, even when final delivery failed. Confirmation
// wins over a reordered failure. Neither can initiate another send.
export async function reconcile(
  ctx: MutationCtx,
  id: Delivery["_id"],
  attempt: number,
  confirmation: Infer<typeof confirmationValidator>,
  { providerRef, invalid }: { providerRef?: string; invalid?: boolean } = {},
) {
  const d = await ctx.db.get("deliveries", id);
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
  await ctx.db.patch("deliveryAttempts", row._id, {
    providerRef: providerRef ?? row.providerRef ?? id,
    confirmation,
    finishedAt: row.finishedAt ?? Date.now(),
    outcome: row.outcome ?? "accepted",
  });
  if (d.channel === "push" && invalid) await retire(ctx, row);
  await ctx.db.patch("deliveries", id, {
    state: "accepted",
    confirmation,
    dueAt: undefined,
  });
  if (d.state === "sending")
    await ctx.scheduler.runAfter(0, internal.outbox.pump, {
      channel: d.channel,
    });
}

export async function requeue(ctx: MutationCtx, id: Delivery["_id"]) {
  const d = await ctx.db.get("deliveries", id);
  if (!d || d.state !== "failed" || Date.now() >= d.expiresAt) return false;
  const result =
    d.channel === "email" ? await checkMail(ctx, d) : await check(ctx, d);
  if (typeof result === "string") {
    if (d.channel === "email")
      await ctx.db.patch("deliveries", id, {
        state: "suppressed",
        suppression: result,
      });
    // Leave a refused push failed so a clock change cannot re-arm it.
    return false;
  }
  if (d.retryNotBefore !== undefined && d.retryNotBefore > Date.now())
    return false;
  await ctx.db.patch("deliveries", id, { state: "ready", dueAt: Date.now() });
  await ctx.scheduler.runAfter(0, internal.outbox.pump, { channel: d.channel });
  return true;
}
