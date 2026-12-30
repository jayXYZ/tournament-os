import { v, type Infer } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import { currentUserOrNull, mayActAlone } from "./access";
import { logAuditEvent, logConventionAuditEvent } from "./auditLog";
import {
  basics,
  copiedPhases,
  policies,
  restorePhaseOverrides,
} from "./cloneTournament";
import { normalizeInviteCode, inviteForSeries } from "./invites";
import { scheduleOnDemandDay } from "./onDemand";
import { playerFacingOrganizer, publishRefusalFor } from "./organizationReview";
import { participantForUser } from "./participants";
import { writePhases } from "./phases";
import { mintUniquePublicCode } from "./publicCodes";
import { registrationForUser } from "./registrations";
import { guestJoinAccess } from "./roster";
import {
  limitsAdmission,
  MAX_REGISTERING,
  newestSession,
  openSession,
  seriesSessions,
  splitSessionName,
} from "./series";
import { stripeAccountForOrganization } from "./stripeAccounts";
import { canViewTournament, MAX_LISTING_NAME_LENGTH } from "./tournaments";
import { eventSummaryFields, project, storedDoc } from "./views";
import { queueBusy } from "./waitlist";
import {
  tournamentEntryStatusValidator,
  tournamentParticipationStatusValidator,
} from "../validators";

const venueFields = storedDoc("tournaments").pick(
  "venueId",
  "venue",
  "cityKey",
);

export async function conventionEnded(
  ctx: QueryCtx,
  { conventionId }: Doc<"tournaments">,
) {
  const convention =
    conventionId && (await ctx.db.get("conventions", conventionId));
  return (
    convention?.lifecycle === "completed" ||
    convention?.lifecycle === "cancelled"
  );
}

// Opens the next session of a repeating series when none is taking players.
// Requests can repeat and arrive late, so everything is checked again here.
export async function openNextSession(
  ctx: MutationCtx,
  seriesId: Id<"eventSeries">,
): Promise<void> {
  const series = await ctx.db.get("eventSeries", seriesId);
  if (!series?.repeats) return;
  const source = await newestSession(ctx, seriesId);
  const now = Date.now();
  if (!source?.onDemand || source.lifecycle === "setup") return;
  if (!(await mayActAlone(ctx, source))) return;
  // Asked for ahead of its day, so look again when it begins.
  if (now < source.onDemand.opensAt) {
    await ctx.scheduler.runAt(
      source.onDemand.opensAt,
      internal.series.openNext,
      { seriesId },
    );
    return;
  }
  if (
    now > source.onDemand.closesAt ||
    limitsAdmission(source) ||
    (await openSession(ctx, seriesId, source.onDemand.opensAt))
  )
    return;
  // As when a fee is set: money must have somewhere to go.
  if (
    source.entryFeeCents &&
    !(await stripeAccountForOrganization(ctx, series.organizationId))
      ?.payoutsReady
  )
    return;
  if (await conventionEnded(ctx, source)) return;
  // The name can have been rejected since the last session was published.
  if ((await publishRefusalFor(ctx, source)) !== null) return;

  const { base, number } = splitSessionName(source.name);
  const suffix = ` #${number + 1}`;
  const name = base.slice(0, MAX_LISTING_NAME_LENGTH - suffix.length) + suffix;
  const nextId = await ctx.db.insert("tournaments", {
    ...project(basics, source),
    ...project(policies, source),
    ...project(venueFields, source),
    name,
    publicCode: await mintUniquePublicCode(ctx, "tournaments"),
    createdBy: source.createdBy,
    conventionId: source.conventionId,
    seriesId,
    lifecycle: "registration",
    startDate: source.onDemand.closesAt,
    onDemand: source.onDemand,
    confirmedRegistrationCount: 0,
    seed: Math.floor(Math.random() * 0x7fffffff),
    updatedAt: now,
  });
  await scheduleOnDemandDay(ctx, nextId, source.onDemand);
  const phases = await copiedPhases(ctx, source._id);
  await restorePhaseOverrides(
    ctx,
    phases,
    await writePhases(ctx, nextId, phases, now),
  );

  const system = { tournamentId: nextId, actorRole: "system" as const };
  if (!source.enforceDecklistLegality)
    await logAuditEvent(ctx, {
      ...system,
      event: {
        type: "decklist_policy_changed",
        enforced: false,
        format: source.format,
      },
    });
  await logAuditEvent(ctx, {
    ...system,
    event: { type: "tournament_published" },
  });
  if (source.conventionId)
    await logConventionAuditEvent(ctx, {
      conventionId: source.conventionId,
      actorRole: "system",
      event: {
        type: "tournament_attached",
        tournamentId: nextId,
        tournamentName: name,
      },
    });
}

