import { v, type Infer } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import { enforceRateLimit } from "../rateLimits";
import { currentUserOrNull, mayActAlone } from "./access";
import { logAuditEvent, logConventionAuditEvent } from "./auditLog";
import {
  basics,
  copiedPhases,
  policies,
  restorePhaseOverrides,
} from "./cloneTournament";
import { userError } from "./errors";
import { detailsMarkdown, setDetailsMarkdown } from "./eventDetails";
import {
  inviteForSeries,
  moveInviteToSeries,
  normalizeInviteCode,
} from "./invites";
import { requireAllowedName } from "./nameChecks";
import { scheduleOnDemandHours } from "./onDemand";
import {
  playerFacingOrganizer,
  publishRefusalFor,
  requirePublishable,
} from "./organizationReview";
import { participantForUser } from "./participants";
import { requireTournamentFee } from "./payments";
import { writePhases } from "./phases";
import { mintUniquePublicCode } from "./publicCodes";
import { registrationForUser } from "./registrations";
import {
  logRegistration,
  requireRegistrationTimes,
  scheduleClosing,
  scheduleOpening,
  settleClosing,
} from "./registrationState";
import { guestJoinAccess } from "./roster";
import { hasSeats, seatsTaken } from "./seats";
import {
  createSeries,
  isOver,
  limitsAdmission,
  MAX_REGISTERING,
  newestOf,
  repeatSource,
  openSession,
  seriesSessions,
  splitSessionName,
  upcomingSessions,
  waitsToStart,
} from "./series";
import { stripeAccountForOrganization } from "./stripeAccounts";
import {
  canViewTournament,
  MAX_LISTING_NAME_LENGTH,
  requireCompetition,
  validStartDate,
} from "./tournaments";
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
  const source = await repeatSource(ctx, seriesId);
  const now = Date.now();
  if (!source?.onDemand || source.lifecycle === "setup") return;
  if (!(await mayActAlone(ctx, source))) return;
  // Asked for before it opens, so look again then.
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
    (await openSession(ctx, seriesId, source.onDemand))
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

  const number = (await lastNumber(ctx, seriesId, [source])) + 1;
  await copySession(ctx, source, number, {
    seriesId,
    lifecycle: "upcoming",
    registration: "open",
    startDate: source.onDemand.closesAt,
    onDemand: source.onDemand,
  });
}

// The highest number among these sessions and the last one added, over or not.
async function lastNumber(
  ctx: QueryCtx,
  seriesId: Id<"eventSeries">,
  sessions: Doc<"tournaments">[],
) {
  const last = await seriesSessions(ctx, seriesId).first();
  return Math.max(
    ...[...sessions, ...(last ? [last] : [])].map(
      (event) => splitSessionName(event.name).number,
    ),
  );
}

// Adds a session with the source's settings and none of its play. A session
// the organizer adds is logged as theirs, one a series opens as the system's.
async function copySession(
  ctx: MutationCtx,
  source: Doc<"tournaments">,
  number: number,
  run: Pick<
    Doc<"tournaments">,
    | "seriesId"
    | "startDate"
    | "onDemand"
    | "decklistDeadline"
    | "refundDeadline"
    | "registration"
    | "registrationOpensAt"
    | "registrationClosesAt"
  > & { lifecycle: "setup" | "upcoming" },
  organizer?: Doc<"users">,
) {
  const now = Date.now();
  const suffix = ` #${number}`;
  const name =
    splitSessionName(source.name).base.slice(
      0,
      MAX_LISTING_NAME_LENGTH - suffix.length,
    ) + suffix;
  // Shortening a long name can leave a word the source's name didn't have.
  requireAllowedName(name, "Tournament name");
  const tournamentId = await ctx.db.insert("tournaments", {
    ...project(basics, source),
    ...project(policies, source),
    ...project(venueFields, source),
    ...run,
    name,
    publicCode: await mintUniquePublicCode(ctx, "tournaments"),
    createdBy: organizer?._id ?? source.createdBy,
    conventionId: source.conventionId,
    seed: Math.floor(Math.random() * 0x7fffffff),
    updatedAt: now,
  });
  await setDetailsMarkdown(
    ctx,
    tournamentId,
    await detailsMarkdown(ctx, source._id),
  );
  if (run.onDemand)
    await scheduleOnDemandHours(ctx, tournamentId, run.onDemand);
  await scheduleOpening(ctx, tournamentId, run);
  if (run.lifecycle === "upcoming")
    await scheduleClosing(ctx, tournamentId, run);
  const phases = await copiedPhases(ctx, source._id);
  await restorePhaseOverrides(
    ctx,
    phases,
    await writePhases(ctx, tournamentId, phases, now),
  );

  const actor = organizer
    ? { actor: organizer, actorRole: "organizer" as const }
    : { actorRole: "system" as const };
  if (!source.enforceDecklistLegality)
    await logAuditEvent(ctx, {
      tournamentId,
      ...actor,
      event: {
        type: "decklist_policy_changed",
        enforced: false,
        format: source.format,
      },
    });
  if (run.decklistDeadline)
    await logAuditEvent(ctx, {
      tournamentId,
      ...actor,
      event: {
        type: "decklist_settings_changed",
        format: source.format,
        enforced: source.enforceDecklistLegality,
        wasEnabled: source.decklistRequired,
        enabled: source.decklistRequired,
        previous: null,
        deadline: run.decklistDeadline,
      },
    });
  if (run.lifecycle === "upcoming")
    await logAuditEvent(ctx, {
      tournamentId,
      ...actor,
      event: { type: "tournament_published" },
    });
  if (
    organizer &&
    run.lifecycle === "upcoming" &&
    run.registration === "closed"
  )
    await logRegistration(ctx, tournamentId, run, organizer);
  if (source.conventionId)
    await logConventionAuditEvent(ctx, {
      conventionId: source.conventionId,
      ...actor,
      event: {
        type: "tournament_attached",
        tournamentId,
        tournamentName: name,
      },
    });
}

