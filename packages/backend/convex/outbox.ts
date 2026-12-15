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
  args: { matchId: v.id("tournamentMatches") },
  returns: v.null(),
  handler: async (ctx, { matchId }) => {
    await delivery.checkDeadline(ctx, matchId);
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
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    await delivery.pump(ctx);
  },
});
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
  round: v.number(),
  table: v.union(v.number(), v.null()),
  response: outcome,
  retryAfterMs: v.optional(v.number()),
});
export const begin = internalMutation({
  args: lease,
  returns: v.union(v.null(), request, emailRequest),
  handler: (ctx, args) => delivery.handoff(ctx, args.id, args.attempt),
});
export const finish = internalMutation({
  args: {
    ...lease,
    response: outcome,
    retryAfterMs: v.optional(v.number()),
    providerRef: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await delivery.finish(
      ctx,
      args.id,
      args.attempt,
      args.response,
      args.retryAfterMs,
      args.providerRef,
    );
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
    const result = capture(next);
    await ctx.runMutation(internal.outbox.finish, {
      ...args,
      response: result.response,
      retryAfterMs: result.retryAfterMs,
    });
  },
});
export const receipt = internalMutation({
  args: { ...lease, confirmation },
  returns: v.null(),
  handler: async (ctx, args) => {
    if ((await ctx.db.get(args.id))?.channel !== "push") return;
    await delivery.reconcile(ctx, args.id, args.attempt, args.confirmation);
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
      for (const d of await delivery
        .byState(ctx, state)
        .order(terminal ? "desc" : "asc")
        .take(10)) {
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
