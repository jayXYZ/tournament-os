import {
  onDemandHours,
  onDemandRegistration,
  type OnDemandHours,
} from "@paper-pairings/shared/event-start";
import moment from "moment-timezone";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { userError } from "./errors";
import { hasSeats } from "./seats";
import { requestNextSession } from "./series";
import { validStartDate } from "./tournaments";

type OnDemandState = Pick<
  Doc<"tournaments">,
  | "_id"
  | "onDemand"
  | "lifecycle"
  | "pendingCleanup"
  | "playerCapacity"
  | "seriesId"
>;

// The start fields of an event waiting on these hours. Its opening time can be
// past, which opens it at once. Its last start can't.
export function onDemandStart(hours: OnDemandHours, timeZone: string) {
  const { opensAt, closesAt } = hours;
  validStartDate(opensAt);
  validStartDate(closesAt);
  if (closesAt <= opensAt)
    throw userError("The last start has to be after the event opens.");
  requireWithinDay(hours, timeZone);
  requireHoursAhead(hours);
  return { onDemand: { opensAt, closesAt }, startDate: closesAt };
}

// The last start is no later than the same wall time the next day, however long
// a clock change makes that. A card hold then stays well within its bank's
// limit, and nights are covered. A new zone can break this for unchanged hours.
export function requireWithinDay(
  { opensAt, closesAt }: OnDemandHours,
  timeZone: string,
) {
  // Read as if in UTC, so a skipped or repeated hour can't shift the limit.
  const wall = (instant: number) =>
    instant + moment.tz(instant, timeZone).utcOffset() * 60_000;
  if (wall(closesAt) > wall(opensAt) + 86_400_000)
    throw userError(
      "The last start has to be within a day of the event opening. Make a copy for each further day.",
    );
}

export function requireHoursAhead({ closesAt }: OnDemandHours) {
  if (closesAt < Date.now())
    throw userError(
      "This event's last start has passed. Choose one that is still to come.",
    );
}

// Every seat in a waiting event is taken within its hours, whoever takes it, so
// the event can never fill and start before it opens.
export function requireOnDemandOpen(tournament: Doc<"tournaments">) {
  const state = onDemandRegistration(tournament, Date.now());
  if (state === "early")
    throw userError(
      `Registration opens on ${moment
        .tz(tournament.onDemand!.opensAt, tournament.timeZone)
        .format("dddd, MMMM D [at] h:mm A z")}.`,
    );
  if (state === "over")
    throw userError(
      "This event's last start has passed, so registration is closed.",
    );
}

// Scheduled once an event with these hours can take players. As it opens (now,
// if it already has), a field filled by test players starts and a waitlist
// moves. An unfilled event ends after its last start. Each job checks the
// event's current hours, so changing them only adds jobs.
export async function scheduleOnDemandHours(
  ctx: MutationCtx,
  tournamentId: Id<"tournaments">,
  hours: OnDemandHours,
) {
  const { lifecycle, registrations } = internal.tournaments;
  for (const job of [lifecycle.startOnDemand, registrations.advanceWaitlist])
    await ctx.scheduler.runAt(Math.max(hours.opensAt, Date.now()), job, {
      tournamentId,
    });
  await ctx.scheduler.runAt(
    hours.closesAt + 1,
    internal.tournaments.lifecycle.closeOnDemand,
    { tournamentId },
  );
}

// Whether an on-demand event (CONTEXT.md "On-demand Event") has the field it
// was waiting for. Only confirmed seats count: an application or an unpaid
// order never starts play.
export async function onDemandFieldComplete(
  ctx: QueryCtx,
  tournament: OnDemandState,
) {
  return (
    tournament.lifecycle === "upcoming" &&
    onDemandHours(tournament) !== null &&
    tournament.pendingCleanup === undefined &&
    !(await hasSeats(ctx, tournament))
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
  if (!(await onDemandFieldComplete(ctx, tournament))) return;
  // Asked for separately, so whatever holds or fails this start never turns
  // the next player away.
  await requestNextSession(ctx, tournament);
  await ctx.scheduler.runAfter(
    0,
    internal.tournaments.lifecycle.startOnDemand,
    { tournamentId: tournament._id },
  );
}

// A full event outlives its last start for the organizer to start. Once it
// loses a seat it can no longer fill, so it ends like any other that didn't.
export async function requestOnDemandClose(
  ctx: MutationCtx,
  tournament: OnDemandState,
) {
  if (onDemandRegistration(tournament, Date.now()) === "over")
    await ctx.scheduler.runAfter(
      0,
      internal.tournaments.lifecycle.closeOnDemand,
      { tournamentId: tournament._id },
    );
}
