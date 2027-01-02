import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { auditPlayerRef, logAuditEvent } from "./auditLog";
import { userError } from "./errors";
import { releaseHold } from "../payments/holds";
import { setRegistrationState } from "./participation";
import { heldOrderForRegistration, moveOrders } from "./payments";
import { participantForUser } from "./participants";
import { tiebreakRandom } from "./random";
import {
  registrationForParticipant,
  registrationForUser,
} from "./registrations";

// Entries moving between a line and its sessions (model/line.ts). The row keeps
// its ID, so its orders, lists and answers, and any webhook still on its way,
// keep finding it.

type Tournament = Doc<"tournaments">;
type Registration = Doc<"tournamentRegistrations">;

// The caller keeps both events' counts.
export async function moveEntry(
  ctx: MutationCtx,
  entry: Registration,
  to: Tournament,
  checkInBy?: number,
) {
  const registrationId = entry._id;
  const participant = await ctx.db.get("participants", entry.participantId);
  const user =
    participant?.userId && (await ctx.db.get("users", participant.userId));
  await ctx.db.patch("tournamentRegistrations", registrationId, {
    tournamentId: to._id,
    tournamentStartDate: to.startDate,
    tiebreakRandom: tiebreakRandom(
      to.seed,
      String(user ? user.publicCode : entry.participantId),
    ),
    attendance: undefined,
    // A check-in meant for the last seat can't apply to this one.
    attendanceRevision: (entry.attendanceRevision ?? 0) + 1,
    checkInBy,
    // Both are made from the event's ID, and only replay its own enrollments.
    csvEmailKey: undefined,
    updatedAt: Date.now(),
  });
  await moveOrders(ctx, registrationId, to._id);
  for (const table of [
    "tournamentDecklists",
    "tournamentDecklistOriginals",
    "registrationAnswers",
  ] as const) {
    const row = await ctx.db
      .query(table)
      .withIndex("by_registrationId", (q) =>
        q.eq("registrationId", registrationId),
      )
      .unique();
    if (row) await ctx.db.patch(table, row._id, { tournamentId: to._id });
  }
  const enrollments = ctx.db
    .query("rosterEnrollmentEmails")
    .withIndex("by_registrationId", (q) =>
      q.eq("registrationId", registrationId),
    );
  for await (const { _id } of enrollments)
    await ctx.db.delete("rosterEnrollmentEmails", _id);
}

// A player who loses a seat before the start goes back to the line as
// cancelled, so they can rejoin it, even for the seat they just lost. Called
// last, once their money is settled. Without an open line the row stays.
export async function returnToLine(
  ctx: MutationCtx,
  session: Tournament,
  registrationId: Id<"tournamentRegistrations">,
) {
  const line = await openLineOf(ctx, session);
  const entry = await ctx.db.get("tournamentRegistrations", registrationId);
  if (
    line &&
    entry &&
    !(await registrationForParticipant(ctx, line._id, entry.participantId))
  )
    await moveEntry(ctx, entry, line);
}

// The line still sending players to this session, if any.
export async function openLineOf(
  ctx: QueryCtx,
  { formingFrom }: Pick<Tournament, "formingFrom">,
) {
  const line = formingFrom && (await ctx.db.get("tournaments", formingFrom));
  return line && isOpenLine(line) ? line : null;
}

export function isOpenLine(event: Tournament) {
  return (
    event.onDemand !== undefined &&
    event.lifecycle === "upcoming" &&
    event.pendingCleanup === undefined
  );
}

// Staff add players to the line, never around it into a session.
export async function requireOwnEntries(ctx: QueryCtx, tournament: Tournament) {
  if (await openLineOf(ctx, tournament))
    throw userError(
      "This session takes its players from the line. Add them there instead.",
    );
}

// The caller releases the session's seat.
export async function missCheckIn(
  ctx: MutationCtx,
  session: Tournament,
  entry: Registration,
) {
  const held = await heldOrderForRegistration(ctx, entry._id);
  await setRegistrationState(ctx, entry._id, {
    entryStatus: "cancelled",
    cancellationFact: "removed",
  });
  await logAuditEvent(ctx, {
    tournamentId: session._id,
    actorRole: "system",
    event: { type: "check_in_missed", player: auditPlayerRef(entry) },
  });
  await ctx.db.patch("tournamentRegistrations", entry._id, {
    missedCheckIn: { session: session.name, held: held !== null },
  });
  if (held) await releaseHold(ctx, held, entry);
  await returnToLine(ctx, session, entry._id);
}

// When this entry's seat goes to the next player. Undefined once nobody has to
// check in, or this player already has.
export function checkInDeadline(
  session: Tournament,
  { attendance, checkInBy }: Registration,
) {
  return session.formingFrom !== undefined &&
    session.lifecycle === "upcoming" &&
    session.checkInEnabled &&
    !attendance
    ? checkInBy
    : undefined;
}

