import type { Infer } from "convex/values";

import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { logAuditEvent } from "./auditLog";
import { userError } from "./errors";
import { closingPassed } from "./registrations";
import { validStartDate } from "./tournaments";
import { requestPromotion } from "./waitlist";
import type { registrationChoice } from "../validators";

// Whether players can enter a tournament by themselves (ADR 0005). It is stored
// apart from the lifecycle: an upcoming event is open or closed, and every other
// event is closed. Only an organizer's choice or its scheduled time opens it.
// Undoing a start never does. A scheduled closing time does just what closing by
// hand does.

type Tournament = Doc<"tournaments">;
type Fields = Pick<Tournament, "registration" | "registrationOpensAt">;
type Times = Pick<
  Tournament,
  "startDate" | "registrationOpensAt" | "registrationClosesAt"
>;
export type RegistrationChoice = Infer<typeof registrationChoice>;

// Spread into every patch that takes an event out of "upcoming".
export const closedRegistration = {
  registration: "closed",
  registrationOpensAt: undefined,
} satisfies Fields;

// The stored fields for an organizer's choice. A time that has passed opens
// registration now.
export function registrationFieldsFor(
  tournament: Pick<
    Tournament,
    "startDate" | "onDemand" | "registrationClosesAt"
  >,
  choice: RegistrationChoice,
): Fields {
  if (typeof choice === "string")
    return { registration: choice, registrationOpensAt: undefined };
  if (tournament.onDemand)
    throw userError(
      "An on-demand event takes players during its hours. Change those instead.",
    );
  const registrationOpensAt = validStartDate(choice.opensAt);
  requireRegistrationTimes({ ...tournament, registrationOpensAt });
  return registrationOpensAt <= Date.now()
    ? { registration: "open", registrationOpensAt: undefined }
    : { registration: "closed", registrationOpensAt };
}

// Registration opens before it closes, and both happen by the start.
export function requireRegistrationTimes({
  startDate,
  registrationOpensAt: opensAt,
  registrationClosesAt: closesAt,
}: Times) {
  if (opensAt !== undefined && opensAt > startDate)
    throw userError("Registration can't open after the event starts.");
  if (closesAt !== undefined && closesAt > startDate)
    throw userError("Registration can't close after the event starts.");
  if (opensAt !== undefined && closesAt !== undefined && opensAt >= closesAt)
    throw userError("Registration has to open before it closes.");
}

// The closing time an event is given at creation. A draft's can be in the past,
// like its start: publishing is what refuses it.
export function validRegistrationClosing({
  startDate,
  registrationClosesAt: closesAt,
}: Partial<Times>) {
  if (closesAt === undefined) return undefined;
  if (startDate === undefined)
    throw userError(
      "An on-demand event takes players during its hours. Change those instead.",
    );
  requireRegistrationTimes({
    startDate,
    registrationClosesAt: validStartDate(closesAt),
  });
  return closesAt;
}

// The closing time an event has after a settings edit, checked against the start
// that edit leaves it with. null clears it.
export function editedClosing(
  tournament: Tournament,
  { startDate }: Pick<Tournament, "startDate">,
  next: number | null,
) {
  if (next === null) return undefined;
  if (tournament.format === "registration only")
    throw userError(
      "Closing registration completes this event, so it can't be scheduled.",
    );
  const closesAt = validRegistrationClosing({
    startDate: tournament.onDemand ? undefined : startDate,
    registrationClosesAt: next,
  });
  if (
    tournament.lifecycle === "upcoming" &&
    closesAt !== tournament.registrationClosesAt &&
    closingPassed({ registrationClosesAt: closesAt })
  )
    throw userError("Choose a closing time that is still to come.");
  return closesAt;
}

// Each job carries the time it was scheduled for, so changing or clearing the
// time only leaves a job that does nothing.
export async function scheduleOpening(
  ctx: MutationCtx,
  tournamentId: Id<"tournaments">,
  { registrationOpensAt: opensAt }: Fields,
) {
  if (opensAt !== undefined)
    await ctx.scheduler.runAt(
      opensAt,
      internal.tournaments.lifecycle.openScheduledRegistration,
      { tournamentId, opensAt },
    );
}

export async function scheduleClosing(
  ctx: MutationCtx,
  tournamentId: Id<"tournaments">,
  { registrationClosesAt: closesAt }: Pick<Tournament, "registrationClosesAt">,
) {
  if (closesAt !== undefined && closesAt > Date.now())
    await ctx.scheduler.runAt(
      closesAt,
      internal.tournaments.lifecycle.closeScheduledRegistration,
      { tournamentId, closesAt },
    );
}

