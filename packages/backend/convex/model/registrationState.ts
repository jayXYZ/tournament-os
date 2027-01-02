import type { Infer } from "convex/values";

import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { logAuditEvent } from "./auditLog";
import { userError } from "./errors";
import { requireOwnEntries } from "./lineEntries";
import { validStartDate } from "./tournaments";
import { requestPromotion } from "./waitlist";
import type { registrationChoice } from "../validators";

// Whether players can enter a tournament by themselves (ADR 0005). It is stored
// apart from the lifecycle: an upcoming event is open or closed, and every other
// event is closed. Only an organizer's choice or its scheduled time opens it.
// Undoing a start never does.

type Tournament = Doc<"tournaments">;
type Fields = Pick<Tournament, "registration" | "registrationOpensAt">;
export type RegistrationChoice = Infer<typeof registrationChoice>;

// Spread into every patch that takes an event out of "upcoming".
export const closedRegistration = {
  registration: "closed",
  registrationOpensAt: undefined,
} satisfies Fields;

// The stored fields for an organizer's choice. A time that has passed opens
// registration now.
export function registrationFieldsFor(
  tournament: Pick<Tournament, "startDate" | "onDemand">,
  choice: RegistrationChoice,
): Fields {
  if (typeof choice === "string")
    return { registration: choice, registrationOpensAt: undefined };
  if (tournament.onDemand)
    throw userError(
      "An on-demand event takes players during its hours. Change those instead.",
    );
  const registrationOpensAt = validStartDate(choice.opensAt);
  requireOpensBeforeStart({ ...tournament, registrationOpensAt });
  return registrationOpensAt <= Date.now()
    ? { registration: "open", registrationOpensAt: undefined }
    : { registration: "closed", registrationOpensAt };
}

export function requireOpensBeforeStart({
  startDate,
  registrationOpensAt,
}: Pick<Tournament, "startDate" | "registrationOpensAt">) {
  if (registrationOpensAt !== undefined && registrationOpensAt > startDate)
    throw userError("Registration can't open after the event starts.");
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

export async function setRegistration(
  ctx: MutationCtx,
  { tournament, user }: { tournament: Tournament; user: Doc<"users"> },
  choice: RegistrationChoice,
) {
  if (tournament.lifecycle !== "upcoming")
    throw userError(
      "Registration can only open or close while the event is upcoming.",
    );
  if (choice !== "closed") await requireOwnEntries(ctx, tournament);
  const fields = registrationFieldsFor(tournament, choice);
  if (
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
  await writeRegistration(ctx, tournament, fields, user);
}

// The scheduled job. A suspension doesn't stop it: `suspended` blocks entry by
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
    { registration: "open", registrationOpensAt: undefined },
    null,
  );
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

// `user` is null when a scheduled time opened registration.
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
