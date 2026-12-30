import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import type { RegistrationAnswers } from "../registrationValues";
import { currentUserOrNull, getActiveMembership } from "./access";
import { userError } from "./errors";
import { registrationForUser } from "./registrations";

type Tournament = Doc<"tournaments">;
type Registration = Doc<"tournamentRegistrations">;
// Event closure normally removes the data. A weekly check follows changes to
// the scheduled start without rewriting every answer on a reschedule.
// Give a multi-day event a week, and bound repeated postponements to one season.
const day = 86400000;
const week = 7 * day;

function checkRetention(
  ctx: MutationCtx,
  answerId: Id<"registrationAnswers">,
  remaining: number,
) {
  return ctx.scheduler.runAfter(
    Math.min(week, remaining),
    internal.tournaments.registrationFields.expire,
    { answerId },
  );
}
export async function expireAnswers(
  ctx: MutationCtx,
  answerId: Id<"registrationAnswers">,
) {
  const record = await ctx.db.get("registrationAnswers", answerId);
  if (!record) return null;
  const event = await ctx.db.get("tournaments", record.tournamentId);
  const deadline = event
    ? Math.min(
        Math.max(record._creationTime, event.startDate) + week,
        record._creationTime + 365 * day,
      )
    : 0;
  const remaining = Math.ceil(deadline - Date.now());
  if (
    !event ||
    event.pendingCleanup ||
    event.lifecycle === "completed" ||
    event.lifecycle === "cancelled" ||
    remaining <= 0
  )
    await ctx.db.delete("registrationAnswers", answerId);
  else await checkRetention(ctx, answerId, remaining);
  return null;
}

export function validateAnswers(
  tournament: Tournament,
  answers?: RegistrationAnswers,
) {
  const fields = tournament.registrationFields;
  const publisherId = answers?.publisherId?.trim();
  const eligible = answers?.eligible;
  if (
    (publisherId !== undefined && (!fields || fields.publisher === "off")) ||
    (eligible !== undefined && (!fields || fields.eligibility === "off"))
  )
    throw userError("This event does not collect that field.");
  if (fields?.publisher === "required" && !publisherId)
    throw userError("Enter the publisher ID.");
  if (
    publisherId !== undefined &&
    (!/^[a-zA-Z0-9][a-zA-Z0-9-]{2,31}$/.test(publisherId) ||
      /^\d{1,4}-\d{1,2}-\d{1,4}$/.test(publisherId))
  )
    throw userError(
      "Use a publisher ID of 3–32 letters, digits or hyphens, starting with a letter or digit. Do not enter a date.",
    );
  if (eligible === false || (fields?.eligibility === "required" && !eligible))
    throw userError("Confirm eligibility under this event’s published rules.");
  return { publisherId, eligible };
}

// The receipt survives erasure through review and payment. It contains no
// answer, consent or link to the private record. New admissions start over.
export function intakeComplete(tournament: Tournament, entry: Registration) {
  return !tournament.registrationFields || entry.intakeChecked === true;
}

export function requireIntake(tournament: Tournament, entry: Registration) {
  if (!intakeComplete(tournament, entry))
    throw userError(
      "Registration details are missing. Review this entry before admission.",
    );
}

export async function fileAnswers(
  ctx: MutationCtx,
  tournament: Tournament,
  registrationId: Registration["_id"],
  source: "player" | "staff",
  input?: RegistrationAnswers,
) {
  const answers = validateAnswers(tournament, input);
  if (!tournament.registrationFields) return;
  await ctx.db.patch("tournamentRegistrations", registrationId, {
    intakeChecked: true,
    staffFilingToken: source === "staff" ? crypto.randomUUID() : undefined,
  });
  if (!answers.publisherId && !answers.eligible) return;
  const answerId = await ctx.db.insert("registrationAnswers", {
    tournamentId: tournament._id,
    registrationId,
    answers,
    staffFiled: source === "staff",
    revision: 0,
    shared: false,
  });
  // The id is unique to this submission, including when the seat is reused.
  await checkRetention(ctx, answerId, week);
}

