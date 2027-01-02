import type { Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { auditPlayerRef, logAuditEvent } from "./auditLog";
import { userError } from "./errors";
import { restartCheckIn, startCheckIn } from "./line";
import { requestSeating } from "./onDemand";
import {
  activeRegistrations,
  registrationForUser,
  requireRegistration,
} from "./registrations";
import type { TournamentAccess } from "./tournaments";
import type { attendanceDecisionValidator } from "../validators";

export function canConfigureCheckIn(tournament: Doc<"tournaments">) {
  return (
    tournament.format !== "registration only" &&
    !tournament.checkInLocked &&
    (tournament.lifecycle === "setup" || tournament.lifecycle === "upcoming")
  );
}

// Callers supply the capacity-bounded, confirmed and active field. Never count
// the meeting snapshot: seats can still change after that sheet was drawn.
export function attendanceTotals(field: Doc<"tournamentRegistrations">[]) {
  let checkedIn = 0;
  let included = 0;
  for (const { attendance } of field) {
    if (attendance?.kind === "checked_in") checkedIn++;
    if (attendance?.kind === "override") included++;
  }
  return { checkedIn, included, awaiting: field.length - checkedIn - included };
}

export function attendanceRefusal(
  tournament: Doc<"tournaments">,
  field: Doc<"tournamentRegistrations">[],
) {
  if (!tournament.checkInEnabled || tournament.lifecycle !== "upcoming")
    return null;
  const { awaiting } = attendanceTotals(field);
  return awaiting
    ? `${awaiting} ${awaiting === 1 ? "player is" : "players are"} awaiting check-in`
    : null;
}

export async function configureCheckIn(
  ctx: MutationCtx,
  { tournament, user }: TournamentAccess,
  enabled: boolean,
  confirmed: boolean,
) {
  if (!canConfigureCheckIn(tournament)) {
    throw userError(
      "Change check-in before the first meeting, draft or pairing.",
    );
  }
  if (!!tournament.checkInEnabled === enabled) return;
  if (!enabled && !confirmed) {
    const field = await activeRegistrations(ctx, tournament._id);
    if (field.some((row) => row.attendance)) {
      throw userError(
        "Attendance has been recorded. Confirm turning off check-in.",
      );
    }
  }
  await ctx.db.patch("tournaments", tournament._id, {
    checkInEnabled: enabled,
    updatedAt: Date.now(),
  });
  await logAuditEvent(ctx, {
    tournamentId: tournament._id,
    actor: user,
    actorRole: "organizer",
    event: { type: "check_in_setting_changed", enabled },
  });
  // Each player in a session from a line now gets a deadline, or needs none. One
  // left from before check-in was turned off may have passed.
  if (enabled) await restartCheckIn(ctx, tournament);
  await requestSeating(ctx, tournament);
}

function requireCheckInOpen(tournament: Doc<"tournaments">) {
  if (tournament.onDemand)
    throw userError("Players check in once they have a seat in a session.");
  if (!tournament.checkInEnabled || tournament.lifecycle !== "upcoming") {
    throw userError("Check-in is closed.");
  }
}

// A player checks themselves in to a session their line seated them in. While
// they still have the seat it counts, even as their time runs out.
export async function checkInSelf(
  ctx: MutationCtx,
  tournament: Doc<"tournaments">,
  user: Doc<"users">,
) {
  requireCheckInOpen(tournament);
  const row = await registrationForUser(ctx, tournament._id, user._id);
  if (!tournament.formingFrom)
    throw userError("The organizer checks players in for this event.");
  if (row?.entryStatus !== "confirmed" || row.participationStatus !== "active")
    throw userError("You no longer have a seat in this session.");
  if (row.attendance) return;
  const decision = { kind: "checked_in" as const };
  await ctx.db.patch("tournamentRegistrations", row._id, {
    attendance: decision,
    attendanceRevision: (row.attendanceRevision ?? 0) + 1,
    updatedAt: Date.now(),
  });
  await logAuditEvent(ctx, {
    tournamentId: tournament._id,
    actor: user,
    actorRole: "player",
    event: {
      type: "attendance_changed",
      player: auditPlayerRef(row),
      previous: null,
      decision,
    },
  });
  await requestSeating(ctx, tournament);
}

export async function recordAttendance(
  ctx: MutationCtx,
  { tournament, user }: TournamentAccess,
  args: {
    registrationId: Id<"tournamentRegistrations">;
    expectedRevision: number;
    decision: Infer<typeof attendanceDecisionValidator> | null;
  },
) {
  requireCheckInOpen(tournament);
  const row = await requireRegistration(ctx, args.registrationId);
  if (
    row.tournamentId !== tournament._id ||
    row.entryStatus !== "confirmed" ||
    row.participationStatus !== "active"
  ) {
    throw userError("Choose an active player in this tournament.");
  }
  const decision =
    args.decision?.kind === "override"
      ? { ...args.decision, reason: args.decision.reason.trim() }
      : args.decision;
  if (decision?.kind === "override") {
    if (!decision.reason || decision.reason.length > 300) {
      throw userError("Enter a reason of 1 to 300 characters.");
    }
  }
  const previous = row.attendance;
  if (
    previous?.kind === decision?.kind &&
    (decision?.kind !== "override" ||
      (previous?.kind === "override" && previous.reason === decision.reason))
  )
    return;
  const revision = row.attendanceRevision ?? 0;
  if (args.expectedRevision !== revision) {
    throw userError("Attendance changed. Review this entry and try again.");
  }
  await ctx.db.patch("tournamentRegistrations", row._id, {
    attendance: decision ?? undefined,
    attendanceRevision: revision + 1,
    // Undoing a check-in gives the player their full time again.
    ...(!decision &&
      tournament.formingFrom && {
        checkInBy: await startCheckIn(ctx, tournament, [row._id]),
      }),
    updatedAt: Date.now(),
  });
  await logAuditEvent(ctx, {
    tournamentId: tournament._id,
    actor: user,
    actorRole: "organizer",
    event: {
      type: "attendance_changed",
      player: auditPlayerRef(row),
      previous: previous ?? null,
      decision,
    },
  });
  if (decision) await requestSeating(ctx, tournament);
}
