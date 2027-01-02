import { v } from "convex/values";

import { internalMutation, mutation, query } from "./_generated/server";
import { userError } from "./model/errors";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { createSessionNow, seatLine } from "./model/line";
import { requestSeating, requireHoursAhead } from "./model/onDemand";
import { startSession } from "./model/progression";
import {
  lineOf,
  newestSession,
  playingSessions,
  registeringSession,
  seriesByPublicCode,
  splitSessionName,
  upcomingSessions,
  waitsToStart,
} from "./model/series";
import { seatsTaken } from "./model/seats";
import {
  addSessionTimes,
  seriesPage,
  viewSeries,
} from "./model/seriesSessions";
import { requireOrganizerAccess } from "./model/tournaments";
import {
  managedTournament,
  managedTournamentView,
  project,
  storedDoc,
} from "./model/views";
import { onDemandHoursValidator } from "./validators";

const sessionFields = storedDoc("tournaments").pick(
  "_id",
  "name",
  "publicCode",
  "lifecycle",
  "registration",
  "registrationOpensAt",
  "visibility",
  "startDate",
  "onDemand",
  "formingFrom",
  "timeZone",
  "playerCapacity",
);
const sessionSummary = sessionFields.extend({
  confirmedRegistrationCount: v.number(),
});

async function summaries(ctx: QueryCtx, sessions: Doc<"tournaments">[]) {
  return await Promise.all(
    sessions.map(async (event) => ({
      ...project(sessionFields, event),
      confirmedRegistrationCount: await seatsTaken(ctx, event._id),
    })),
  );
}

// The page a series link opens (CONTEXT.md "Series"). Unknown and hidden
// series answer alike.
export const get = query({
  args: { publicCode: v.string(), inviteCode: v.optional(v.string()) },
  returns: v.union(v.null(), seriesPage),
  handler: async (ctx, { publicCode, inviteCode }) => {
    const series = await seriesByPublicCode(ctx, publicCode);
    return series && (await viewSeries(ctx, series, inviteCode));
  },
});

// The series an organizer's event belongs to. Whatever is shared for the series
// follows its line or its newest session, whichever one the organizer is looking
// at.
export const forTournament = query({
  args: { tournamentId: v.id("tournaments") },
  returns: v.union(
    v.null(),
    v.object({
      name: v.string(),
      publicCode: v.string(),
      repeats: v.boolean(),
      // The on-demand event's hours, if it is one.
      repeatHours: v.union(v.null(), onDemandHoursValidator),
      // The line its sessions take players from, open or closed.
      line: v.union(v.null(), managedTournament),
      // The line, or the newest session of a scheduled series.
      newest: managedTournament,
      // The one whose start and price a printed code shows, if any can be
      // joined.
      registering: v.union(v.null(), managedTournament),
      // Those that have not started, soonest first.
      upcoming: v.array(sessionSummary),
      // Its sessions in play, newest first.
      playing: v.array(sessionSummary),
    }),
  ),
  handler: async (ctx, { tournamentId }) => {
    const { tournament } = await requireOrganizerAccess(ctx, tournamentId);
    const series =
      tournament.seriesId &&
      (await ctx.db.get("eventSeries", tournament.seriesId));
    if (!series) return null;
    const line = await lineOf(ctx, series);
    const newest = (await newestSession(ctx, series._id)) ?? tournament;
    const registering = await registeringSession(ctx, newest);
    const newestView = await managedTournamentView(ctx, newest);
    return {
      name: splitSessionName(newest.name).base,
      publicCode: series.publicCode,
      repeats: series.repeats,
      repeatHours: line?.onDemand ?? null,
      line:
        line?._id === newest._id
          ? newestView
          : line && (await managedTournamentView(ctx, line)),
      newest: newestView,
      registering:
        registering?._id === newest._id
          ? newestView
          : registering && (await managedTournamentView(ctx, registering)),
      upcoming: await summaries(ctx, await upcomingSessions(ctx, series._id)),
      playing: await summaries(ctx, await playingSessions(ctx, series._id)),
    };
  },
});

// Repeats a scheduled event at more times. The first ones give it a series.
export const addTimes = mutation({
  args: {
    tournamentId: v.id("tournaments"),
    startDates: v.array(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, { tournamentId, startDates }) => {
    const { tournament, user } = await requireOrganizerAccess(
      ctx,
      tournamentId,
    );
    await addSessionTimes(ctx, tournament, user, startDates);
    return null;
  },
});

// The line can be changed from any of its sessions.
async function requireLine(ctx: MutationCtx, tournamentId: Id<"tournaments">) {
  const { tournament, user } = await requireOrganizerAccess(ctx, tournamentId);
  const series =
    tournament.seriesId &&
    (await ctx.db.get("eventSeries", tournament.seriesId));
  const line = series && (await lineOf(ctx, series));
  if (!line) throw userError("Only on-demand events have a line.");
  return { line, seriesId: series._id, user };
}

export const setRepeats = mutation({
  args: { tournamentId: v.id("tournaments"), repeats: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { tournamentId, repeats }) => {
    const { line, seriesId } = await requireLine(ctx, tournamentId);
    if (repeats) {
      if (!waitsToStart(line))
        throw userError(
          "This event's line has closed. Make a copy to run it again.",
        );
      requireHoursAhead(line.onDemand!);
      if (line.inviteOnly)
        throw userError(`Turn off Invite only for ${line.name} first.`);
    }
    await ctx.db.patch("eventSeries", seriesId, {
      repeats,
      updatedAt: Date.now(),
    });
    // Enough may already be waiting behind a session that hasn't started.
    await requestSeating(ctx, line);
    return null;
  },
});

// Creates a session from the players waiting now, before they fill one.
export const createSession = mutation({
  args: { tournamentId: v.id("tournaments") },
  returns: v.id("tournaments"),
  handler: async (ctx, { tournamentId }) => {
    const { line, user } = await requireLine(ctx, tournamentId);
    return await createSessionNow(ctx, line, user);
  },
});

// Gives out the line's seats (model/line.ts).
export const seat = internalMutation({
  args: { lineId: v.id("tournaments") },
  returns: v.null(),
  handler: async (ctx, { lineId }) => {
    await seatLine(ctx, lineId);
    return null;
  },
});

// Starts a session once its line has filled it and everyone is checked in.
export const start = internalMutation({
  args: { tournamentId: v.id("tournaments") },
  returns: v.null(),
  handler: async (ctx, { tournamentId }) => {
    await startSession(ctx, tournamentId);
    return null;
  },
});
