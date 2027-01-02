// Only loaded in the disposable backend created by rehearse.mjs.
import { v } from "convex/values";
import {
  fixtureRelease,
  fixtureRows,
} from "../../../packages/shared/src/decklist.fixture";
import { cardEntries } from "./model/scryfall";
import { internalMutation, internalQuery } from "./_generated/server";

// Seat A with B. Load the offline catalog once for both events.
export const seed = internalMutation({
  args: {
    tournamentId: v.id("tournaments"),
    ids: v.array(v.id("tournamentRegistrations")),
  },
  returns: v.null(),
  handler: async (ctx, { tournamentId, ids }) => {
    await ctx.db.patch(tournamentId, { seed: 1 });
    for (const [i, id] of ids.entries())
      await ctx.db.patch(id, { tiebreakRandom: i + 1 });
    if (await ctx.db.query("cardReleases").first()) return null;
    await ctx.db.insert("cardReleases", {
      version: fixtureRelease.version,
      generation: 1,
      source: "fixture",
      counts: [],
      updatedAt: Date.now(),
    });
    for (const entry of cardEntries(fixtureRows))
      await ctx.db.insert("cardEntries", { ...entry, generation: 1 });
    return null;
  },
});

// The captured mail never stores its link. Return it only for the one
// accepted capture addressed to the expected player.
export const invitation = internalQuery({
  args: { tournamentId: v.id("tournaments"), email: v.string() },
  returns: v.union(v.null(), v.string()),
  handler: async (ctx, { tournamentId, email }) => {
    const row = await ctx.db
      .query("personalInvitations")
      .withIndex("by_ownerId", (q) => q.eq("ownerId", tournamentId))
      .unique();
    const mail = row?.deliveryId && (await ctx.db.get(row.deliveryId));
    if (!row || !mail || mail.state !== "accepted") return null;
    if (mail.channel !== "email" || mail.mode !== "capture")
      throw Error("Expected captured mail");
    if (row.email !== email) throw Error("Unexpected recipient");
    return row.reference ?? null;
  },
});

export const log = internalQuery({
  args: {
    ownerId: v.union(v.id("organizations"), v.id("tournaments")),
    now: v.number(),
  },
  returns: v.object({
    // Fan-out pages or deliveries due now, plus any claimed work.
    busy: v.boolean(),
    failedJobs: v.array(v.string()),
    pages: v.array(
      v.object({
        id: v.id("outboxConsumers"),
        consumer: v.string(),
        roundId: v.optional(v.string()),
      }),
    ),
    mail: v.array(v.object({ state: v.string(), handoffs: v.number() })),
    pushes: v.array(
      v.object({
        id: v.id("deliveries"),
        notice: v.string(),
        registrationId: v.id("tournamentRegistrations"),
        roundId: v.id("tournamentRounds"),
        matchId: v.optional(v.id("tournamentMatches")),
        reference: v.string(),
        state: v.string(),
        suppression: v.optional(v.string()),
        confirmation: v.optional(v.string()),
        handoffs: v.number(),
        attempts: v.array(
          v.object({
            handoffAt: v.optional(v.number()),
            finishedAt: v.optional(v.number()),
            outcome: v.optional(v.string()),
            installationId: v.optional(v.string()),
            table: v.optional(v.union(v.null(), v.number())),
          }),
        ),
      }),
    ),
  }),
  handler: async (ctx, { ownerId, now }) => {
    const rows = await ctx.db
      .query("deliveries")
      .withIndex("by_ownerId", (q) => q.eq("ownerId", ownerId))
      .take(100);
    const pages = await ctx.db.query("outboxConsumers").take(100);
    const jobs = await ctx.db.system.query("_scheduled_functions").take(1000);
    if (rows.length === 100 || pages.length === 100 || jobs.length === 1000)
      throw Error("Truncated log");
    const mail = [];
    const pushes = [];
    for (const d of rows) {
      if (d.channel === "email") {
        if (d.mode !== "capture") throw Error("Unexpected mail route");
        mail.push({ state: d.state, handoffs: d.handoffs });
        continue;
      }
      if (!d.simulated) throw Error("Unexpected push route");
      const attempts = await ctx.db
        .query("deliveryAttempts")
        .withIndex("by_deliveryId_and_attempt", (q) =>
          q.eq("deliveryId", d._id),
        )
        .take(10);
      pushes.push({
        id: d._id,
        notice: d.notice,
        registrationId: d.registrationId,
        roundId: d.roundId,
        matchId: d.matchId,
        reference: d.reference,
        state: d.state,
        suppression: d.suppression,
        confirmation: d.confirmation,
        handoffs: d.handoffs,
        attempts: attempts.map((a) => ({
          handoffAt: a.handoffAt,
          finishedAt: a.finishedAt,
          outcome: a.outcome,
          installationId: a.installationId,
          table: a.capture?.table,
        })),
      });
    }
    return {
      busy:
        pages.some((p) => p.dueAt !== undefined && p.dueAt <= now) ||
        rows.some(
          (d) =>
            d.state === "leased" ||
            d.state === "sending" ||
            (d.state === "ready" && d.dueAt! <= now),
        ),
      failedJobs: jobs
        .filter((j) => j.state.kind === "failed")
        .map((j) => j.name),
      pages: await Promise.all(
        pages
          .filter((p) => p.ownerId === ownerId)
          .map(async ({ _id, consumer, eventId }) => {
            const fact = (await ctx.db.get(eventId))?.fact;
            return {
              id: _id,
              consumer,
              roundId: fact && "roundId" in fact ? fact.roundId : undefined,
            };
          }),
      ),
      mail,
      pushes,
    };
  },
});