export async function setRegistration(
  ctx: MutationCtx,
  { tournament, user }: { tournament: Tournament; user: Doc<"users"> },
  choice: RegistrationChoice,
) {
  if (tournament.lifecycle !== "upcoming")
    throw userError(
      "Registration can only open or close while the event is upcoming.",
    );
  // Its players come from a line, which holds their cards. Anyone joining here
  // would be charged at once, and could still lose the seat by not checking in.
  if (choice !== "closed" && tournament.formingFrom)
    throw userError(
      "This session's players come from the line, so its registration stays closed.",
    );
  // Opening again after the closing time sets that time aside.
  const reopens = choice !== "closed" && closingPassed(tournament);
  const fields = registrationFieldsFor(
    reopens ? { ...tournament, registrationClosesAt: undefined } : tournament,
    choice,
  );
  if (
    !reopens &&
    fields.registration === tournament.registration &&
    fields.registrationOpensAt === tournament.registrationOpensAt
  )
    return;
  // Closing one of these ends it for good, with its own review
  // (closeRegistration in model/progression.ts).
  if (
    tournament.format === "registration only" &&
    tournament.registration === "open"
  )
    throw userError(
      "Closing registration completes this event. Use Close registration in Registrations.",
    );
  if (reopens)
    await ctx.db.patch("tournaments", tournament._id, {
      registrationClosesAt: undefined,
    });
  await writeRegistration(ctx, tournament, fields, user);
}

// The scheduled jobs. A suspension doesn't stop it: `suspended` blocks entry by
// itself, so the event is open once the organization is reinstated.
export async function openScheduledRegistration(
  ctx: MutationCtx,
  tournamentId: Id<"tournaments">,
  opensAt: number,
) {
  const tournament = await ctx.db.get("tournaments", tournamentId);
  if (
    tournament?.lifecycle !== "upcoming" ||
    tournament.registrationOpensAt !== opensAt
  )
    return;
  await writeRegistration(
    ctx,
    tournament,
    // Both jobs can run late, in either order.
    closingPassed(tournament)
      ? closedRegistration
      : { registration: "open", registrationOpensAt: undefined },
    null,
  );
}

export async function closeScheduledRegistration(
  ctx: MutationCtx,
  tournamentId: Id<"tournaments">,
  closesAt: number,
) {
  const tournament = await ctx.db.get("tournaments", tournamentId);
  if (
    tournament?.lifecycle !== "upcoming" ||
    tournament.registrationClosesAt !== closesAt ||
    // Already closed. One still waiting on a late opening job is not: clearing
    // its opening time stops that job.
    (tournament.registration === "closed" &&
      tournament.registrationOpensAt === undefined)
  )
    return;
  await writeRegistration(ctx, tournament, closedRegistration, null);
}

// Closes registration now if its time has passed and the job is late. An edit or
// a copy made before that job runs must start from a closed event.
export async function settleClosing(
  ctx: MutationCtx,
  tournament: Tournament,
): Promise<Tournament> {
  if (!closingPassed(tournament)) return tournament;
  await closeScheduledRegistration(
    ctx,
    tournament._id,
    tournament.registrationClosesAt!,
  );
  return (await ctx.db.get("tournaments", tournament._id))!;
}

async function writeRegistration(
  ctx: MutationCtx,
  tournament: Tournament,
  fields: Fields,
  user: Doc<"users"> | null,
) {
  await ctx.db.patch("tournaments", tournament._id, {
    ...fields,
    updatedAt: Date.now(),
  });
  await logRegistration(ctx, tournament._id, fields, user);
  await scheduleOpening(ctx, tournament._id, fields);
  // The waitlist paused while registration was closed.
  if (fields.registration === "open") await requestPromotion(ctx, tournament);
}

// `user` is null when a scheduled time opened or closed registration.
export async function logRegistration(
  ctx: MutationCtx,
  tournamentId: Id<"tournaments">,
  { registration, registrationOpensAt }: Fields,
  user: Doc<"users"> | null,
) {
  await logAuditEvent(ctx, {
    tournamentId,
    ...(user
      ? { actor: user, actorRole: "organizer" as const }
      : { actorRole: "system" as const }),
    event: {
      type: "registration_changed",
      registration,
      opensAt: registrationOpensAt,
    },
  });
}
