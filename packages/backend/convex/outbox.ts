import * as provider from "./model/pushProvider";
import { preview } from "./pushValues";
import { v, type Infer } from "convex/values";
import { internal } from "./_generated/api";
import {
  internalMutation,
  internalQuery,
  internalAction,
} from "./_generated/server";
import { emailRequest } from "./model/invitationMail";
import { sendEmail } from "./invitationEmail";
import * as delivery from "./model/delivery";
import { outcome, confirmation, state } from "./outboxValues";

export const configureCapture = internalMutation({
  args: {
    registrationId: v.id("tournamentRegistrations"),
    enabled: v.boolean(),
    response: outcome,
    retryAfterMs: v.optional(v.number()),
  },
  returns: v.id("captureRoutes"),
  handler: (ctx, args) =>
    delivery.configureCapture(
      ctx,
      args.registrationId,
      args.enabled,
      args.response,
      args.retryAfterMs,
    ),
});
export const checkDeadline = internalMutation({
  args: {
    matchId: v.id("tournamentMatches"),
    expected: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, { matchId, expected }) => {
    if (await delivery.checkDeadline(ctx, matchId, expected))
      await ctx.scheduler.runAfter(0, internal.outbox.pump, {
        channel: "push",
      });
  },
});
export const fanOut = internalMutation({
  args: { id: v.id("outboxConsumers") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    await delivery.fanOutPage(ctx, id);
  },
});
export const pump = internalMutation({
  args: { channel: v.optional(v.union(v.literal("push"), v.literal("email"))) },
  returns: v.null(),
  handler: async (ctx, { channel }) => {
    await delivery.pump(ctx, channel);
  },
});
export const watch = internalMutation({
  args: {
    channel: v.union(v.literal("push"), v.literal("email")),
    at: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, { channel, at }) => {
    await delivery.pumpChannel(ctx, channel, at);
  },
});
// A backstop for scheduled work that failed outright. Pages, retries and lost
// workers each have their own wake.
export const sweep = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    for (const job of await delivery.pendingPages(ctx).take(8)) {
      if (job.dueAt! > Date.now()) break;
      await ctx.scheduler.runAfter(0, internal.outbox.fanOut, { id: job._id });
    }
    await delivery.pump(ctx);
  },
});
const lease = { id: v.id("deliveries"), attempt: v.number() };
const request = v.object({
  key: v.id("deliveries"),
  token: v.optional(v.string()),
  preview: v.optional(preview),
  round: v.union(v.number(), v.null()),
  table: v.union(v.number(), v.null()),
  response: outcome,
  retryAfterMs: v.optional(v.number()),
});
export const begin = internalMutation({
  args: lease,
  returns: v.union(v.null(), request, emailRequest),
  handler: (ctx, args) => delivery.handoff(ctx, args.id, args.attempt),
});
const finishArgs = {
  ...lease,
  retryIndividually: v.optional(v.boolean()),
  providerRef: v.optional(v.string()),
  invalid: v.optional(v.boolean()),
  response: outcome,
  retryAfterMs: v.optional(v.number()),
};
export const finish = internalMutation({
  args: finishArgs,
  returns: v.null(),
  handler: async (ctx, args) => {
    await delivery.finish(ctx, args);
  },
});

// Capture only. The provider key and allowlisted assignment are the entire
// payload. Keep the rendered preview out of the durable log.
export function capture({
  key,
  round,
  table,
  response,
  retryAfterMs,
}: Infer<typeof request>) {
  return {
    key,
    preview: `Round ${round} · ${table === null ? "You have a bye" : `Table ${table}`}`,
    response,
    retryAfterMs,
  };
}
// Recheck all recipients at the same handoff boundary. Only lease IDs are
// scheduled. Tokens and message bodies stay out of durable job arguments.
const pushLeases = { leases: v.array(v.object(lease)) };
const preparedPush = request.extend({ attempt: v.number() });
export const beginPush = internalMutation({
  args: pushLeases,
  returns: v.array(preparedPush),
  handler: async (ctx, { leases }) => {
    const ready = [];
    for (const { id, attempt } of leases) {
      const next = await delivery.handoff(ctx, id, attempt, { wake: false });
      if (!next) continue;
      if ("to" in next) throw new Error("Expected a push lease");
      ready.push({ ...next, attempt });
    }
    if (ready.length < leases.length)
      await ctx.scheduler.runAfter(0, internal.outbox.pump, {
        channel: "push",
      });
    return ready;
  },
});

export const finishPush = internalMutation({
  args: { results: v.array(v.object(finishArgs)) },
  returns: v.null(),
  handler: async (ctx, { results }) => {
    // A batch-wide refusal shares one retry time. Distinct Retry-After
    // values still need their own wake so no recipient waits for a sweep.
    const retries = new Set<number>();
    for (const result of results) {
      const due = await delivery.finish(ctx, result, { wake: false });
      if (due !== undefined) retries.add(due);
    }
    for (const due of retries)
      await ctx.scheduler.runAt(due, internal.outbox.pump, { channel: "push" });
    await ctx.scheduler.runAfter(0, internal.outbox.pump, { channel: "push" });
  },
});

