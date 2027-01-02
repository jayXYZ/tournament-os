import {
  DEFAULT_CHECK_IN_MINUTES,
  MAX_LINE,
} from "@paper-pairings/shared/event-start";

import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { mayActAlone } from "./access";
import { auditPlayerRef, logAuditEvent } from "./auditLog";
import { userError } from "./errors";
import {
  isOpenLine,
  missCheckIn,
  moveEntry,
  placeInSeries,
} from "./lineEntries";
import { requestSeating } from "./onDemand";
import { recordFact } from "./outbox";
import { publishRefusalFor } from "./organizationReview";
import { swissPhaseByOrder } from "./phases";
import { cancelTournament } from "./progression";
import {
  activeRegistrations,
  registrationForParticipant,
  registrationHasUsableName,
} from "./registrations";
import { conventionEnded, createLineSession } from "./seriesSessions";
import { stripeAccountForOrganization } from "./stripeAccounts";

// The line of an on-demand event (CONTEXT.md "On-demand Event"). Players join
// it, and it seats them strictly in order: first in sessions with an empty seat,
// oldest first, then in a new session once enough are waiting to fill one. A
// seat belongs to its player from then on. Missing check-in is the only way to
// lose it to the next player.
//
// The line is the tournament that has `onDemand`. It never plays. Its sessions
// are ordinary tournaments, tied to it by `formingFrom` until they start.

type Tournament = Doc<"tournaments">;
type Registration = Doc<"tournamentRegistrations">;

// Sessions staff are holding back from starting. Past this many, no more open.
const MAX_FORMING = 50;

// The sessions that have yet to start, oldest first.
export function formingSessions(ctx: QueryCtx, lineId: Id<"tournaments">) {
  return ctx.db
    .query("tournaments")
    .withIndex("by_formingFrom", (q) => q.eq("formingFrom", lineId))
    .take(MAX_FORMING);
}

// Everyone waiting, front first.
export function waitingEntries(ctx: QueryCtx, lineId: Id<"tournaments">) {
  return ctx.db
    .query("tournamentRegistrations")
    .withIndex("by_tournamentId_and_entryStatus_and_confirmedAt", (q) =>
      q.eq("tournamentId", lineId).eq("entryStatus", "confirmed"),
    );
}

// Seats players and starts sessions. It works everything out from the current
// state, so duplicate and late runs are harmless. Each run changes at most one
// session, then asks for another, which keeps a transaction to one session's
// players. Nobody is seated while the organization is suspended, though a line
// past its last start still lets go of everyone waiting.
export async function seatLine(
  ctx: MutationCtx,
  lineId: Id<"tournaments">,
): Promise<void> {
  const line = await ctx.db.get("tournaments", lineId);
  const forming = (await formingSessions(ctx, lineId)).filter(
    (session) =>
      session.lifecycle === "upcoming" && session.pendingCleanup === undefined,
  );
  let allowed = true;
  for (const event of [line, ...forming])
    if (event && !(await mayActAlone(ctx, event))) allowed = false;
  const open = line !== null && isOpenLine(line);
  if (!allowed) {
    if (open && Date.now() > line.onDemand!.closesAt)
      await cancelTournament(ctx, { tournament: line, user: null });
    return;
  }
  let checkingIn = false;
  for (const session of forming) {
    if (await seatingFixed(ctx, session)) continue;
    const seats = await checkSeats(ctx, session);
    if (seats.missed.length) {
      for (const entry of seats.missed) await missCheckIn(ctx, session, entry);
      return await again(ctx, lineId);
    }
    checkingIn ||= seats.awaiting;
    const empty = session.playerCapacity - session.confirmedRegistrationCount;
    if (empty > 0) {
      const next = open ? await nextInLine(ctx, line, empty, session) : [];
      if (!next.length) continue;
      await seat(ctx, line!, session, next);
      return await again(ctx, lineId);
    }
    if (!seats.awaiting)
      await ctx.scheduler.runAfter(0, internal.series.start, {
        tournamentId: session._id,
      });
  }
  if (!open) return;

  const now = Date.now();
  const { opensAt, closesAt } = line.onDemand!;
  if (now < opensAt) return;
  if (now > closesAt) {
    // Anyone still waiting can be needed until the last check-in is over.
    if (!checkingIn)
      await cancelTournament(ctx, { tournament: line, user: null });
    return;
  }
  if (
    line.confirmedRegistrationCount < line.playerCapacity ||
    forming.length >= MAX_FORMING ||
    (forming.length > 0 && !(await keepsRunning(ctx, line))) ||
    (await sessionRefusal(ctx, line)) !== null
  )
    return;
  const next = await nextInLine(ctx, line, line.playerCapacity);
  if (next.length < line.playerCapacity) return;
  await openSession(ctx, line, next);
  await again(ctx, lineId);
}

