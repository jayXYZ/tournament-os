import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import {
  onDemandRegistration,
  type OnDemandHours,
  unstartedOnDemandHours,
} from "@paper-pairings/shared/event-start";
import { internal } from "../_generated/api";
import { userError } from "./errors";
import { swissPhaseByOrder } from "./phases";
import { mintUniquePublicCode, parsePublicCode } from "./publicCodes";
import { hasSeats } from "./seats";

// A Series (CONTEXT.md "Series") is the parent of an event that runs more than
// once. Each run is a Session: an ordinary tournament with its own players,
// rounds, payments and code. The series holds only what they share, a code, an
// invite link and whether it repeats. Its name and sharing are the newest
// session's. The next on-demand session copies the last one, so changing the
// open one changes the ones after it. Scheduled ones keep their own settings.

type Tournament = Doc<"tournaments">;

export async function createSeries(
  ctx: MutationCtx,
  fields: Pick<Doc<"eventSeries">, "organizationId" | "createdBy" | "repeats">,
): Promise<Id<"eventSeries">> {
  return await ctx.db.insert("eventSeries", {
    ...fields,
    publicCode: await mintUniquePublicCode(ctx, "eventSeries"),
    updatedAt: Date.now(),
  });
}

export async function seriesByPublicCode(ctx: QueryCtx, rawCode: string) {
  const publicCode = parsePublicCode(rawCode);
  return publicCode === null
    ? null
    : await ctx.db
        .query("eventSeries")
        .withIndex("by_publicCode", (q) => q.eq("publicCode", publicCode))
        .unique();
}

// Newest first: the order they were added in, whenever each starts.
export function seriesSessions(ctx: QueryCtx, seriesId: Id<"eventSeries">) {
  return ctx.db
    .query("tournaments")
    .withIndex("by_seriesId", (q) => q.eq("seriesId", seriesId))
    .order("desc");
}

// The session a series takes its name and sharing from, which a printed code
// has to match. A scheduled session that is over stops counting while another
// isn't.
export async function newestSession(
  ctx: QueryCtx,
  seriesId: Id<"eventSeries">,
) {
  const latest = await firstKept(seriesSessions(ctx, seriesId));
  if (!latest || latest.onDemand || !isOver(latest)) return latest;
  // Looked up by state, so a long history is never read through.
  const live = await Promise.all(
    (["setup", "upcoming", "in_progress"] as const).map((lifecycle) =>
      firstKept(
        ctx.db
          .query("tournaments")
          .withIndex("by_seriesId_and_lifecycle", (q) =>
            q.eq("seriesId", seriesId).eq("lifecycle", lifecycle),
          )
          .order("desc"),
      ),
    ),
  );
  return newestOf([latest, ...live.filter((event) => event !== null)]);
}

// How far back from the newest session either search below goes. Sessions being
// deleted are soon gone, and past this many start times added since, an event is
// a timetable for good.
const MAX_SINCE = 100;

// The newest of these sessions that isn't being deleted.
function firstKept(events: AsyncIterable<Tournament>) {
  return firstRecent(events, () => true);
}

async function firstRecent(
  events: AsyncIterable<Tournament>,
  wanted: (event: Tournament) => boolean,
) {
  let read = 0;
  for await (const event of events) {
    if (event.pendingCleanup === undefined && wanted(event)) return event;
    if (++read === MAX_SINCE) break;
  }
  return null;
}

// The one session everything about Keep running follows: the newest that went
// on demand, over or not. The next session copies it, whatever start times were
// added since.
export async function repeatSource(ctx: QueryCtx, seriesId: Id<"eventSeries">) {
  return await firstRecent(
    seriesSessions(ctx, seriesId),
    (event) => event.onDemand !== undefined,
  );
}

// The same choice among sessions already read.
export function newestOf(events: Tournament[]) {
  const [latest, ...older] = [...events].sort(
    (a, b) => b._creationTime - a._creationTime,
  );
  return latest.onDemand || !isOver(latest)
    ? latest
    : (older.find((event) => !isOver(event)) ?? latest);
}