// Few enough that the series' page and the organizer's settings list them all.
const MAX_UPCOMING = 50;

// The scheduled sessions publishing one also publishes, so players see the
// whole timetable at once.
export async function unpublishedTimes(
  ctx: QueryCtx,
  { _id, seriesId, onDemand }: Doc<"tournaments">,
) {
  if (!seriesId || onDemand) return [];
  return (await upcomingSessions(ctx, seriesId)).filter(
    (event) =>
      event._id !== _id && event.lifecycle === "setup" && !event.onDemand,
  );
}

// Repeats a scheduled event at more times (CONTEXT.md "Series"). Each copy has
// its own players and rounds, and is published if the event it copies is, with
// registration as that one's stands.
export async function addSessionTimes(
  ctx: MutationCtx,
  event: Doc<"tournaments">,
  organizer: Doc<"users">,
  startDates: number[],
) {
  const source = await settleClosing(ctx, event);
  requireCompetition(source);
  if (source.onDemand)
    throw userError(
      "An on-demand event has no start time to repeat. Use Keep running instead.",
    );
  if (source.lifecycle === "cancelled")
    throw userError("This event has been cancelled.");
  const series =
    source.seriesId && (await ctx.db.get("eventSeries", source.seriesId));
  // A series waits on demand or runs to a timetable, never both.
  if (series && series.repeats)
    throw userError("Turn off Keep running before adding start times.");
  // The name can have been rejected since this event was published.
  if (source.lifecycle !== "setup") await requirePublishable(ctx, source);
  if (await conventionEnded(ctx, source))
    throw userError("This event's convention is over.");
  if (source.entryFeeCents)
    await requireTournamentFee(ctx, source, source.entryFeeCents);

  const upcoming = series
    ? await upcomingSessions(ctx, series._id)
    : [source].filter(waitsToStart);
  if (!startDates.length) throw userError("Add a start time.");
  if (upcoming.length + startDates.length > MAX_UPCOMING)
    throw userError(
      `An event can have up to ${MAX_UPCOMING} sessions waiting to start.`,
    );
  if (upcoming.some((event) => event.onDemand))
    throw userError(
      "Start or cancel this event's on-demand session before adding start times.",
    );
  await enforceRateLimit(ctx, "addSessionTimes", startDates.length);
  const now = Date.now();
  const taken = new Set(upcoming.map((event) => event.startDate));
  for (const startDate of startDates) {
    if (validStartDate(startDate) <= now)
      throw userError("Choose start times that are still to come.");
    if (taken.has(startDate))
      throw userError("Two sessions can't start at the same time.");
    taken.add(startDate);
    requireRegistrationTimes({
      startDate,
      registrationOpensAt: source.registrationOpensAt,
      ...shiftedDeadlines(source, startDate, now),
    });
  }

  let seriesId = series ? series._id : undefined;
  if (!seriesId) {
    seriesId = await createSeries(ctx, {
      organizationId: source.organizationId,
      createdBy: source.createdBy,
      repeats: false,
    });
    await moveInviteToSeries(ctx, source._id, seriesId);
    await ctx.db.patch("tournaments", source._id, { seriesId, updatedAt: now });
  }
  let number = await lastNumber(ctx, seriesId, [source, ...upcoming]);
  for (const startDate of [...startDates].sort((a, b) => a - b))
    await copySession(
      ctx,
      source,
      ++number,
      {
        seriesId,
        lifecycle: source.lifecycle === "setup" ? "setup" : "upcoming",
        startDate,
        registration:
          source.lifecycle === "setup"
            ? "closed"
            : source.lifecycle === "upcoming"
              ? source.registration
              : "open",
        registrationOpensAt: source.registrationOpensAt,
        ...shiftedDeadlines(source, startDate, now),
      },
      organizer,
    );
}