async function again(ctx: MutationCtx, lineId: Id<"tournaments">) {
  await ctx.scheduler.runAfter(0, internal.series.seat, { lineId });
}

async function keepsRunning(ctx: QueryCtx, { seriesId }: Tournament) {
  return !!(seriesId && (await ctx.db.get("eventSeries", seriesId)))?.repeats;
}

// A seated Player Meeting fixes who is in the session.
async function seatingFixed(ctx: QueryCtx, { _id }: Tournament) {
  const phase = await swissPhaseByOrder(ctx, _id, 1);
  return phase?.playerMeetingStatus !== undefined;
}

// Who has run out of time to check in, and whether anyone still has some. Gives
// a deadline to each player without one: check-in was just turned on, or a
// suspension stopped the clock.
async function checkSeats(ctx: MutationCtx, session: Tournament) {
  const missed: Registration[] = [];
  let awaiting = false;
  if (!session.checkInEnabled) return { missed, awaiting };
  const now = Date.now();
  const starting: Id<"tournamentRegistrations">[] = [];
  for (const entry of await activeRegistrations(ctx, session._id)) {
    if (entry.attendance) continue;
    if (entry.checkInBy !== undefined && entry.checkInBy <= now) {
      missed.push(entry);
      continue;
    }
    awaiting = true;
    if (entry.checkInBy === undefined) starting.push(entry._id);
  }
  if (starting.length) {
    const checkInBy = await startCheckIn(ctx, session, starting);
    for (const id of starting)
      await ctx.db.patch("tournamentRegistrations", id, { checkInBy });
  }
  return { missed, awaiting };
}

// A deadline starting now, with the job that enforces it and the push that tells
// these players. The caller stores it on their entries.
export async function startCheckIn(
  ctx: MutationCtx,
  { _id, formingFrom, checkInMinutes = DEFAULT_CHECK_IN_MINUTES }: Tournament,
  registrationIds: Id<"tournamentRegistrations">[],
) {
  const checkInBy = Date.now() + checkInMinutes * 60_000;
  await ctx.scheduler.runAt(checkInBy, internal.series.seat, {
    lineId: formingFrom!,
  });
  await recordFact(ctx, _id, {
    kind: "check_in_started",
    registrationIds,
    deadline: checkInBy,
  });
  return checkInBy;
}

// The next players who can take a seat now. Anyone passed over keeps their
// place: an entry without a name, or a player a reinstatement or a Rewind put
// back into another session.
async function nextInLine(
  ctx: QueryCtx,
  line: Tournament,
  count: number,
  session?: Tournament,
) {
  const next: Registration[] = [];
  for (const entry of await waitingEntries(ctx, line._id).take(MAX_LINE)) {
    if (next.length === count) break;
    if (
      entry.participationStatus === "active" &&
      registrationHasUsableName(entry) &&
      !(await placeInSeries(ctx, line, entry.participantId)) &&
      // Their last entry there, kept because the line had closed.
      !(
        session &&
        (await registrationForParticipant(
          ctx,
          session._id,
          entry.participantId,
        ))
      )
    )
      next.push(entry);
  }
  return next;
}