export const dispatchPush = internalAction({
  args: pushLeases,
  returns: v.null(),
  handler: async (ctx, args): Promise<void> => {
    const ready: Infer<typeof preparedPush>[] = await ctx.runMutation(
      internal.outbox.beginPush,
      args,
    );
    if (!ready.length) return;
    const messages = ready.flatMap((r) =>
      r.token && r.preview ? [provider.message(r.token, r.preview)] : [],
    );
    const tickets = await provider.sendBatch(messages);
    let i = 0;
    const results = ready.map((r) => ({
      id: r.key,
      attempt: r.attempt,
      ...(r.token && r.preview
        ? tickets[i++]
        : { response: r.response, retryAfterMs: r.retryAfterMs }),
    }));
    await ctx.runMutation(internal.outbox.finishPush, { results });
  },
});

export const dispatch = internalAction({
  args: lease,
  returns: v.null(),
  handler: async (ctx, args): Promise<void> => {
    const next: Infer<typeof request> | Infer<typeof emailRequest> | null =
      await ctx.runMutation(internal.outbox.begin, args);
    if (!next) return;
    if ("to" in next) {
      const result = await sendEmail(next, args.attempt);
      await ctx.runMutation(internal.outbox.finish, { ...args, ...result });
      return;
    }
    const result =
      next.token && next.preview
        ? await provider.send(next.token, next.preview)
        : { response: next.response, retryAfterMs: next.retryAfterMs };
    await ctx.runMutation(internal.outbox.finish, {
      ...args,
      ...result,
    });
  },
});
export const receipt = internalMutation({
  args: { ...lease, confirmation, invalid: v.optional(v.boolean()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    if ((await ctx.db.get("deliveries", args.id))?.channel !== "push") return;
    await delivery.reconcile(ctx, args.id, args.attempt, args.confirmation, {
      invalid: args.invalid,
    });
  },
});
export const pendingReceipt = internalQuery({
  args: lease,
  returns: v.union(v.null(), v.string()),
  handler: async (ctx, { id, attempt }) => {
    const d = await ctx.db.get("deliveries", id);
    if (
      d?.channel !== "push" ||
      d.simulated ||
      d.state !== "accepted" ||
      d.confirmation ||
      d.attempt !== attempt
    )
      return null;
    const owner = await ctx.db.get("tournaments", d.ownerId);
    if (!owner || owner.pendingCleanup) return null;
    return (await delivery.currentAttempt(ctx, d))?.providerRef ?? null;
  },
});
export const pollReceipt = internalAction({
  args: { ...lease, poll: v.number() },
  returns: v.null(),
  handler: async (ctx, { id, attempt, poll }): Promise<void> => {
    const ref: string | null = await ctx.runQuery(
      internal.outbox.pendingReceipt,
      { id, attempt },
    );
    if (!ref) return;
    const result = await provider.receipt(ref);
    if (result)
      await ctx.runMutation(internal.outbox.receipt, {
        id,
        attempt,
        ...result,
      });
    else if (poll < 3)
      await ctx.scheduler.runAfter(3600000, internal.outbox.pollReceipt, {
        id,
        attempt,
        poll: poll + 1,
      });
  },
});
export const retry = internalMutation({
  args: { id: v.id("deliveries") },
  returns: v.boolean(),
  handler: (ctx, { id }) => delivery.requeue(ctx, id),
});

export const diagnostics = internalQuery({
  args: { now: v.number() },
  returns: v.object({
    oldestPageAgeMs: v.union(v.number(), v.null()),
    samples: v.array(
      v.object({
        state,
        channel: v.union(v.literal("email"), v.literal("push")),
        id: v.id("deliveries"),
        attempt: v.number(),
        ageMs: v.number(),
        dueAt: v.optional(v.number()),
        reason: v.optional(v.string()),
      }),
    ),
  }),
  handler: async (ctx, { now }) => {
    const page = await delivery.pendingPages(ctx).first();
    const samples = [];
    for (const state of [
      "ready",
      "leased",
      "sending",
      "parked",
      "failed",
      "suppressed",
    ] as const) {
      const terminal =
        state === "parked" || state === "failed" || state === "suppressed";
      // Both channels' next ten hold the next ten overall.
      const direction = terminal ? "desc" : "asc";
      const [push, email] = await Promise.all(
        (["push", "email"] as const).map((channel) =>
          delivery.byState(ctx, channel, state).order(direction).take(10),
        ),
      );
      const rows = [...push, ...email].sort((a, b) => {
        const order =
          (a.dueAt ?? 0) - (b.dueAt ?? 0) || a._creationTime - b._creationTime;
        return terminal ? -order : order;
      });
      for (const d of rows.slice(0, 10)) {
        samples.push({
          id: d._id,
          channel: d.channel,
          state,
          attempt: d.attempt,
          dueAt: d.dueAt,
          ageMs: now - d._creationTime,
          reason: d.suppression,
        });
      }
    }
    return {
      oldestPageAgeMs:
        page?.dueAt !== undefined && page.dueAt <= now
          ? now - page.dueAt
          : null,
      samples,
    };
  },
});