export function isOver({ lifecycle }: Tournament) {
  return lifecycle === "completed" || lifecycle === "cancelled";
}

export function waitsToStart(event: Doc<"tournaments">) {
  return (
    (event.lifecycle === "setup" || event.lifecycle === "upcoming") &&
    event.pendingCleanup === undefined
  );
}

// The sessions of a series that have not started, soonest first.
export async function upcomingSessions(
  ctx: QueryCtx,
  seriesId: Id<"eventSeries">,
) {
  const upcoming = await Promise.all(
    (["setup", "upcoming"] as const).map((lifecycle) =>
      ctx.db
        .query("tournaments")
        .withIndex("by_seriesId_and_lifecycle", (q) =>
          q.eq("seriesId", seriesId).eq("lifecycle", lifecycle),
        )
        .order("desc")
        .take(MAX_REGISTERING),
    ),
  );
  return upcoming
    .flat()
    .filter(waitsToStart)
    .sort((a, b) => a.startDate - b.startDate);
}

// "Friday draft" is followed by "Friday draft #2", then "Friday draft #3".
export function splitSessionName(name: string) {
  const match = /^(.*?) #(\d{1,6})$/.exec(name);
  return match
    ? { base: match[1], number: Number(match[2]) }
    : { base: name, number: 1 };
}

// Whether anyone could take a seat in this on-demand session while a series
// with these hours runs: right now, or once it opens. One the organizer closed
// by hand still counts, so the series never opens another around their choice.
async function takesPlayers(
  ctx: QueryCtx,
  event: Tournament,
  { opensAt }: OnDemandHours,
) {
  return (
    event.lifecycle === "upcoming" &&
    event.pendingCleanup === undefined &&
    event.onDemand !== undefined &&
    !event.inviteOnly &&
    onDemandRegistration(event, Math.max(Date.now(), opensAt)) === "open" &&
    (await hasSeats(ctx, event))
  );
}

// Several sessions can be registering at once: full ones that check-in still
// holds, and one a cancellation reopened. Newest first, so the one opened last
// is always among them.
export const MAX_REGISTERING = 200;

async function listRegistering(ctx: QueryCtx, seriesId: Id<"eventSeries">) {
  return await ctx.db
    .query("tournaments")
    .withIndex("by_seriesId_and_lifecycle", (q) =>
      q.eq("seriesId", seriesId).eq("lifecycle", "upcoming"),
    )
    .order("desc")
    .take(MAX_REGISTERING);
}

// A session with other hours counts only while it is open itself.
export async function openSession(
  ctx: QueryCtx,
  seriesId: Id<"eventSeries">,
  hours: OnDemandHours,
  except?: Id<"tournaments">,
) {
  for (const event of await listRegistering(ctx, seriesId))
    if (event._id !== except && (await takesPlayers(ctx, event, hours)))
      return event;
}

// The session a printed code describes: the soonest it could bring players to,
// with room if any has, and not one whose registration the organizer closed if
// another is open. Those that open together tie, and the newest leads. One
// already holding its Player Meeting, perhaps past its last start, comes last.
// While the newest is public the code is the Public Code, which opens no private
// session.
export async function registeringSession(ctx: QueryCtx, newest: Tournament) {
  const { seriesId } = newest;
  if (!seriesId) return null;
  const opened = (await listRegistering(ctx, seriesId)).filter(
    (event) =>
      event.pendingCleanup === undefined &&
      (newest.visibility === "private" || event.visibility !== "private"),
  );
  const from = (event: Tournament) =>
    unstartedOnDemandHours(event)?.opensAt ?? event.startDate;
  opened.sort((a, b) => from(a) - from(b));
  const free = await Promise.all(opened.map((event) => hasSeats(ctx, event)));
  const room = opened.filter((_, index) => free[index]);
  const roomy = [
    ...room.filter((event) => event.registration === "open"),
    ...room.filter((event) => event.registration === "closed"),
  ];
  for (const event of roomy) {
    const phase = await swissPhaseByOrder(ctx, event._id, 1);
    if (phase?.playerMeetingStatus !== "in_progress") return event;
  }
  return roomy[0] ?? opened[0] ?? null;
}

