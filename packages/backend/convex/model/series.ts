import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { hasOpenSeat } from "@paper-pairings/shared/event-start";
import { internal } from "../_generated/api";
import { userError } from "./errors";
import { moveInviteToSeries } from "./invites";
import { mintUniquePublicCode, parsePublicCode } from "./publicCodes";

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
    (["setup", "registration", "in_progress"] as const).map((lifecycle) =>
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

async function firstKept(events: AsyncIterable<Tournament>) {
  for await (const event of events)
    if (event.pendingCleanup === undefined) return event;
  return null;
}

// Past this many start times added since, an event is a timetable for good.
const MAX_SINCE = 100;

// The one session everything about Keep running follows: the newest that went
// on demand, over or not. The next session copies it, whatever start times were
// added since.
export async function repeatSource(ctx: QueryCtx, seriesId: Id<"eventSeries">) {
  let read = 0;
  for await (const event of seriesSessions(ctx, seriesId)) {
    if (event.onDemand && event.pendingCleanup === undefined) return event;
    if (++read === MAX_SINCE) break;
  }
  return null;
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
    (event.lifecycle === "setup" || event.lifecycle === "registration") &&
    event.pendingCleanup === undefined &&
    !event.draftStarted
  );
}

// The sessions of a series that have not started, soonest first.
export async function upcomingSessions(
  ctx: QueryCtx,
  seriesId: Id<"eventSeries">,
) {
  const upcoming = await Promise.all(
    (["setup", "registration"] as const).map((lifecycle) =>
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

// Whether anyone could take a seat in this session on the day that opens at
// `day`: right now, or once it begins.
function takesPlayers(event: Tournament, day: number) {
  return (
    event.pendingCleanup === undefined &&
    event.onDemand?.opensAt === day &&
    !event.inviteOnly &&
    hasOpenSeat(
      event,
      event.confirmedRegistrationCount,
      Math.max(Date.now(), day),
    )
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
      q.eq("seriesId", seriesId).eq("lifecycle", "registration"),
    )
    .order("desc")
    .take(MAX_REGISTERING);
}

// Another day's session never stands in for one on the day the series runs.
export async function openSession(
  ctx: QueryCtx,
  seriesId: Id<"eventSeries">,
  day: number,
  except?: Id<"tournaments">,
) {
  return (await listRegistering(ctx, seriesId)).find(
    (event) => event._id !== except && takesPlayers(event, day),
  );
}

// The session a printed code describes: the soonest it could bring players to,
// with room if any has. Those waiting on one day tie, and the newest leads. While
// the newest is public the code is the Public Code, which opens no private
// session.
export async function registeringSession(ctx: QueryCtx, newest: Tournament) {
  const { seriesId } = newest;
  if (!seriesId) return null;
  const opened = (await listRegistering(ctx, seriesId)).filter(
    (event) =>
      event.pendingCleanup === undefined &&
      !event.draftStarted &&
      (newest.visibility === "private" || event.visibility !== "private"),
  );
  opened.sort((a, b) => a.startDate - b.startDate);
  return (
    opened.find(
      (event) => event.confirmedRegistrationCount < event.playerCapacity,
    ) ??
    opened[0] ??
    null
  );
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
// with room on the day the series runs, opening another would undo that, so
// the series stops until they turn it on again. A full one was not: the next
// was asked for as it filled.
export async function sessionTakenAway(
  ctx: MutationCtx,
  tournament: Tournament,
) {
  const { seriesId } = tournament;
  if (!seriesId) return;
  if (!(await ctx.db.get("eventSeries", seriesId))?.repeats) return;
  const day = (await repeatSource(ctx, seriesId))?.onDemand?.opensAt ?? 0;
  const tookLastRoom =
    tournament.lifecycle === "setup" ||
    (takesPlayers(tournament, day) &&
      !(await openSession(ctx, seriesId, day, tournament._id)));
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

// The series an edited event belongs to. Going on demand gives an event one,
// and it keeps it if it later takes a set start.
export async function editedSeries(
  ctx: MutationCtx,
  before: Tournament,
  after: Tournament,
): Promise<Id<"eventSeries"> | undefined> {
  const { seriesId: current } = before;
  if (!after.onDemand) {
    if (!before.onDemand || !current) return current;
    if (
      (await upcomingSessions(ctx, current)).some(
        (event) => event._id !== before._id && event.onDemand,
      )
    )
      throw userError(
        "Another session of this event is waiting on demand, so this one can't take a set start.",
      );
    await stopRepeating(ctx, current);
    return current;
  }
  if (current) {
    // A series waits on demand or runs to a timetable, never both.
    if (
      !before.onDemand &&
      (await upcomingSessions(ctx, current)).some(
        (event) => event._id !== before._id && !event.onDemand,
      )
    )
      throw userError(
        "This event has other start times, so this session can't go on demand.",
      );
    const series = await ctx.db.get("eventSeries", current);
    if (series?.repeats && limitsAdmission(after) && !limitsAdmission(before))
      throw userError(
        "An event that keeps running can't use Invite only or Automatic waitlist. Turn off Keep running first.",
      );
    // Moving a session to another day can leave this one with none open.
    if (before.onDemand?.opensAt !== after.onDemand.opensAt)
      await requestNextSession(ctx, before);
    return current;
  }
  const seriesId = await createSeries(ctx, {
    organizationId: before.organizationId,
    createdBy: before.createdBy,
    repeats: false,
  });
  await moveInviteToSeries(ctx, before._id, seriesId);
  return seriesId;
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
