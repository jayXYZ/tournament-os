import { v } from "convex/values";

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
import { writePhases } from "./phases";
import { mintUniquePublicCode } from "./publicCodes";
import { registrationForUser } from "./registrations";
import { guestJoinAccess } from "./roster";
import { openSession, seriesSessions, splitSessionName } from "./series";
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
  const source = await sessionToday(ctx, seriesId);
  if (!source || (await openSession(ctx, seriesId))) return;
  const convention =
    source.conventionId &&
    (await ctx.db.get("conventions", source.conventionId));
  if (
    convention?.lifecycle === "completed" ||
    convention?.lifecycle === "cancelled"
  )
    return;

  const now = Date.now();
  const { base, number } = splitSessionName(source.name);
  const suffix = ` #${number + 1}`;
  const name = base.slice(0, MAX_LISTING_NAME_LENGTH - suffix.length) + suffix;
  const nextId = await ctx.db.insert("tournaments", {
    ...project(basics, source),
    ...project(policies, source),
    // Turned on while the series wasn't repeating. Latecomers go to the next
    // session instead.
    inviteOnly: undefined,
    automaticWaitlist: undefined,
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

// The newest published session whose day is today, which the next one copies.
async function sessionToday(ctx: QueryCtx, seriesId: Id<"eventSeries">) {
  const now = Date.now();
  for await (const event of seriesSessions(ctx, seriesId)) {
    const { onDemand } = event;
    if (
      onDemand &&
      event.lifecycle !== "setup" &&
      event.pendingCleanup === undefined &&
      onDemand.opensAt <= now &&
      now <= onDemand.closesAt
    )
      return { ...event, onDemand };
  }
  return null;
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
  )
  .extend({
    registeredCount: v.number(),
    // The viewer's own entry, including a seat they have yet to claim.
    entryStatus: v.optional(tournamentEntryStatusValidator),
    canClaim: v.boolean(),
  });

export const seriesPage = v.object({
  name: v.string(),
  publicCode: v.string(),
  organizationName: v.union(v.string(), v.null()),
  sessions: v.array(session),
});

// Far more than one series has registering or at the tables at once.
const MAX_LIVE = 50;
const MAX_FINISHED = 10;

// The sessions a viewer may open, newest first: every live one and the last
// few to finish. The series' invite opens them all.
async function visibleSessions(
  ctx: QueryCtx,
  series: Doc<"eventSeries">,
  rawInvite: string | undefined,
) {
  const sessions = (
    await Promise.all(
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
    )
  )
    .flat()
    .filter((event) => event.pendingCleanup !== "delete")
    .sort((a, b) => b._creationTime - a._creationTime);
  const code = rawInvite === undefined ? null : normalizeInviteCode(rawInvite);
  if (code && (await inviteForSeries(ctx, series._id))?.code === code)
    return sessions;
  const visible = await Promise.all(
    sessions.map((event) => canViewTournament(ctx, event, rawInvite)),
  );
  return sessions.filter((_, index) => visible[index]);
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
            session.omit("registeredCount", "entryStatus", "canClaim"),
            event,
          ),
          registeredCount: event.confirmedRegistrationCount,
          entryStatus: entry?.entryStatus,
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
