import { v } from "convex/values";

import { internalMutation, mutation, query } from "./_generated/server";
import { userError } from "./model/errors";
import { requireHoursAhead } from "./model/onDemand";
import { requirePublishable } from "./model/organizationReview";
import { requireTournamentFee } from "./model/payments";
import {
  limitsAdmission,
  newestSession,
  registeringSession,
  repeatSource,
  requestNextSession,
  seriesByPublicCode,
  splitSessionName,
  upcomingSessions,
} from "./model/series";
import { seatsTaken } from "./model/seats";
import {
  addSessionTimes,
  conventionEnded,
  openNextSession,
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

const upcomingSession = storedDoc("tournaments").pick(
  "_id",
  "name",
  "publicCode",
  "lifecycle",
  "registration",
  "registrationOpensAt",
  "visibility",
  "startDate",
  "onDemand",
  "timeZone",
  "playerCapacity",
);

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

// The series an organizer's session belongs to. Whatever is shared for the
// series follows its newest session, whichever one the organizer is looking at.
export const forTournament = query({
  args: { tournamentId: v.id("tournaments") },
  returns: v.union(
    v.null(),
    v.object({
      name: v.string(),
      publicCode: v.string(),
      repeats: v.boolean(),
      // The hours of the session the next one copies, if any was on demand.
      repeatHours: v.union(v.null(), onDemandHoursValidator),
      newest: managedTournament,
      // The one whose start and price a printed code shows, if any can be
      // joined.
      registering: v.union(v.null(), managedTournament),
      // Those that have not started, soonest first.
      upcoming: v.array(
        upcomingSession.extend({ confirmedRegistrationCount: v.number() }),
      ),
    }),
  ),
  handler: async (ctx, { tournamentId }) => {
    const { tournament } = await requireOrganizerAccess(ctx, tournamentId);
    const series =
      tournament.seriesId &&
      (await ctx.db.get("eventSeries", tournament.seriesId));
    if (!series) return null;
    const newest = (await newestSession(ctx, series._id)) ?? tournament;
    const registering = await registeringSession(ctx, newest);
    const newestView = await managedTournamentView(ctx, newest);
    return {
      name: splitSessionName(newest.name).base,
      publicCode: series.publicCode,
      repeats: series.repeats,
      repeatHours: (await repeatSource(ctx, series._id))?.onDemand ?? null,
      newest: newestView,
      registering:
        registering?._id === newest._id
          ? newestView
          : registering && (await managedTournamentView(ctx, registering)),
      upcoming: await Promise.all(
        (await upcomingSessions(ctx, series._id)).map(async (event) => ({
          ...project(upcomingSession, event),
          confirmedRegistrationCount: await seatsTaken(ctx, event._id),
        })),
      ),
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

export const setRepeats = mutation({
  args: { tournamentId: v.id("tournaments"), repeats: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { tournamentId, repeats }) => {
    const { tournament } = await requireOrganizerAccess(ctx, tournamentId);
    const { seriesId } = tournament;
    if (!seriesId) throw userError("Only on-demand events can keep running.");
    if (repeats) {
      // The next session copies this one, whichever the organizer is on.
      const source = await repeatSource(ctx, seriesId);
      if (!source?.onDemand)
        throw userError(
          `${tournament.name} isn't on demand, so there is nothing to keep running.`,
        );
      requireHoursAhead(source.onDemand);
      if (source.lifecycle !== "setup") await requirePublishable(ctx, source);
      if (
        (await upcomingSessions(ctx, seriesId)).some((event) => !event.onDemand)
      )
        throw userError(
          "Start or cancel this event's scheduled sessions before it keeps running.",
        );
      if (await conventionEnded(ctx, source))
        throw userError(
          `The convention ${source.name} belongs to is over, so no more sessions can open.`,
        );
      if (limitsAdmission(source))
        throw userError(
          `Turn off Invite only and Automatic waitlist for ${source.name} first.`,
        );
      if (source.entryFeeCents)
        await requireTournamentFee(ctx, source, source.entryFeeCents);
    }
    await ctx.db.patch("eventSeries", seriesId, {
      repeats,
      updatedAt: Date.now(),
    });
    // Nothing may be open: the last session filled, or was cancelled.
    if (repeats) await requestNextSession(ctx, tournament);
    return null;
  },
});

export const openNext = internalMutation({
  args: { seriesId: v.id("eventSeries") },
  returns: v.null(),
  handler: async (ctx, { seriesId }) => {
    await openNextSession(ctx, seriesId);
    return null;
  },
});