const session = storedDoc("tournaments")
  .pick(
    "_id",
    "name",
    "publicCode",
    "format",
    "lifecycle",
    "draftStarted",
    "startDate",
    "onDemand",
    "timeZone",
    "playerCapacity",
    "entryFeeCents",
    "inviteOnly",
    "automaticWaitlist",
    "registrationRequiresApproval",
  )
  .extend({
    registeredCount: v.number(),
    // The viewer's own entry, including a seat they have yet to claim.
    entryStatus: v.optional(tournamentEntryStatusValidator),
    participationStatus: v.optional(tournamentParticipationStatusValidator),
    // Their application is with the organizer. Otherwise a pending entry waits
    // on a payment.
    awaitingReview: v.boolean(),
    canClaim: v.boolean(),
    // A free seat already belongs to the queue.
    queueBusy: v.boolean(),
  });

export const seriesPage = v.object({
  name: v.string(),
  publicCode: v.string(),
  organizationName: eventSummaryFields.organizationName,
  organizerReviewed: eventSummaryFields.organizerReviewed,
  suspended: eventSummaryFields.suspended,
  sessions: v.array(session),
});

const MAX_LIVE = 50;
const MAX_FINISHED = 10;
// Read before the ones the viewer can't open are left out.
const MAX_FINISHED_READ = 50;
const MAX_OWN = 50;
const MAX_LINKED = 10;

async function openedByInvite(
  ctx: QueryCtx,
  series: Doc<"eventSeries">,
  rawInvite: string | undefined,
) {
  const code = rawInvite === undefined ? null : normalizeInviteCode(rawInvite);
  if (code === null || (await inviteForSeries(ctx, series._id))?.code !== code)
    return null;
  // As for a single event, the link stops working during a suspension.
  const organization = await ctx.db.get("organizations", series.organizationId);
  return organization?.suspensionReason === undefined ? code : null;
}

// The sessions a viewer may open, newest first: the live ones, the last few to
// finish and any the viewer is in. The series' invite opens them all.
async function visibleSessions(
  ctx: QueryCtx,
  series: Doc<"eventSeries">,
  rawInvite: string | undefined,
) {
  const listed = await Promise.all(
    (
      [
        ["registration", MAX_REGISTERING],
        ["in_progress", MAX_LIVE],
        ["completed", MAX_FINISHED_READ],
        ["cancelled", MAX_FINISHED_READ],
      ] as const
    ).map(([lifecycle, limit]) =>
      ctx.db
        .query("tournaments")
        .withIndex("by_seriesId_and_lifecycle", (q) =>
          q.eq("seriesId", series._id).eq("lifecycle", lifecycle),
        )
        .order("desc")
        .take(limit),
    ),
  );
  // Check-in can hold more full sessions than the page has room for. One with
  // a free seat is never among those left out.
  listed[0] = listed[0].filter(
    (event, index) =>
      index < MAX_LIVE ||
      event.confirmedRegistrationCount < event.playerCapacity,
  );
  const sessions = [
    ...new Map(
      [...listed.flat(), ...(await ownSessions(ctx, series._id))].map(
        (event) => [event._id, event],
      ),
    ).values(),
  ]
    .filter((event) => event.pendingCleanup !== "delete")
    .sort((a, b) => b._creationTime - a._creationTime);
  const invited = await openedByInvite(ctx, series, rawInvite);
  const visible = await Promise.all(
    sessions.map(
      (event) => invited || canViewTournament(ctx, event, rawInvite),
    ),
  );
  const finished = { completed: 0, cancelled: 0 };
  return sessions.filter(
    ({ lifecycle }, index) =>
      visible[index] &&
      ((lifecycle !== "completed" && lifecycle !== "cancelled") ||
        ++finished[lifecycle] <= MAX_FINISHED),
  );
}