async function seat(
  ctx: MutationCtx,
  line: Tournament,
  session: Tournament,
  entries: Registration[],
) {
  const checkInBy = session.checkInEnabled
    ? await startCheckIn(
        ctx,
        session,
        entries.map(({ _id }) => _id),
      )
    : undefined;
  for (const entry of entries) {
    await moveEntry(ctx, entry, session, checkInBy);
    await logAuditEvent(ctx, {
      tournamentId: session._id,
      actorRole: "system",
      event: { type: "player_seated", player: auditPlayerRef(entry) },
    });
  }
  const now = Date.now();
  for (const [event, delta] of [
    [line, -entries.length],
    [session, entries.length],
  ] as const)
    await ctx.db.patch("tournaments", event._id, {
      confirmedRegistrationCount: event.confirmedRegistrationCount + delta,
      updatedAt: now,
    });
}

async function openSession(
  ctx: MutationCtx,
  line: Tournament,
  entries: Registration[],
  organizer?: Doc<"users">,
) {
  const session = await createLineSession(ctx, line, organizer);
  await seat(ctx, line, session, entries);
  await logAuditEvent(ctx, {
    tournamentId: line._id,
    ...(organizer
      ? { actor: organizer, actorRole: "organizer" as const }
      : { actorRole: "system" as const }),
    event: {
      type: "session_created",
      tournamentId: session._id,
      tournamentName: session.name,
      playerCount: entries.length,
    },
  });
  return session._id;
}

// Why the line can't create a session, apart from who is waiting.
async function sessionRefusal(ctx: QueryCtx, line: Tournament) {
  // As when a fee is set: money must have somewhere to go.
  if (
    line.entryFeeCents &&
    !(await stripeAccountForOrganization(ctx, line.organizationId))
      ?.payoutsReady
  )
    return "Connect the organization's Stripe account before creating a session.";
  if (await conventionEnded(ctx, line))
    return "This event's convention is over.";
  // The name can have been rejected since the line was published.
  return await publishRefusalFor(ctx, line);
}

// An organizer creates a session before the line can fill one.
export async function createSessionNow(
  ctx: MutationCtx,
  line: Tournament,
  organizer: Doc<"users">,
) {
  if (!isOpenLine(line)) throw userError("This event has no open line.");
  const now = Date.now();
  if (now < line.onDemand!.opensAt)
    throw userError("Sessions can't be created before the event opens.");
  if (now > line.onDemand!.closesAt)
    throw userError("This event's last start has passed.");
  const forming = await formingSessions(ctx, line._id);
  if (forming.length >= MAX_FORMING)
    throw userError("Start or cancel the sessions already waiting first.");
  const refusal = await sessionRefusal(ctx, line);
  if (refusal !== null) throw userError(refusal);
  const next = await nextInLine(ctx, line, line.playerCapacity);
  if (next.length < 2)
    throw userError("At least two players have to be waiting.");
  const sessionId = await openSession(ctx, line, next, organizer);
  await requestSeating(ctx, line);
  return sessionId;
}

// A suspension stops every check-in clock. Reinstating gives players their full
// time again.
export async function restartCheckIn(ctx: MutationCtx, session: Tournament) {
  if (!session.formingFrom || session.lifecycle !== "upcoming") return;
  for (const entry of await activeRegistrations(ctx, session._id))
    if (entry.checkInBy !== undefined && !entry.attendance)
      await ctx.db.patch("tournamentRegistrations", entry._id, {
        checkInBy: undefined,
      });
  await requestSeating(ctx, session);
}

// How many are waiting, and where this entry is among them.
export async function placeInLine(ctx: QueryCtx, entry: Registration) {
  const ahead = await ctx.db
    .query("tournamentRegistrations")
    .withIndex("by_tournamentId_and_entryStatus_and_confirmedAt", (q) =>
      q
        .eq("tournamentId", entry.tournamentId)
        .eq("entryStatus", "confirmed")
        .lte("confirmedAt", entry.confirmedAt),
    )
    .take(MAX_LINE);
  const index = ahead.findIndex(({ _id }) => _id === entry._id);
  return index === -1 ? null : index + 1;
}
