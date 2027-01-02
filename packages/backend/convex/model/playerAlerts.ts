import { v, type Infer } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import {
  tournamentLifecycleValidator,
  tournamentMatchStatusValidator,
  tournamentParticipationStatusValidator,
} from "../validators";
import { currentUserOrNull } from "./access";
import { checkInDeadline } from "./lineEntries";
import { participantForUser } from "./participants";
import { currentPhaseOrNull } from "./phases";
import { alertSettings } from "./playerView";
import { account, choices } from "./push";
import { reminderIsDue } from "./reminders";
import { isPairingsVisibleToPlayers, playerMatchInRound } from "./tournaments";

const event = v.object({
  publicCode: v.string(),
  tournament: v.object({
    name: v.string(),
    lifecycle: tournamentLifecycleValidator,
  }),
  myRegistrationId: v.id("tournamentRegistrations"),
  myRegistrationStatus: tournamentParticipationStatusValidator,
  // Absent before play. Nothing but the start and a seat to check in to can
  // alert then. The settings are read again once it starts.
  alerts: v.optional(alertSettings),
});

export const playerAlertsValidator = v.array(
  v.union(
    event.extend({
      // "waiting" is every state with no pairing to announce.
      kind: v.union(v.literal("waiting"), v.literal("pairings_pending")),
      // A session their line seated them in, until they check in.
      checkIn: v.optional(
        v.object({
          tournamentId: v.id("tournaments"),
          by: v.number(),
        }),
      ),
    }),
    event.extend({
      kind: v.literal("match"),
      round: v.object({ roundNumber: v.number() }),
      match: v.object({
        _id: v.id("tournamentMatches"),
        tableNumber: v.union(v.number(), v.null()),
        matchStatus: tournamentMatchStatusValidator,
        alertsRetired: v.optional(v.literal(true)),
      }),
      me: v.object({ isBye: v.boolean() }),
    }),
  ),
);
type AlertEvent = Infer<typeof playerAlertsValidator>[number];

// Seats read per player. The index holds only confirmed, active entries in
// events that haven't ended, so only a player with more than this many of them
// loses alerts, for the latest starts.
const MAX_ENTRIES = 64;

// What the website's alerts need for every event the viewer is playing in.
// Every page a signed-in player opens outside the organizer workspace
// subscribes to this, so it reads only their own seat: no opponent, decklist
// or roster.
export async function playerAlerts(ctx: QueryCtx): Promise<AlertEvent[]> {
  const user = await currentUserOrNull(ctx);
  const participant = user && (await participantForUser(ctx, user._id));
  if (!participant) return [];
  const entries = await ctx.db
    .query("tournamentRegistrations")
    .withIndex("by_participantId_and_ended_and_statuses_and_start", (q) =>
      q
        .eq("participantId", participant._id)
        .eq("tournamentEnded", undefined)
        .eq("entryStatus", "confirmed")
        .eq("participationStatus", "active"),
    )
    .take(MAX_ENTRIES);
  if (entries.length === 0) return [];
  // The same for every event. Each adds only its own override.
  const settings = await account(ctx, user._id);
  const events = await Promise.all(
    entries.map((entry) => alertEvent(ctx, user, settings, entry)),
  );
  return events.filter((found) => found !== null);
}

async function alertEvent(
  ctx: QueryCtx,
  user: Doc<"users">,
  settings: Doc<"notificationSettings"> | null,
  registration: Doc<"tournamentRegistrations">,
): Promise<AlertEvent | null> {
  const tournament = await ctx.db.get("tournaments", registration.tournamentId);
  if (
    !tournament ||
    tournament.pendingCleanup ||
    // As with push, a suspended event alerts nobody.
    tournament.suspended ||
    tournament.format === "registration only" ||
    (tournament.lifecycle !== "upcoming" &&
      tournament.lifecycle !== "in_progress")
  )
    return null;
  const base = {
    publicCode: tournament.publicCode,
    tournament: { name: tournament.name, lifecycle: tournament.lifecycle },
    myRegistrationId: registration._id,
    myRegistrationStatus: "active" as const,
  };
  if (tournament.lifecycle === "upcoming") {
    const by = checkInDeadline(tournament, registration);
    return {
      ...base,
      kind: "waiting",
      ...(by !== undefined && {
        checkIn: { tournamentId: tournament._id, by },
      }),
    };
  }

  const { effective } = await choices(ctx, user._id, tournament._id, settings);
  const alerts = {
    inApp: effective.inApp,
    clockStarted: false,
    reminder: false,
  };
  const waiting = { ...base, alerts, kind: "waiting" as const };
  // The same order as the Player View (currentMatchForPlayer). A meeting or
  // draft runs only while the current round is over or not yet paired, so it
  // needs no check here.
  const phase = await currentPhaseOrNull(ctx, tournament._id);
  const round =
    phase?.phaseCurrentRound &&
    (await ctx.db.get("tournamentRounds", phase.phaseCurrentRound));
  if (
    !round ||
    round.roundStatus === "completed" ||
    registration.lateEntry?.roundIds.includes(round._id)
  )
    return waiting;
  // Held pairings: say that they are pending and nothing more.
  if (!isPairingsVisibleToPlayers(round))
    return { ...waiting, kind: "pairings_pending" };
  const found = await playerMatchInRound(ctx, registration._id, round._id);
  if (!found) return waiting;
  const { match, myRow } = found;
  return {
    ...base,
    kind: "match",
    alerts: {
      ...alerts,
      clockStarted: !!round.clockStarted,
      reminder: await reminderIsDue(ctx, tournament, match, registration._id),
    },
    round: { roundNumber: round.roundNumber },
    match: {
      _id: match._id,
      tableNumber: match.tableNumber ?? null,
      matchStatus: match.matchStatus,
      ...(round.alertsRetired ? { alertsRetired: true as const } : {}),
    },
    me: { isBye: myRow.isBye },
  };
}