function answerFor(ctx: QueryCtx, registrationId: Registration["_id"]) {
  return ctx.db
    .query("registrationAnswers")
    .withIndex("by_registrationId", (q) =>
      q.eq("registrationId", registrationId),
    )
    .unique();
}

export async function eraseAnswers(
  ctx: MutationCtx,
  registrationId: Registration["_id"],
) {
  const record = await answerFor(ctx, registrationId);
  if (record) await ctx.db.delete("registrationAnswers", record._id);
}

async function accessibleEntry(
  ctx: QueryCtx,
  registrationId: Registration["_id"],
  audience: "player" | "owner",
) {
  const user = await currentUserOrNull(ctx);
  const entry = await ctx.db.get("tournamentRegistrations", registrationId);
  if (
    !user ||
    !entry ||
    !entry.intakeChecked ||
    entry.entryStatus === "cancelled" ||
    entry.entryStatus === "rejected"
  )
    return null;
  const event = await ctx.db.get("tournaments", entry.tournamentId);
  if (
    !event?.registrationFields ||
    event.pendingCleanup ||
    (event.lifecycle !== "registration" && event.lifecycle !== "in_progress")
  )
    return null;
  if (audience === "player") {
    if (
      (await registrationForUser(ctx, event._id, user._id))?._id !==
      registrationId
    )
      return null;
  } else {
    const membership = await getActiveMembership(
      ctx,
      event.organizationId,
      user._id,
    );
    if (
      membership?.role !== "owner" ||
      (await ctx.db.get("organizations", event.organizationId))?.status !==
        "active"
    )
      return null;
  }
  return entry;
}

async function access(
  ctx: QueryCtx,
  registrationId: Registration["_id"],
  audience: "player" | "owner",
) {
  const entry = await accessibleEntry(ctx, registrationId, audience);
  if (!entry) return null;
  const record = await answerFor(ctx, registrationId);
  if (!record || record.tournamentId !== entry.tournamentId) return null;
  return record;
}

export async function myAnswers(
  ctx: QueryCtx,
  registrationId: Registration["_id"],
) {
  const record = await access(ctx, registrationId, "player");
  if (!record) return null;
  const { _id: answerId, revision, shared, answers } = record;
  return { answerId, revision, shared, answers };
}

export async function sharedAnswers(
  ctx: QueryCtx,
  registrationId: Registration["_id"],
) {
  const record = await access(ctx, registrationId, "owner");
  return record?.shared ? record.answers : null;
}

export async function decideSharing(
  ctx: MutationCtx,
  args: {
    registrationId: Registration["_id"];
    answerId: Id<"registrationAnswers">;
    revision: number;
    decision: "share" | "withdraw" | "delete";
  },
) {
  const record = await access(ctx, args.registrationId, "player");
  if (
    !record ||
    record._id !== args.answerId ||
    record.revision !== args.revision ||
    (args.decision !== "delete" &&
      record.shared === (args.decision === "share"))
  )
    throw userError(
      "Registration details changed. Refresh before trying again.",
    );
  if (args.decision === "delete")
    await ctx.db.delete("registrationAnswers", record._id);
  else
    await ctx.db.patch("registrationAnswers", record._id, {
      shared: args.decision === "share",
      revision: record.revision + 1,
    });
  return null;
}

// A guest can ask the owner to remove a staff filing without losing their
// seat. Do not reveal values or whether a guest has since claimed the entry.
export async function staffFiling(
  ctx: QueryCtx,
  registrationId: Registration["_id"],
) {
  // Even the presence of a row reveals an optional eligibility answer.
  // Issue the same control for blank, completed and player-erased filings.
  const entry = await accessibleEntry(ctx, registrationId, "owner");
  return entry?.staffFilingToken ?? null;
}

export async function eraseStaffFiling(
  ctx: MutationCtx,
  registrationId: Registration["_id"],
  token: string,
) {
  if ((await staffFiling(ctx, registrationId)) !== token)
    throw userError("These answers are no longer available to remove.");
  await eraseAnswers(ctx, registrationId);
  await ctx.db.patch("tournamentRegistrations", registrationId, {
    staffFilingToken: undefined,
  });
  return null;
}
