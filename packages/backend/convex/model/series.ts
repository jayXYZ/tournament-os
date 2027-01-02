import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { userError } from "./errors";
import { swissPhaseByOrder } from "./phases";
import { mintUniquePublicCode, parsePublicCode } from "./publicCodes";
import { hasSeats } from "./seats";

// A Series (CONTEXT.md "Series") is the parent of an event that runs more than
// once. Each run is a Session: an ordinary tournament with its own players,
// rounds, payments and code. The series holds only what they share, a code, an
// invite link and, for an on-demand event, its line (model/line.ts) and whether
// it keeps running. Its name and sharing are the line's, and so are the settings
// of each session the line creates. A scheduled series has no line: its name and
// sharing are its newest session's, and each session keeps its own settings.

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

// The line an on-demand event's sessions take their players from, open or
// closed. A scheduled series has none.
export async function lineOf(
  ctx: QueryCtx,
  { _id, lineId }: Doc<"eventSeries">,
) {
  const line = lineId && (await ctx.db.get("tournaments", lineId));
  // A draft leaves its series when it is cancelled.
  return line?.seriesId === _id && line.pendingCleanup === undefined
    ? line
    : null;
}

// Newest first: the order they were added in, whenever each starts.
export function seriesSessions(ctx: QueryCtx, seriesId: Id<"eventSeries">) {
  return ctx.db
    .query("tournaments")
    .withIndex("by_seriesId", (q) => q.eq("seriesId", seriesId))
    .order("desc");
}

// The event a series takes its name and sharing from, which a printed code has to
// match: its line, or its newest session. A session that is over stops counting
// while another isn't.
export async function newestSession(
  ctx: QueryCtx,
  seriesId: Id<"eventSeries">,
) {
  const series = await ctx.db.get("eventSeries", seriesId);
  const line = series && (await lineOf(ctx, series));
  if (line) return line;
  const latest = await firstKept(seriesSessions(ctx, seriesId));
  if (!latest || !isOver(latest)) return latest;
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

// The same choice among sessions already read.
export function newestOf(events: Tournament[]) {
  const [latest, ...older] = [...events].sort(
    (a, b) => b._creationTime - a._creationTime,
  );
  return !isOver(latest)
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

// The sessions of a series that have not started, soonest first. A line is not
// one of them.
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
    .filter((event) => waitsToStart(event) && !event.onDemand)
    .sort((a, b) => a.startDate - b.startDate);
}

const MAX_PLAYING = 50;

export function playingSessions(ctx: QueryCtx, seriesId: Id<"eventSeries">) {
  return ctx.db
    .query("tournaments")
    .withIndex("by_seriesId_and_lifecycle", (q) =>
      q.eq("seriesId", seriesId).eq("lifecycle", "in_progress"),
    )
    .order("desc")
    .take(MAX_PLAYING);
}

// "Friday draft" is followed by "Friday draft #2", then "Friday draft #3".
export function splitSessionName(name: string) {
  const match = /^(.*?) #(\d{1,6})$/.exec(name);
  return match
    ? { base: match[1], number: Number(match[2]) }
    : { base: name, number: 1 };
}

// A timetable can have many sessions registering at once. Newest first, so the
// one added last is always among them.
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

// The event a printed code describes. That is the line while it is open.
// Otherwise it is the session starting soonest, with room if any has, and not
// one whose registration the organizer closed if another is open. One already
// holding its Player Meeting comes last.
// While the newest is public the code is the Public Code, which opens no private
// session.
export async function registeringSession(ctx: QueryCtx, newest: Tournament) {
  const { seriesId } = newest;
  if (!seriesId) return null;
  if (newest.onDemand) return newest.lifecycle === "upcoming" ? newest : null;
  const opened = (await listRegistering(ctx, seriesId)).filter(
    (event) =>
      event.pendingCleanup === undefined &&
      (newest.visibility === "private" || event.visibility !== "private"),
  );
  opened.sort((a, b) => a.startDate - b.startDate);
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

// A line that keeps running takes whoever comes, so it can't admit only people
// invited to it.
export async function checkSeriesEdit(
  ctx: QueryCtx,
  before: Tournament,
  after: Tournament,
) {
  if (!before.seriesId || !before.onDemand) return;
  const series = await ctx.db.get("eventSeries", before.seriesId);
  if (series?.repeats && after.inviteOnly && !before.inviteOnly)
    throw userError(
      "An event that keeps running can't use Invite only. Turn off Keep running first.",
    );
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