// A long day can leave more sessions under way than the page lists. The ones
// the viewer is in are never among those left out.
async function ownSessions(ctx: QueryCtx, seriesId: Id<"eventSeries">) {
  const viewer = await currentUserOrNull(ctx);
  const participant = viewer && (await participantForUser(ctx, viewer._id));
  if (!participant) return [];
  // Events that haven't ended, as on the player's own list.
  const entries = await ctx.db
    .query("tournamentRegistrations")
    .withIndex(
      "by_participantId_and_tournamentEnded_and_tournamentStartDate",
      (q) =>
        q.eq("participantId", participant._id).eq("tournamentEnded", undefined),
    )
    .take(MAX_OWN);
  const events = await Promise.all(
    entries
      .filter(
        ({ entryStatus }) =>
          entryStatus !== "cancelled" && entryStatus !== "rejected",
      )
      .map((entry) => ctx.db.get("tournaments", entry.tournamentId)),
  );
  return events.filter(
    (event) =>
      event?.seriesId === seriesId &&
      (event.lifecycle === "registration" || event.lifecycle === "in_progress"),
  ) as Doc<"tournaments">[];
}

export const seriesLink = v.union(
  v.null(),
  v.object({ publicCode: v.string(), inviteCode: v.optional(v.string()) }),
);

// From a session's own page to its series, once the viewer could open another
// session there. The invite goes along only while it still works.
export async function linkToSeries(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
  rawInvite: string | undefined,
): Promise<Infer<typeof seriesLink>> {
  const { seriesId } = tournament;
  const series = seriesId && (await ctx.db.get("eventSeries", seriesId));
  if (!series) return null;
  const { publicCode } = series;
  const isAnother = (event: Doc<"tournaments">) =>
    event._id !== tournament._id &&
    event.lifecycle !== "setup" &&
    event.pendingCleanup !== "delete";
  const others = (
    await seriesSessions(ctx, series._id).take(MAX_LINKED)
  ).filter(isAnother);
  if (!others.length) return null;
  const inviteCode = await openedByInvite(ctx, series, rawInvite);
  if (inviteCode) return { publicCode, inviteCode };
  for (const event of others)
    if (await canViewTournament(ctx, event, undefined)) return { publicCode };
  return (await ownSessions(ctx, series._id)).some(isAnother)
    ? { publicCode }
    : null;
}

// Whether a series' code opens anything for the caller, so /join never says
// that a hidden series exists.
export async function canViewSeries(
  ctx: QueryCtx,
  series: Doc<"eventSeries">,
  inviteCode: string | undefined,
) {
  return (await visibleSessions(ctx, series, inviteCode)).length > 0;
}

export async function viewSeries(
  ctx: QueryCtx,
  series: Doc<"eventSeries">,
  inviteCode: string | undefined,
) {
  const sessions = await visibleSessions(ctx, series, inviteCode);
  if (!sessions.length) return null;
  const viewer = await currentUserOrNull(ctx);
  const organization = await ctx.db.get("organizations", series.organizationId);
  return {
    name: splitSessionName(sessions[0].name).base,
    publicCode: series.publicCode,
    ...playerFacingOrganizer(organization),
    sessions: await Promise.all(
      sessions.map(async (event) => {
        const entry =
          viewer && (await registrationForUser(ctx, event._id, viewer._id));
        return {
          ...project(
            session.omit(
              "registeredCount",
              "entryStatus",
              "participationStatus",
              "awaitingReview",
              "canClaim",
              "queueBusy",
            ),
            event,
          ),
          registeredCount: event.confirmedRegistrationCount,
          entryStatus: entry?.entryStatus,
          participationStatus: entry?.participationStatus,
          awaitingReview: !!entry?.awaitingReview,
          canClaim:
            !entry &&
            (event.lifecycle === "in_progress" ||
              event.lifecycle === "registration") &&
            (await guestJoinAccess(ctx, event, viewer)).canClaim,
          queueBusy:
            event.lifecycle === "registration" && (await queueBusy(ctx, event)),
        };
      }),
    ),
  };
}
