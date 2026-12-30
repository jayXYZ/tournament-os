import {
  onDemandDay,
  onDemandRegistration,
  type OnDemandDay,
} from "@paper-pairings/shared/event-start";
import moment from "moment-timezone";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { userError } from "./errors";
import { requestNextSession } from "./series";

type OnDemandState = Pick<
  Doc<"tournaments">,
  | "_id"
  | "onDemand"
  | "lifecycle"
  | "pendingCleanup"
  | "confirmedRegistrationCount"
  | "playerCapacity"
  | "seriesId"
>;

function dayOn(date: string, timeZone: string): OnDemandDay {
  const day = moment.tz(date, "YYYY-MM-DD", timeZone).startOf("day");
  return {
    opensAt: day.valueOf(),
    // Measured from the next midnight: where clocks go back at midnight, the
    // day's last hour happens twice.
    closesAt: day.clone().add(1, "day").startOf("day").valueOf() - 1,
  };
}

function dateOf(instant: number, timeZone: string) {
  return moment.tz(instant, timeZone).format("YYYY-MM-DD");
}

// The start fields of an event waiting on the day that contains `instant`.
export function onDemandStart(instant: number, timeZone: string) {
  const onDemand = dayOn(dateOf(instant, timeZone), timeZone);
  requireDayAhead(onDemand);
  return { onDemand, startDate: onDemand.closesAt };
}

// The same calendar day in another time zone.
export function dayInZone(day: OnDemandDay, from: string, to: string) {
  return dayOn(dateOf(day.opensAt, from), to);
}

// The start fields after a waiting event moves to another time zone.
export function onDemandStartInZone(
  day: OnDemandDay,
  from: string,
  to: string,
) {
  const onDemand = dayInZone(day, from, to);
  requireDayAhead(onDemand);
  return { onDemand, startDate: onDemand.closesAt };
}

export function requireDayAhead(day: OnDemandDay) {
  if (day.closesAt < Date.now())
    throw userError(
      "This event's day has passed. Choose today or a later day.",
    );
}

// Every seat in a waiting event is taken on its day, whoever takes it, so the
// event can never fill and start before then.
export function requireOnDemandOpen(tournament: Doc<"tournaments">) {
  const state = onDemandRegistration(tournament, Date.now());
  if (state === "early")
    throw userError(
      `Registration opens on ${moment
        .tz(tournament.onDemand!.opensAt, tournament.timeZone)
        .format("dddd, MMMM D")}.`,
    );
  if (state === "over")
    throw userError("This event's day is over, so registration is closed.");
}

// Scheduled once an event on this day can take players. As the day opens (now,
// if it already has), a field filled by test players or before the event was on
// demand starts, and a waitlist moves. An unfilled event ends with the day.
// Each job checks the event's current day, so moving it only adds jobs.
export async function scheduleOnDemandDay(
  ctx: MutationCtx,
  tournamentId: Id<"tournaments">,
  day: OnDemandDay,
) {
  const { lifecycle, registrations } = internal.tournaments;
  for (const job of [lifecycle.startOnDemand, registrations.advanceWaitlist])
    await ctx.scheduler.runAt(Math.max(day.opensAt, Date.now()), job, {
      tournamentId,
    });
  await ctx.scheduler.runAt(
    day.closesAt + 1,
    internal.tournaments.lifecycle.closeOnDemandDay,
    { tournamentId },
  );
}

// Whether an on-demand event (CONTEXT.md "On-demand Event") has the field it
// was waiting for. Only confirmed seats count: an application or an unpaid
// order never starts play.
export function onDemandFieldComplete(tournament: OnDemandState) {
  return (
    tournament.lifecycle === "registration" &&
    onDemandDay(tournament) !== null &&
    tournament.pendingCleanup === undefined &&
    tournament.confirmedRegistrationCount >= tournament.playerCapacity
  );
}

// Called wherever a write can complete the field or clear what held its start
// (a seat, a name, a check-in, a settings change). The start runs in its own
// transaction and re-checks everything, so the triggering write never fails
// over a start that cannot happen yet, and duplicate requests are harmless.
export async function requestOnDemandStart(
  ctx: MutationCtx,
  tournament: OnDemandState,
) {
  if (!onDemandFieldComplete(tournament)) return;
  // Asked for separately, so whatever holds or fails this start never turns
  // the next player away.
  await requestNextSession(ctx, tournament);
  await ctx.scheduler.runAfter(
    0,
    internal.tournaments.lifecycle.startOnDemand,
    { tournamentId: tournament._id },
  );
}

// A full event outlives its day for the organizer to start. Once it loses a
// seat it can no longer fill, so it ends like any other that didn't.
export async function requestOnDemandClose(
  ctx: MutationCtx,
  tournament: OnDemandState,
) {
  if (onDemandRegistration(tournament, Date.now()) === "over")
    await ctx.scheduler.runAfter(
      0,
      internal.tournaments.lifecycle.closeOnDemandDay,
      { tournamentId: tournament._id },
    );
}
