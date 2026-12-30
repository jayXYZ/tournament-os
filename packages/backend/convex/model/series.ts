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
// invite link and whether it repeats. Its name and settings are the newest
// session's, so changing the open session changes the ones after it.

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

// Newest first. Every session of a series opens after the last.
export function seriesSessions(ctx: QueryCtx, seriesId: Id<"eventSeries">) {
  return ctx.db
    .query("tournaments")
    .withIndex("by_seriesId", (q) => q.eq("seriesId", seriesId))
    .order("desc");
}

// The session a series takes its name, settings and day from. Its sharing and
// admission settings are the ones a printed code has to match.
export async function newestSession(
  ctx: QueryCtx,
  seriesId: Id<"eventSeries">,
) {
  for await (const event of seriesSessions(ctx, seriesId))
    if (event.pendingCleanup === undefined) return event;
  return null;
}

// "Friday draft" is followed by "Friday draft #2", then "Friday draft #3".
export function splitSessionName(name: string) {
  const match = /^(.*?) #(\d{1,6})$/.exec(name);
  return match
    ? { base: match[1], number: Number(match[2]) }
    : { base: name, number: 1 };
}

// Whether anyone could take a seat in this on-demand session right now.
function takesPlayers(event: Tournament, now: number) {
  return (
    event.pendingCleanup === undefined &&
    event.onDemand !== undefined &&
    !event.inviteOnly &&
    hasOpenSeat(event, event.confirmedRegistrationCount, now)
  );
}

// Several sessions can be registering at once: full ones that check-in still
// holds, and one a cancellation reopened. Newest first, so the one opened last
// is always among them.
const MAX_REGISTERING = 200;

export async function openSession(
  ctx: QueryCtx,
  seriesId: Id<"eventSeries">,
  except?: Id<"tournaments">,
) {
  const now = Date.now();
  const registering = await ctx.db
    .query("tournaments")
    .withIndex("by_seriesId_and_lifecycle", (q) =>
      q.eq("seriesId", seriesId).eq("lifecycle", "registration"),
    )
    .order("desc")
    .take(MAX_REGISTERING);
  return (
    registering.find(
      (event) => event._id !== except && takesPlayers(event, now),
    ) ?? null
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

// The organizer took away a session players could have joined. Opening
// another would undo that, so the series stops until they turn it on again.
export async function stopRepeatingWithout(
  ctx: MutationCtx,
  tournament: Tournament,
) {
  if (
    !tournament.seriesId ||
    tournament.draftStarted ||
    (tournament.lifecycle !== "setup" &&
      tournament.lifecycle !== "registration") ||
    (await openSession(ctx, tournament.seriesId, tournament._id))
  )
    return;
  await stopRepeating(ctx, tournament.seriesId);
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
    // A series follows its newest session, so it can't repeat a dated one.
    if (current && (await newestSession(ctx, current))?._id === before._id)
      await stopRepeating(ctx, current);
    else if (before.onDemand) await stopRepeatingWithout(ctx, before);
    return current;
  }
  if (current) {
    const series = await ctx.db.get("eventSeries", current);
    if (series?.repeats && limitsAdmission(after) && !limitsAdmission(before))
      throw userError(
        "An event that keeps running can't use personal invitations or an automatic waitlist. Turn off Keep running first.",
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

// Called once a session's row is gone.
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
