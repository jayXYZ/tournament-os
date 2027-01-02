import {
  MAX_SESSION_PLAYERS,
  onDemandRegistration,
  type OnDemandHours,
} from "@paper-pairings/shared/event-start";
import moment from "moment-timezone";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { userError } from "./errors";
import { validStartDate } from "./tournaments";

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

// Everyone joins a line within its hours, whoever adds them, so no session is
// created before it opens.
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

// Scheduled once an event with these hours can take players: its line starts
// moving as it opens (now, if it already has) and closes after its last start.
// The job checks the event's current hours, so changing them only adds jobs.
export async function scheduleOnDemandHours(
  ctx: MutationCtx,
  tournamentId: Id<"tournaments">,
  hours: OnDemandHours,
) {
  for (const at of [Math.max(hours.opensAt, Date.now()), hours.closesAt + 1])
    await ctx.scheduler.runAt(at, internal.series.seat, {
      lineId: tournamentId,
    });
}

// Called wherever a write can give a line's players seats or let a session
// start (an entry, a departure, a name, a check-in, a settings change). The
// seating runs in its own transaction and re-checks everything, so the
// triggering write never fails over it, and duplicate requests are harmless.
export async function requestSeating(
  ctx: MutationCtx,
  {
    _id,
    onDemand,
    formingFrom,
    lifecycle,
  }: Pick<Doc<"tournaments">, "_id" | "onDemand" | "formingFrom" | "lifecycle">,
) {
  const lineId = onDemand ? _id : formingFrom;
  if (lineId && lifecycle === "upcoming")
    await ctx.scheduler.runAfter(0, internal.series.seat, { lineId });
}

// Called when a session's players stop playing in it, or it ends or goes away. One
// of them can be waiting in the line, passed over until now.
export async function wakeLine(
  ctx: MutationCtx,
  { seriesId }: Pick<Doc<"tournaments">, "seriesId">,
) {
  const series = seriesId && (await ctx.db.get("eventSeries", seriesId));
  const line =
    series?.lineId && (await ctx.db.get("tournaments", series.lineId));
  if (line && line.pendingCleanup === undefined)
    await requestSeating(ctx, line);
}

// Whether the event's players have only had their cards held. A session charges
// them once it starts, and an event that ends first never does.
export function holdsCards(
  event: Pick<Doc<"tournaments">, "onDemand" | "formingFrom" | "lifecycle">,
) {
  return (
    event.lifecycle === "upcoming" &&
    (event.onDemand !== undefined || event.formingFrom !== undefined)
  );
}

// Players join a line, and it plays through its sessions.
export function requirePlayable(tournament: Doc<"tournaments">) {
  if (tournament.onDemand) throw userError(LINE_NEVER_PLAYS);
}
export const LINE_NEVER_PLAYS =
  "Players wait in line here and play in the sessions created from it.";

export function requireSessionSize(playerCapacity: number) {
  if (playerCapacity > MAX_SESSION_PLAYERS)
    throw userError(
      `An on-demand event can have at most ${MAX_SESSION_PLAYERS} players per session.`,
    );
}

export function validCheckInMinutes(minutes: number) {
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 60)
    throw userError("Give players 1 to 60 minutes to check in.");
  return minutes;
}
