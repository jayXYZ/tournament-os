import { v, type Infer } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { currentUserOrNull } from "./access";
import { logAuditEvent, logConventionAuditEvent } from "./auditLog";
import {
  basics,
  copiedPhases,
  policies,
  restorePhaseOverrides,
} from "./cloneTournament";
import { normalizeInviteCode, inviteForSeries } from "./invites";
import { scheduleOnDemandDay } from "./onDemand";
import { participantForUser } from "./participants";
import { writePhases } from "./phases";
import { mintUniquePublicCode } from "./publicCodes";
import { registrationForUser } from "./registrations";
import { guestJoinAccess } from "./roster";
import {
  limitsAdmission,
  newestSession,
  openSession,
  seriesSessions,
  splitSessionName,
} from "./series";
import { stripeAccountForOrganization } from "./stripeAccounts";
import { canViewTournament, MAX_LISTING_NAME_LENGTH } from "./tournaments";
import { project, storedDoc } from "./views";
import { tournamentEntryStatusValidator } from "../validators";

const venueFields = storedDoc("tournaments").pick(
  "venueId",
  "venue",
  "cityKey",
);

// Opens the next session of a repeating series when none is taking players.
// Requests can repeat and arrive late, so everything is checked again here.
export async function openNextSession(
  ctx: MutationCtx,
  seriesId: Id<"eventSeries">,
): Promise<void> {
  const series = await ctx.db.get("eventSeries", seriesId);
  if (!series?.repeats) return;
  const organization = await ctx.db.get("organizations", series.organizationId);
  if (organization?.status !== "active") return;
  const source = await newestSession(ctx, seriesId);
  const now = Date.now();
  if (
    !source?.onDemand ||
    source.lifecycle === "setup" ||
    now < source.onDemand.opensAt ||
    now > source.onDemand.closesAt ||
    limitsAdmission(source) ||
    (await openSession(ctx, seriesId))
  )
    return;
  // As when a fee is set: money must have somewhere to go.
  if (
    source.entryFeeCents &&
    !(await stripeAccountForOrganization(ctx, series.organizationId))
      ?.payoutsReady
  )
    return;
  const convention =
    source.conventionId &&
    (await ctx.db.get("conventions", source.conventionId));
  if (
    convention?.lifecycle === "completed" ||
    convention?.lifecycle === "cancelled"
  )
    return;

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
  )
  .extend({
    registeredCount: v.number(),
    // The viewer's own entry, including a seat they have yet to claim.
    entryStatus: v.optional(tournamentEntryStatusValidator),
    // Their application is with the organizer. Otherwise a pending entry waits
    // on a payment.
    awaitingReview: v.boolean(),
    canClaim: v.boolean(),
  });

export const seriesPage = v.object({
  name: v.string(),
  publicCode: v.string(),
  organizationName: v.union(v.string(), v.null()),
  sessions: v.array(session),
});

const MAX_LIVE = 50;
const MAX_FINISHED = 10;
const MAX_OWN = 20;

async function openedByInvite(
  ctx: QueryCtx,
  seriesId: Id<"eventSeries">,
  rawInvite: string | undefined,
) {
  const code = rawInvite === undefined ? null : normalizeInviteCode(rawInvite);
  return code !== null && (await inviteForSeries(ctx, seriesId))?.code === code;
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
        ["registration", MAX_LIVE],
        ["in_progress", MAX_LIVE],
        ["completed", MAX_FINISHED],
        ["cancelled", MAX_FINISHED],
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
  const sessions = [
    ...new Map(
      [...listed.flat(), ...(await ownSessions(ctx, series._id))].map(
        (event) => [event._id, event],
      ),
    ).values(),
  ]
    .filter((event) => event.pendingCleanup !== "delete")
    .sort((a, b) => b._creationTime - a._creationTime);
  if (await openedByInvite(ctx, series._id, rawInvite)) return sessions;
  const visible = await Promise.all(
    sessions.map((event) => canViewTournament(ctx, event, rawInvite)),
  );
  return sessions.filter((_, index) => visible[index]);
}

// A long day can leave more sessions under way than the page lists. The ones
// the viewer is in are never among those left out.
async function ownSessions(ctx: QueryCtx, seriesId: Id<"eventSeries">) {
  const viewer = await currentUserOrNull(ctx);
  const participant = viewer && (await participantForUser(ctx, viewer._id));
  const newest = participant && (await newestSession(ctx, seriesId));
  if (!newest) return [];
  const latest = newest.onDemand?.closesAt ?? newest.startDate;
  const entries = await Promise.all(
    (["confirmed", "pending", "waitlisted"] as const).map((entryStatus) =>
      ctx.db
        .query("tournamentRegistrations")
        .withIndex(
          "by_participantId_and_entryStatus_and_tournamentStartDate",
          (q) =>
            q
              .eq("participantId", participant._id)
              .eq("entryStatus", entryStatus)
              .lte("tournamentStartDate", latest),
        )
        .order("desc")
        .take(MAX_OWN),
    ),
  );
  const events = await Promise.all(
    entries
      .flat()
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
  const others = (await seriesSessions(ctx, series._id).take(3)).filter(
    (event) =>
      event._id !== tournament._id &&
      event.lifecycle !== "setup" &&
      event.pendingCleanup !== "delete",
  );
  if (!others.length) return null;
  if (await openedByInvite(ctx, series._id, rawInvite))
    return { publicCode: series.publicCode, inviteCode: rawInvite };
  for (const event of others)
    if (await canViewTournament(ctx, event, undefined))
      return { publicCode: series.publicCode };
  return null;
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
    organizationName: organization?.name ?? null,
    sessions: await Promise.all(
      sessions.map(async (event) => {
        const entry =
          viewer && (await registrationForUser(ctx, event._id, viewer._id));
        return {
          ...project(
            session.omit(
              "registeredCount",
              "entryStatus",
              "awaitingReview",
              "canClaim",
            ),
            event,
          ),
          registeredCount: event.confirmedRegistrationCount,
          entryStatus: entry?.entryStatus,
          awaitingReview: !!entry?.awaitingReview,
          canClaim:
            !entry &&
            (event.lifecycle === "in_progress" ||
              event.lifecycle === "registration") &&
            (await guestJoinAccess(ctx, event, viewer)).canClaim,
        };
      }),
    ),
  };
}