// The seat the viewer last lost by not checking in, for the pages they could
// see it vanish from: the line's and the session's. Null once they enter again.
export async function missedSeat(
  ctx: QueryCtx,
  event: Tournament,
  userId: Id<"users">,
) {
  const participant = await participantForUser(ctx, userId);
  if (!participant) return null;
  for (const id of [event._id, event.formingFrom]) {
    const entry =
      id && (await registrationForParticipant(ctx, id, participant._id));
    if (!entry) continue;
    return entry.entryStatus === "cancelled"
      ? (entry.missedCheckIn ?? null)
      : null;
  }
  return null;
}

// More events than anyone plays in at once, or has entered lately.
const MAX_ENTRIES = 50;

// Where a player already has a place in an on-demand event: its line, or a
// session they are still playing in or about to. Dropping or being eliminated
// gives it up at once.
export async function placeInSeries(
  ctx: QueryCtx,
  event: Pick<Tournament, "_id" | "seriesId">,
  participantId: Id<"participants">,
) {
  const entries = await ctx.db
    .query("tournamentRegistrations")
    .withIndex("by_participantId_and_ended_and_statuses_and_start", (q) =>
      q
        .eq("participantId", participantId)
        .eq("tournamentEnded", undefined)
        .eq("entryStatus", "confirmed")
        .eq("participationStatus", "active"),
    )
    .order("desc")
    .take(MAX_ENTRIES);
  for (const entry of entries) {
    if (entry.tournamentId === event._id) continue;
    const other = await ctx.db.get("tournaments", entry.tournamentId);
    if (
      other &&
      other.seriesId === event.seriesId &&
      (other.lifecycle === "upcoming" || other.lifecycle === "in_progress") &&
      other.pendingCleanup === undefined
    )
      return { event: other, entry };
  }
  return null;
}

// A player's entry as the event's own link should show it. A line's link also
// finds the seat it gave them.
export async function currentEntry(
  ctx: QueryCtx,
  event: Tournament,
  userId: Id<"users">,
) {
  const participant = await participantForUser(ctx, userId);
  const entry =
    participant &&
    (await registrationForParticipant(ctx, event._id, participant._id));
  if (
    participant &&
    event.onDemand &&
    (!entry || entry.entryStatus === "cancelled")
  )
    return (
      (await placeInSeries(ctx, event, participant._id)) ?? { event, entry }
    );
  return { event, entry: entry ?? null };
}

// Whether a line already let this player in, so they can rejoin a private one
// without its invite, even after their session is over. Their row left with them
// when they got a seat.
export async function enteredThroughLine(
  ctx: QueryCtx,
  event: Pick<Tournament, "_id" | "onDemand" | "seriesId">,
  userId: Id<"users">,
) {
  const participant = event.onDemand && (await participantForUser(ctx, userId));
  if (!participant) return false;
  const entries = await ctx.db
    .query("tournamentRegistrations")
    .withIndex(
      "by_participantId_and_entryStatus_and_tournamentStartDate",
      (q) =>
        q.eq("participantId", participant._id).eq("entryStatus", "confirmed"),
    )
    .order("desc")
    .take(MAX_ENTRIES);
  for (const entry of entries)
    if (
      entry.tournamentId !== event._id &&
      (await ctx.db.get("tournaments", entry.tournamentId))?.seriesId ===
        event.seriesId
    )
      return true;
  return false;
}

// A session's page stays open to a player whose entry went back to the line, so
// it can tell them why they lost the seat.
export async function hasLineEntry(
  ctx: QueryCtx,
  { onDemand, seriesId }: Pick<Tournament, "onDemand" | "seriesId">,
  userId: Id<"users">,
) {
  const series =
    !onDemand && seriesId && (await ctx.db.get("eventSeries", seriesId));
  return (
    !!series &&
    series.lineId !== undefined &&
    (await registrationForUser(ctx, series.lineId, userId)) !== null
  );
}

// One place at a time in an on-demand event. A series of scheduled sessions has
// no such rule.
export async function requireOnePlace(
  ctx: QueryCtx,
  tournament: Tournament,
  participantId: Id<"participants"> | undefined,
  by: "player" | "staff" = "player",
) {
  if (!participantId || !tournament.seriesId) return;
  const series = await ctx.db.get("eventSeries", tournament.seriesId);
  if (!series?.lineId) return;
  const place = await placeInSeries(ctx, tournament, participantId);
  if (!place) return;
  const { name } = place.event;
  throw userError(
    by === "staff"
      ? `This player already has a place in ${name}. Drop them from it first.`
      : place.event.onDemand
        ? `You're already in line for ${name}.`
        : `You're still in ${name}. You can join again once you drop or are eliminated.`,
  );
}
