import { extendRoundTimer } from "@paper-pairings/shared/timer-utils";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { logAuditEvent } from "./auditLog";
import { requireCompetition, requireOrganizerAccess } from "./tournaments";
import { recordFact } from "./outbox";
import { userError } from "./errors";

export async function setSchedule(
  ctx: MutationCtx,
  tournamentId: Id<"tournaments">,
  minutes: number | null,
) {
  const { tournament, user } = await requireOrganizerAccess(ctx, tournamentId);
  requireCompetition(tournament);
  if (
    tournament.lifecycle === "cancelled" ||
    tournament.lifecycle === "completed"
  )
    throw userError("This tournament has ended.");
  if (
    minutes !== null &&
    (!Number.isSafeInteger(minutes) ||
      minutes < 0 ||
      !Number.isSafeInteger(Date.now() + minutes * 60000))
  )
    throw userError("Enter a nonnegative whole number of minutes.");
  if ((tournament.reminderMinutes ?? null) === minutes) return;
  await ctx.db.patch("tournaments", tournamentId, {
    reminderMinutes: minutes ?? undefined,
    updatedAt: Date.now(),
  });
  await recordFact(ctx, tournamentId, {
    kind: "reminder_schedule_changed",
    minutes,
    roundId: tournament.roundTimer?.roundId,
  });
  await logAuditEvent(ctx, {
    tournamentId,
    actor: user,
    actorRole: "organizer",
    event: { type: "reminder_schedule_changed", minutes },
  });
}

// The clock fact changes even when a restart has identical anchors. Table
// revisions also advance on removal and reopen, without touching other seats.
export function schedule(
  tournament: Doc<"tournaments">,
  match: Doc<"tournamentMatches">,
) {
  const timer = extendRoundTimer(tournament.roundTimer, match.timeExtension);
  if (
    tournament.pendingCleanup ||
    tournament.suspended ||
    tournament.lifecycle !== "in_progress" ||
    match.tableEmpty ||
    match.matchStatus !== "upcoming" ||
    match.currentResultRevisionId ||
    match.tableNumber === undefined ||
    timer?.kind !== "running" ||
    !timer.roundId ||
    timer.roundId !== match.tournamentRoundId
  )
    return null;
  return {
    key: [
      timer.roundId,
      match._id,
      tournament.reminderClock,
      match.timeExtensionRevision ?? 0,
      match.tableStatusRevision ?? 0,
    ].join("/"),
    deadline: timer.endsAt,
    due: timer.endsAt + (tournament.reminderMinutes ?? 0) * 60000,
  };
}

// Whether this seat has been sent a reminder that still holds.
export function reminderIsDue(
  tournament: Doc<"tournaments">,
  match: Doc<"tournamentMatches">,
  registrationId: Id<"tournamentRegistrations">,
) {
  const plan = schedule(tournament, match);
  return (
    !!plan &&
    !!match.inAppReminders?.some(
      (row) =>
        row.registrationId === registrationId && row.schedule === plan.key,
    )
  );
}
