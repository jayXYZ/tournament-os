// Only loaded in the disposable backend created by run.mjs.
import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import { configureCapture, byState, pendingPages } from "./model/delivery";
import { startTournament } from "./model/progression";
import { requireOrganizerAccess } from "./model/tournaments";
import { storedDoc } from "./model/views";

export const routes = internalMutation({
  args: { ids: v.array(v.id("tournamentRegistrations")) },
  returns: v.null(),
  handler: async (ctx, { ids }) => {
    for (const id of ids) await configureCapture(ctx, id, true, "accepted");
  },
});

export const release = internalMutation({
  args: { ids: v.array(v.id("tournaments")) },
  returns: v.null(),
  handler: async (ctx, { ids }) => {
    // Verify the precondition in the publication transaction itself.
    if (
      (await byState(ctx, "email", "sending").take(5)).length !== 4 ||
      (await byState(ctx, "email", "ready").take(2)).length !== 1
    )
      throw Error("Expected four invitations sending and one queued");
    for (const id of ids)
      await startTournament(ctx, await requireOrganizerAccess(ctx, id));
  },
});

export const idle = internalQuery({
  args: {},
  returns: v.boolean(),
  handler: async (ctx) => {
    if (await pendingPages(ctx).first()) return false;
    for (const channel of ["push", "email"] as const)
      for (const state of ["ready", "leased", "sending"] as const)
        if (await byState(ctx, channel, state).first()) return false;
    return true;
  },
});

export const report = internalQuery({
  args: { ownerId: v.union(v.id("organizations"), v.id("tournaments")) },
  returns: v.object({
    events: v.array(storedDoc("domainEvents")),
    attempts: v.array(storedDoc("deliveryAttempts")),
    deliveries: v.array(
      v.object({
        id: v.id("deliveries"),
        eventId: v.id("domainEvents"),
        registrationId: v.optional(v.id("tournamentRegistrations")),
        state: v.string(),
        suppression: v.optional(v.string()),
        confirmation: v.optional(v.string()),
      }),
    ),
  }),
  handler: async (ctx, { ownerId }) => {
    const events = await ctx.db
      .query("domainEvents")
      .withIndex("by_stream_and_fact_kind", (q) =>
        q.eq("stream", ownerId).eq("fact.kind", "pairings_published"),
      )
      .take(2);
    // Include two attempts per full-field registration plus a truncation check.
    const attempts = await ctx.db
      .query("deliveryAttempts")
      .withIndex("by_ownerId", (q) => q.eq("ownerId", ownerId))
      .take(4097);
    const rows = await ctx.db
      .query("deliveries")
      .withIndex("by_ownerId", (q) => q.eq("ownerId", ownerId))
      .take(4096);
    if (rows.length === 4096 || attempts.length === 4097)
      throw Error("Truncated report");
    const deliveries = rows.map((d) => {
      if (
        d.channel === "push"
          ? !d.simulated || !d.combined
          : d.mode !== "capture"
      )
        throw Error("Unexpected route");
      return {
        id: d._id,
        eventId: d.eventId,
        registrationId: d.channel === "push" ? d.registrationId : undefined,
        state: d.state,
        suppression: d.suppression,
        confirmation: d.confirmation,
      };
    });
    return { events, attempts, deliveries };
  },
});

export const jobs = internalQuery({
  args: {},
  returns: v.object({
    batches: v.array(v.number()),
    unfinished: v.array(v.string()),
  }),
  handler: async (ctx) => {
    const jobs = await ctx.db.system.query("_scheduled_functions").take(4096);
    if (jobs.length === 4096) throw Error("Truncated jobs");
    return {
      batches: jobs
        .filter((j) => j.name.endsWith(":dispatchPush"))
        .map((j) => j.args[0].leases.length),
      unfinished: jobs
        .filter((j) => j.state.kind !== "success")
        .map((j) => j.state.kind + " " + j.name),
    };
  },
});
