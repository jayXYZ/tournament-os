import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { logAuditEvent, logConventionAuditEvent } from "./auditLog";
import {
  basics,
  copiedPhases,
  policies,
  restorePhaseOverrides,
} from "./cloneTournament";
import {
  leftOnDemandRun,
  onDemandFieldComplete,
  scheduleOnDemandDay,
} from "./onDemand";
import { writePhases } from "./phases";
import { mintUniquePublicCode } from "./publicCodes";
import { canViewTournament, MAX_LISTING_NAME_LENGTH } from "./tournaments";
import { project, storedDoc } from "./views";

// A repeating run of on-demand events (CONTEXT.md "On-demand Event"): when one
// fills or starts, the next opens for registration with the same settings.

type Tournament = Doc<"tournaments">;

const venueFields = storedDoc("tournaments").pick(
  "venueId",
  "venue",
  "cityKey",
);

// Several events of a run can be registering at once: full ones check-in still
// holds, and one a cancellation reopened.
const MAX_REGISTERING = 200;
// Far more drafts than one run has at the tables at once.
const MAX_LIVE = 50;

export function takesPlayers(event: Tournament) {
  return (
    event.lifecycle === "registration" &&
    event.pendingCleanup === undefined &&
    !event.onDemand?.over &&
    event.confirmedRegistrationCount < event.playerCapacity
  );
}

// The run's event a player should join instead of this one: it takes no more,
// or its own day comes after the other's. Null when there is none, or the
// caller may not open it.
export async function onDemandSuccessor(
  ctx: QueryCtx,
  event: Tournament,
  inviteCode: string | undefined,
): Promise<Tournament | null> {
  if (!event.onDemandSeries) return null;
  const registering = await ctx.db
    .query("tournaments")
    .withIndex("by_onDemandSeries_and_lifecycle", (q) =>
      q
        .eq("onDemandSeries", event.onDemandSeries)
        .eq("lifecycle", "registration"),
    )
    .take(MAX_REGISTERING);
  // The earliest day comes first, then the oldest open event fills first.
  const [next] = registering
    .filter((other) => other.onDemand !== undefined && takesPlayers(other))
    .sort((a, b) => (a.onDemand?.opensAt ?? 0) - (b.onDemand?.opensAt ?? 0));
  if (!next?.onDemand) return null;
  const { opensAt, closesAt } = next.onDemand;
  if (
    takesPlayers(event) &&
    (event.onDemand
      ? event.onDemand.opensAt <= opensAt
      : event.startDate <= closesAt)
  )
    return null;
  // One rewound today still leads on. One given another date does not.
  if (
    leftOnDemandRun(event) &&
    (event.startDate < opensAt || event.startDate > closesAt)
  )
    return null;
  return (await canViewTournament(ctx, next, inviteCode)) ? next : null;
}

// The run's events under way or about to be, newest first: where a returning
// player's seat may be.
export async function liveInRun(
  ctx: QueryCtx,
  event: Tournament,
): Promise<Tournament[]> {
  if (!event.onDemandSeries) return [];
  const live = await Promise.all(
    (["registration", "in_progress"] as const).map((lifecycle) =>
      ctx.db
        .query("tournaments")
        .withIndex("by_onDemandSeries_and_lifecycle", (q) =>
          q
            .eq("onDemandSeries", event.onDemandSeries)
            .eq("lifecycle", lifecycle),
        )
        .order("desc")
        .take(MAX_LIVE),
    ),
  );
  return live
    .flat()
    .filter(
      (other) =>
        other._id !== event._id &&
        // Entered now, but played on some other date.
        !(other.lifecycle === "registration" && leftOnDemandRun(other)),
    )
    .sort((a, b) => b._creationTime - a._creationTime);
}

// Opens the event after this one. Requests can repeat, so it opens nothing
// once a later event exists, even a cancelled one: cancelling the open event
// is how an organizer ends a run early.
export async function openNext(
  ctx: MutationCtx,
  tournamentId: Id<"tournaments">,
): Promise<void> {
  const source = await ctx.db.get("tournaments", tournamentId);
  if (
    !source?.onDemandRepeat ||
    !source.onDemand ||
    // The run is for one day. Nothing opens before it or once it is over.
    source.onDemand.opensAt > Date.now() ||
    source.onDemand.closesAt < Date.now() ||
    source.pendingCleanup !== undefined ||
    !(
      onDemandFieldComplete(source) ||
      source.lifecycle === "in_progress" ||
      source.lifecycle === "completed"
    )
  )
    return;
  const organization = await ctx.db.get("organizations", source.organizationId);
  if (organization?.status !== "active") return;
  const convention =
    source.conventionId &&
    (await ctx.db.get("conventions", source.conventionId));
  if (
    convention?.lifecycle === "completed" ||
    convention?.lifecycle === "cancelled"
  )
    return;

  const series = source.onDemandSeries ?? source._id;
  const later = await ctx.db
    .query("tournaments")
    .withIndex("by_onDemandSeries", (q) =>
      q.eq("onDemandSeries", series).gt("_creationTime", source._creationTime),
    )
    .first();
  if (later) return;
  if (!source.onDemandSeries)
    await ctx.db.patch("tournaments", source._id, { onDemandSeries: series });

  const now = Date.now();
  const name = nextName(source.name);
  const nextId = await ctx.db.insert("tournaments", {
    ...project(basics, source),
    ...project(policies, source),
    ...project(venueFields, source),
    name,
    publicCode: await mintUniquePublicCode(ctx, "tournaments"),
    createdBy: source.createdBy,
    conventionId: source.conventionId,
    lifecycle: "registration",
    startDate: source.onDemand.closesAt,
    onDemand: source.onDemand,
    onDemandSeries: series,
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
  if (!source.conventionId) return;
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

// "Friday draft" is followed by "Friday draft #2", then "Friday draft #3".
function nextName(name: string) {
  const match = /^(.*?) #(\d{1,6})$/.exec(name);
  const suffix = ` #${match ? Number(match[2]) + 1 : 2}`;
  const base = match ? match[1] : name;
  return base.slice(0, MAX_LISTING_NAME_LENGTH - suffix.length) + suffix;
}
