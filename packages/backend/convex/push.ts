import { enforceRateLimit } from "./rateLimits";
import { v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import { internal } from "./_generated/api";
import {
  deliveryNotice,
  notice,
  ownerId,
  channels,
  preferences,
  device,
  deviceRegistration,
} from "./pushValues";
import * as push from "./model/push";
import { setSchedule } from "./model/reminders";
import { currentUserOrNull } from "./model/access";
import { canViewConvention } from "./model/conventions";
import { eventPublication } from "./model/publication";
import { registrationForUser } from "./model/registrations";
import {
  isPairingsVisibleToPlayers,
  playerMatchInRound,
} from "./model/tournaments";
import { currentMatchForPlayer } from "./model/playerView";

export const settings = query({
  args: { ownerId: v.optional(ownerId) },
  returns: v.union(
    v.null(),
    v.object({
      settings: preferences,
      configured: v.boolean(),
      limits: v.optional(channels),
      effective: channels,
    }),
  ),
  handler: (ctx, args) => push.read(ctx, args.ownerId),
});
export const save = mutation({
  args: { settings: preferences },
  returns: v.null(),
  handler: async (ctx, args) => {
    await enforceRateLimit(ctx, "notifications");
    await push.save(ctx, args.settings);
  },
});
export const override = mutation({
  args: { ownerId, channels: v.union(channels, v.null()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    await enforceRateLimit(ctx, "notifications");
    await push.limit(ctx, args.ownerId, args.channels);
  },
});
export const setAlert = mutation({
  args: {
    ownerId: v.optional(ownerId),
    alert: notice,
    on: v.boolean(),
    zone: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await enforceRateLimit(ctx, "notifications");
    await push.setAlert(ctx, args);
  },
});
export const schedule = mutation({
  args: {
    tournamentId: v.id("tournaments"),
    minutes: v.union(v.number(), v.null()),
  },
  returns: v.null(),
  handler: (ctx, args) => setSchedule(ctx, args.tournamentId, args.minutes),
});
export const register = mutation({
  args: deviceRegistration.fields,
  returns: v.null(),
  handler: async (ctx, args) => {
    await enforceRateLimit(ctx, "pushDevice");
    await push.register(ctx, args);
  },
});
export const detach = mutation({
  args: { installation: v.string() },
  returns: v.null(),
  handler: (ctx, args) => push.detach(ctx, args.installation),
});
export const devices = query({
  args: { installation: v.optional(v.string()) },
  returns: v.array(
    device.extend({
      id: v.id("pushDevices"),
      current: v.boolean(),
      preferred: v.boolean(),
      available: v.boolean(),
    }),
  ),
  handler: (ctx, args) => push.list(ctx, args.installation),
});
export const prefer = mutation({
  args: { id: v.id("pushDevices") },
  returns: v.null(),
  handler: async (ctx, args) => {
    await enforceRateLimit(ctx, "pushDevice");
    await push.prefer(ctx, args.id);
  },
});

// Call from the account deletion workflow after disabling the account.
// A missing user already fails the worker's final authorization check.
export const purge = internalMutation({
  args: { userId: v.id("users") },
  returns: v.null(),
  handler: async (ctx, { userId }) => {
    const devices = await ctx.db
      .query("pushDevices")
      .withIndex("by_userId_and_priority", (q) => q.eq("userId", userId))
      .take(12);
    const account = await ctx.db
      .query("notificationSettings")
      .withIndex("by_userId", (q) => q.eq("userId", userId))
      .unique();
    if (account) await ctx.db.delete("notificationSettings", account._id);
    const overrides = await ctx.db
      .query("notificationOverrides")
      .withIndex("by_userId_and_ownerId", (q) => q.eq("userId", userId))
      .take(128);
    for (const row of devices) await ctx.db.delete("pushDevices", row._id);
    for (const row of overrides)
      await ctx.db.delete("notificationOverrides", row._id);
    if (overrides.length === 128)
      await ctx.scheduler.runAfter(0, internal.push.purge, { userId });
  },
});

// A child event may offer a secondary handoff. Only the server chooses
// the parent, after checking current visibility for the authenticated viewer.
const convention = v.optional(
  v.object({ kind: v.literal("convention"), code: v.string() }),
);
const foreground = v.object({
  registrationId: v.id("tournamentRegistrations"),
  notice: deliveryNotice,
});
const destination = v.union(
  v.object({
    kind: v.literal("tournament"),
    code: v.string(),
    convention,
    foreground,
  }),
  v.object({
    kind: v.literal("history"),
    foreground,
    code: v.string(),
    convention,
    round: v.number(),
  }),
  v.object({
    kind: v.union(v.literal("match"), v.literal("report")),
    foreground,
    code: v.string(),
    matchId: v.id("tournamentMatches"),
    convention,
  }),
);
export const resolve = query({
  args: { reference: v.string() },
  returns: v.union(v.null(), destination),
  handler: async (ctx, { reference }) => {
    const user = await currentUserOrNull(ctx);
    if (!user || reference.length !== 36) return null;
    const d = await ctx.db
      .query("deliveries")
      .withIndex("by_reference", (q) => q.eq("reference", reference))
      .unique();
    if (
      d?.channel !== "push" ||
      user._id !== d.userId ||
      !["sending", "accepted", "parked"].includes(d.state)
    )
      return null;
    const asked = d.notice === "check_in";
    // A missed check-in returns the entry to the line, whose page says so.
    const ownerId =
      (asked &&
        (await ctx.db.get("tournamentRegistrations", d.registrationId))
          ?.tournamentId) ||
      d.ownerId;
    const tournament = await ctx.db.get("tournaments", ownerId);
    if (
      !tournament ||
      tournament.pendingCleanup ||
      (tournament.lifecycle === "cancelled" && !asked)
    )
      return null;
    const code = tournament.publicCode;
    const access = await eventPublication(ctx, { publicCode: code });
    const reg = await registrationForUser(ctx, ownerId, user._id);
    if (
      !access ||
      reg?._id !== d.registrationId ||
      (!asked &&
        (!access.publication.pairings || reg.entryStatus !== "confirmed"))
    )
      return null;
    const foreground = {
      registrationId: reg._id,
      notice: d.renderedNotice ?? d.notice,
    };
    const parent =
      tournament.conventionId &&
      (await ctx.db.get("conventions", tournament.conventionId));
    const convention =
      parent && (await canViewConvention(ctx, parent, undefined))
        ? { kind: "convention" as const, code: parent.publicCode }
        : undefined;
    if (asked)
      return { kind: "tournament" as const, code, convention, foreground };
    const round =
      d.roundId && (await ctx.db.get("tournamentRounds", d.roundId));
    if (!round || round.tournamentId !== d.ownerId) return null;
    if (d.notice === "tournament")
      return { kind: "tournament" as const, code, convention, foreground };
    if (!isPairingsVisibleToPlayers(round)) return null;
    const seat = await playerMatchInRound(ctx, d.registrationId, round._id);
    if (!seat || seat.match._id !== d.matchId) return null;
    const view = await currentMatchForPlayer(ctx, tournament, reg);
    if (
      view.kind !== "match" ||
      view.match._id !== d.matchId ||
      view.match.matchStatus !== "upcoming" ||
      view.myRegistrationStatus !== "active" ||
      round.alertsRetired
    )
      return {
        kind: "history" as const,
        foreground,
        code,
        convention,
        round: round.roundNumber,
      };
    if (d.notice === "reminder" && seat.match.tableEmpty) return null;
    return {
      kind: d.notice === "reminder" ? ("report" as const) : ("match" as const),
      code,
      matchId: d.matchId,
      foreground,
      convention,
    };
  },
});