// Deadlines keep their distance from the start. A decklist deadline or closing
// time that would already be over is dropped, since nobody could submit or
// register: the start still ends both.
function shiftedDeadlines(
  source: Doc<"tournaments">,
  startDate: number,
  now: number,
) {
  const shift = startDate - source.startDate;
  const { refundDeadline, registrationClosesAt } = source;
  const closesAt =
    registrationClosesAt === undefined ? 0 : registrationClosesAt + shift;
  // Decklist deadlines fall on a minute.
  const decklistDeadline =
    source.decklistDeadline &&
    Math.floor((source.decklistDeadline + shift) / 60_000) * 60_000;
  return {
    decklistDeadline:
      decklistDeadline && decklistDeadline > now ? decklistDeadline : undefined,
    refundDeadline:
      refundDeadline === undefined ? undefined : refundDeadline + shift,
    registrationClosesAt: closesAt > now ? closesAt : undefined,
  };
}

const session = storedDoc("tournaments")
  .pick(
    "_id",
    "name",
    "publicCode",
    "format",
    "lifecycle",
    "registration",
    "registrationOpensAt",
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

// Soonest first, then those already over, latest first. Waiting sessions
// with the same last start tie, which leaves the newest first.
function bySchedule(a: Doc<"tournaments">, b: Doc<"tournaments">) {
  if (isOver(a) !== isOver(b)) return isOver(a) ? 1 : -1;
  return isOver(a) ? b.startDate - a.startDate : a.startDate - b.startDate;
}

// The sessions a viewer may open, as bySchedule orders them: the live ones, the last few to
// finish and any the viewer is in. The series' invite opens them all.
async function visibleSessions(
  ctx: QueryCtx,
  series: Doc<"eventSeries">,
  rawInvite: string | undefined,
) {
  const listed = await Promise.all(
    (
      [
        ["upcoming", MAX_REGISTERING],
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
  const open = await Promise.all(
    listed[0].map(
      async (event, index) => index < MAX_LIVE || (await hasSeats(ctx, event)),
    ),
  );
  listed[0] = listed[0].filter((_, index) => open[index]);
  const sessions = [
    ...new Map(
      [...listed.flat(), ...(await ownSessions(ctx, series._id))].map(
        (event) => [event._id, event],
      ),
    ).values(),
  ]
    .filter((event) => event.pendingCleanup !== "delete")
    .sort((a, b) => b._creationTime - a._creationTime)
    .sort(bySchedule);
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
      (event.lifecycle === "upcoming" || event.lifecycle === "in_progress"),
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
  // Rarely, those are all private while the page lists an older one.
  return (await visibleSessions(ctx, series, undefined)).some(isAnother)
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
    name: splitSessionName(newestOf(sessions).name).base,
    publicCode: series.publicCode,
    ...playerFacingOrganizer(organization),
    sessions: await Promise.all(
      sessions.map(async (event) => {
        const entry =
          viewer && (await registrationForUser(ctx, event._id, viewer._id));
        const registeredCount = await seatsTaken(ctx, event._id);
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
          registeredCount,
          entryStatus: entry?.entryStatus,
          participationStatus: entry?.participationStatus,
          awaitingReview: !!entry?.awaitingReview,
          canClaim:
            !entry &&
            (event.lifecycle === "in_progress" ||
              event.lifecycle === "upcoming") &&
            (await guestJoinAccess(ctx, event, viewer)).canClaim,
          queueBusy:
            event.lifecycle === "upcoming" &&
            (await queueBusy(ctx, event, registeredCount)),
        };
      }),
    ),
  };
}