// Latecomers go to the next session, so one that repeats can neither queue
// them nor admit only people invited to it.
export function limitsAdmission(
  event: Pick<Tournament, "inviteOnly" | "automaticWaitlist">,
) {
  return !!event.inviteOnly || !!event.automaticWaitlist;
}

// Asks for the next session. It opens in its own transaction, so a failure
// there never blocks a seat or a start, and duplicate requests are harmless.
export async function requestNextSession(
  ctx: MutationCtx,
  tournament: Pick<Tournament, "seriesId">,
) {
  if (tournament.seriesId)
    await ctx.scheduler.runAfter(0, internal.series.openNext, {
      seriesId: tournament.seriesId,
    });
}

// The organizer cancelled or deleted a session. If it was the last one
// with room while the series runs, opening another would undo that, so
// the series stops until they turn it on again. A full one was not: the next
// was asked for as it filled.
export async function sessionTakenAway(
  ctx: MutationCtx,
  tournament: Tournament,
) {
  const { seriesId } = tournament;
  if (!seriesId) return;
  if (!(await ctx.db.get("eventSeries", seriesId))?.repeats) return;
  const hours = (await repeatSource(ctx, seriesId))?.onDemand;
  const tookLastRoom =
    tournament.lifecycle === "setup" ||
    (hours !== undefined &&
      (await takesPlayers(ctx, tournament, hours)) &&
      !(await openSession(ctx, seriesId, hours, tournament._id)));
  if (tookLastRoom) await stopRepeating(ctx, seriesId);
}

// Undoing the start of the session a series copies gives it a set start, so
// there is nothing left to repeat.
export async function stopRepeatingDated(
  ctx: MutationCtx,
  tournament: Tournament,
) {
  const { seriesId } = tournament;
  if (seriesId && (await repeatSource(ctx, seriesId))?._id === tournament._id)
    await stopRepeating(ctx, seriesId);
}

async function stopRepeating(ctx: MutationCtx, seriesId: Id<"eventSeries">) {
  const series = await ctx.db.get("eventSeries", seriesId);
  if (series?.repeats)
    await ctx.db.patch("eventSeries", seriesId, {
      repeats: false,
      updatedAt: Date.now(),
    });
}

// What an edit to an on-demand session means for its series.
export async function checkSeriesEdit(
  ctx: MutationCtx,
  before: Tournament,
  after: Tournament,
) {
  if (!before.seriesId || !before.onDemand) return;
  const series = await ctx.db.get("eventSeries", before.seriesId);
  if (series?.repeats && limitsAdmission(after) && !limitsAdmission(before))
    throw userError(
      "An event that keeps running can't use Invite only or Automatic waitlist. Turn off Keep running first.",
    );
  // New hours can leave the series with no session open.
  if (
    before.onDemand.opensAt !== after.onDemand?.opensAt ||
    before.onDemand.closesAt !== after.onDemand?.closesAt
  )
    await requestNextSession(ctx, before);
}

// Called once a session is deleted or leaves the series.
export async function deleteEmptySeries(
  ctx: MutationCtx,
  seriesId: Id<"eventSeries"> | undefined,
) {
  if (!seriesId || (await seriesSessions(ctx, seriesId).first())) return;
  const invite = await ctx.db
    .query("eventSeriesInvites")
    .withIndex("by_seriesId", (q) => q.eq("seriesId", seriesId))
    .unique();
  if (invite) await ctx.db.delete("eventSeriesInvites", invite._id);
  if (await ctx.db.get("eventSeries", seriesId))
    await ctx.db.delete("eventSeries", seriesId);
}
