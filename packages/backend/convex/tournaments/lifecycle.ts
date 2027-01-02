import {
  onDemandRegistration,
  type OnDemandHours,
} from "@paper-pairings/shared/event-start";
import { registrationFields } from "../registrationValues";
import { eraseAnswers } from "../model/registrationFields";
import {
  configureAdmission,
  queueBusy,
  requestPromotion,
} from "../model/waitlist";
import {
  cloneArgs,
  clonePreview,
  cloneTournament as cloneTournamentModel,
  previewClone,
} from "../model/cloneTournament";
import {
  onDemandHoursValidator,
  scheduleWarningValidator,
  venueChoice,
} from "../validators";
import { venuePatch } from "../model/venues";
import { v } from "convex/values";

import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import {
  internalMutation,
  mutation,
  query,
  type QueryCtx,
} from "../_generated/server";
import { canOpenWorkspace, requireActiveMembership } from "../model/access";
import {
  tournamentSearch,
  publicWindow,
  publicTournamentPage,
  tournamentPage,
  publicOnDemand,
  publicTournaments,
  organizationTournaments,
} from "../model/discovery";
import { eventConventionDetails } from "../model/conventions";
import { guestJoinAccess, requiresEmailReview } from "../model/roster";
import { resolvePersonal } from "../model/personalInvitations";
import {
  eventPublication,
  publicationForViewer,
  publicationView,
} from "../model/publication";
import { decklistSettingsPatch } from "../model/decklists";
import {
  onDemandFieldComplete,
  onDemandStart,
  requestOnDemandStart,
  requireWithinDay,
  scheduleOnDemandHours,
} from "../model/onDemand";
import {
  deleteTournamentDocument,
  deleteTournamentOperationalDataBatch,
  eraseRosterEmails,
} from "../model/deletion";
import { setStartingTable as setStartingTableModel } from "../model/fixedTables";
import { userError } from "../model/errors";
import {
  playerFacingOrganizer,
  requireVisibilityChange,
} from "../model/organizationReview";
import {
  phasesInOrder,
  retirePlayerMeetings,
  swissPhaseByOrder,
  writePhases,
} from "../model/phases";
import {
  requireEntryFeeEditable,
  requireNoCardHolds,
  eventPaymentHold,
  requireEventPaymentsSettled,
  requireTournamentFee,
  requireRefundDeadline,
} from "../model/payments";
import { syncRegistrationStartDatesBatch } from "../model/registrations";
import {
  closedRegistration,
  openScheduledRegistration as openScheduledRegistrationTransition,
  closeScheduledRegistration as closeScheduledRegistrationTransition,
  editedClosing,
  requireRegistrationTimes,
  scheduleClosing,
  settleClosing,
  setRegistration as setRegistrationModel,
} from "../model/registrationState";
import {
  closeRegistration as closeRegistrationTransition,
  cancelTournament as cancelTournamentTransition,
  completeTournament as completeTournamentTransition,
  publishTournament as publishTournamentTransition,
  closeOnDemand as closeOnDemandTransition,
  startOnDemand as startOnDemandTransition,
} from "../model/progression";
import {
  deleteEmptySeries,
  checkSeriesEdit,
  sessionTakenAway,
} from "../model/series";
import { linkToSeries, seriesLink } from "../model/seriesSessions";
import { enforceRateLimit } from "../rateLimits";
import {
  requireCompetition,
  cleanListingName,
  createTournament as createTournamentModel,
  requireOrganizerAccess,
  requirePreStartEditable,
  requireSetupEditable,
  requireTournamentDeletable,
  tournamentByPublicCode,
  validCapacity,
  validDetailsMarkdown,
  validStartDate,
} from "../model/tournaments";
import {
  publicationSettings,
  tournamentCreationArgs,
  competitiveFormatValidator,
  registrationChoice,
  tournamentLifecycleValidator,
  tournamentPhaseBestOfValidator,
  tournamentPhaseCutoffValidator,
  tournamentPhaseRoundModeValidator,
  tournamentPhaseTypeValidator,
  tournamentVisibilityValidator,
} from "../validators";
import {
  managedTournament,
  publicTournament,
  publicTournamentView,
  project,
  eventSummaryFields,
  managedPhase,
  storedDoc,
  managedTournamentView,
} from "../model/views";
import { resizeSeats, seatsTaken } from "../model/seats";
import { detailsMarkdown, setDetailsMarkdown } from "../model/eventDetails";
import { waitlistState } from "../model/waitlistState";
import { reviseProgression } from "../model/clock";

export const listPublic = query({
  args: { ...tournamentSearch.fields, ...publicWindow },
  returns: publicTournamentPage,
  handler: publicTournaments,
});

export const listPublicOnDemand = query({
  args: { ...tournamentSearch.fields, ...publicWindow },
  returns: publicTournamentPage,
  handler: publicOnDemand,
});

export const listForOrganization = query({
  args: {
    ...tournamentSearch.fields,
    organizationId: v.id("organizations"),
    lifecycle: tournamentLifecycleValidator,
  },
  returns: tournamentPage,
  handler: async (ctx, args) => {
    await requireActiveMembership(ctx, args.organizationId);
    return await organizationTournaments(ctx, args);
  },
});

const parentConvention = v.union(
  v.null(),
  v.object({
    name: v.string(),
    publicCode: v.string(),
    scheduleWarning: scheduleWarningValidator,
  }),
);

const tournamentPageView = v.object({
  tournament: publicTournament,
  publication: publicationView,
  ...eventSummaryFields,
  convention: parentConvention,
  // The page of the series this event is a session of (CONTEXT.md "Series"),
  // once it has another session to show this viewer.
  series: seriesLink,
  joinAccess: v.object({
    invited: v.boolean(),
    canClaim: v.boolean(),
    cancelledGuestFiling: v.optional(v.string()),
  }),
  badgeGate: v.union(v.null(), v.literal("missing"), v.literal("wrong_day")),
});

export const getPublicTournament = query({
  args: { publicCode: v.string(), inviteCode: v.optional(v.string()) },
  returns: v.union(v.null(), tournamentPageView),
  handler: async (ctx, args) => {
    const access = await eventPublication(ctx, args);
    return access ? tournamentDetails(ctx, access, args.inviteCode) : null;
  },
});

export const openPersonalInvitation = mutation({
  args: { reference: v.string() },
  returns: v.union(
    v.null(),
    v.object({ event: tournamentPageView, remainingMs: v.number() }),
  ),
  handler: async (ctx, { reference }) => {
    const match = await resolvePersonal(ctx, reference);
    if (!match) return null;
    const access = await publicationForViewer(ctx, match.tournament, {
      viewer: null,
      invited: true,
    });
    return {
      event: await tournamentDetails(ctx, access),
      remainingMs: match.invitation.expiresAt - Date.now(),
    };
  },
});

async function tournamentDetails(
  ctx: QueryCtx,
  access: Awaited<ReturnType<typeof publicationForViewer>>,
  inviteCode?: string,
) {
  const { tournament, publication } = access;

  const organization = await ctx.db.get(
    "organizations",
    tournament.organizationId,
  );
  const registeredCount = await seatsTaken(ctx, tournament._id);

  return {
    tournament: {
      ...(await publicTournamentView(ctx, tournament, publication.pairings)),
      ...(tournament.automaticWaitlist
        ? { queueBusy: await queueBusy(ctx, tournament, registeredCount) }
        : {}),
    },
    publication,
    ...playerFacingOrganizer(organization),
    series: await linkToSeries(ctx, tournament, inviteCode),
    registeredCount,
    joinAccess: {
      invited: access.invited,
      ...(await guestJoinAccess(ctx, tournament, access.viewer)),
    },
    ...(await eventConventionDetails(ctx, tournament, access.viewer, "viewer")),
  };
}

// Unknown and inaccessible codes both close the managed route.
export const getManagedTournament = query({
  args: { publicCode: v.string() },
  returns: v.union(v.null(), v.object({ tournament: managedTournament })),
  handler: async (ctx, args) => {
    const found = await tournamentByPublicCode(ctx, args.publicCode);
    if (!found || !(await canOpenWorkspace(ctx, found.organizationId))) {
      return null;
    }
    return { tournament: await managedTournamentView(ctx, found) };
  },
});

// For the organizer's editor. Kept out of the manager's other queries, which
// rerun as players register.
export const getDetailsMarkdown = query({
  args: { tournamentId: v.id("tournaments") },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, { tournamentId }) => {
    await requireOrganizerAccess(ctx, tournamentId);
    return (await detailsMarkdown(ctx, tournamentId)) ?? null;
  },
});

const managedTestConfig = storedDoc("tournamentTestConfigs").pick(
  "_id",
  "_creationTime",
  "tournamentId",
  "dummyPlayerCount",
  "roundsToGenerate",
  "seed",
  "updatedAt",
);

export const getTournamentSetup = query({
  args: { tournamentId: v.id("tournaments") },
  returns: v.object({
    tournament: managedTournament,
    phases: v.array(managedPhase),
    testConfig: v.union(managedTestConfig, v.null()),
  }),
  handler: async (ctx, args) => {
    const { tournament } = await requireOrganizerAccess(ctx, args.tournamentId);
    const phases = await phasesInOrder(ctx, args.tournamentId);
    const testConfig = await ctx.db
      .query("tournamentTestConfigs")
      .withIndex("by_tournamentId", (q) =>
        q.eq("tournamentId", args.tournamentId),
      )
      .unique();

    return {
      tournament: await managedTournamentView(ctx, tournament),
      phases: phases.map((phase) => project(managedPhase, phase)),
      testConfig: testConfig && project(managedTestConfig, testConfig),
    };
  },
});

export const createRegistrationEvent = mutation({
  args: {
    organizationId: v.id("organizations"),
    ...v
      .object(tournamentCreationArgs)
      .pick("name", "startDate", "timeZone", "venue", "playerCapacity").fields,
  },
  returns: v.id("tournaments"),
  handler: async (ctx, args) => {
    await enforceRateLimit(ctx, "createTournament");
    const { tournamentId } = await createTournamentModel(ctx, {
      ...args,
      format: "registration only",
      isTestEvent: false,
      decklistRequired: false,
      phases: [],
    });
    return tournamentId;
  },
});

export const closeRegistration = mutation({
  args: { tournamentId: v.id("tournaments"), expectedCount: v.number() },
  returns: v.null(),
  handler: async (ctx, { tournamentId, expectedCount }) => {
    await closeRegistrationTransition(
      ctx,
      await requireOrganizerAccess(ctx, tournamentId),
      expectedCount,
    );
    return null;
  },
});

export const previewTournamentCopy = query({
  args: { tournamentId: v.id("tournaments") },
  returns: clonePreview,
  handler: previewClone,
});

export const cloneTournament = mutation({
  args: cloneArgs.fields,
  returns: v.object({
    tournamentId: v.id("tournaments"),
    publicCode: v.string(),
  }),
  handler: async (ctx, args) => {
    await enforceRateLimit(ctx, "createTournament");
    return cloneTournamentModel(ctx, args);
  },
});

export const createTournament = mutation({
  args: {
    organizationId: v.id("organizations"),
    name: v.string(),
    startDate: v.number(),
    timeZone: v.optional(v.string()),
    venue: v.optional(venueChoice),
    playerCapacity: v.number(),
    format: competitiveFormatValidator,
    decklistRequired: v.optional(v.boolean()),
    enforceDecklistLegality: v.optional(v.boolean()),
  },
  returns: v.id("tournaments"),
  handler: async (ctx, args): Promise<Id<"tournaments">> => {
    await enforceRateLimit(ctx, "createTournament");
    const { tournamentId } = await createTournamentModel(ctx, {
      organizationId: args.organizationId,
      name: args.name,
      startDate: args.startDate,
      timeZone: args.timeZone,
      venue: args.venue,
      isTestEvent: false,
      playerCapacity: args.playerCapacity,
      format: args.format,
      decklistRequired: args.decklistRequired ?? false,
      enforceDecklistLegality: args.enforceDecklistLegality,
      phases: [{ phaseOrder: 1, phaseRoundMode: "dynamic" }],
    });
    return tournamentId;
  },
});

export const createTournamentWithPhases = mutation({
  args: {
    organizationId: v.id("organizations"),
    isTestEvent: v.optional(v.boolean()),
    ...tournamentCreationArgs,
  },
  returns: v.id("tournaments"),
  handler: async (ctx, args): Promise<Id<"tournaments">> => {
    await enforceRateLimit(ctx, "createTournament");
    const { tournamentId } = await createTournamentModel(ctx, {
      organizationId: args.organizationId,
      name: args.name,
      startDate: args.startDate,
      onDemand: args.onDemand,
      repeats: args.repeats,
      registrationClosesAt: args.registrationClosesAt,
      timeZone: args.timeZone,
      venue: args.venue,
      playerCapacity: args.playerCapacity,
      format: args.format,
      isTestEvent: args.isTestEvent ?? false,
      decklistRequired: args.decklistRequired ?? false,
      enforceDecklistLegality: args.enforceDecklistLegality,
      phases: args.phases,
    });
    return tournamentId;
  },
});

export const updateTournamentSetup = mutation({
  args: {
    tournamentId: v.id("tournaments"),
    name: v.optional(v.string()),
    startDate: v.optional(v.number()),
    // New hours for an on-demand event. A scheduled one never takes any.
    onDemand: v.optional(onDemandHoursValidator),
    timeZone: v.optional(v.string()),
    venue: v.optional(venueChoice),
    playerCapacity: v.optional(v.number()),
    format: v.optional(competitiveFormatValidator),
    decklistRequired: v.optional(v.boolean()),
    enforceDecklistLegality: v.optional(v.boolean()),
    ...publicationSettings.fields,
    decklistDeadline: v.optional(v.union(v.number(), v.null())),
    registrationFields: v.optional(
      v.object({
        expected: v.union(v.null(), registrationFields),
        next: registrationFields,
      }),
    ),
    registrationRequiresApproval: v.optional(v.boolean()),
    inviteOnly: v.optional(v.boolean()),
    automaticWaitlist: v.optional(v.boolean()),
    // 0 clears the fee (a free event); a positive value sets it. The refund
    // deadline pairs with the fee: null clears it, a timestamp sets it.
    entryFeeCents: v.optional(v.number()),
    refundDeadline: v.optional(v.union(v.number(), v.null())),
    // When registration closes by itself. null turns it off.
    registrationClosesAt: v.optional(v.union(v.number(), v.null())),
  },
  returns: v.id("tournaments"),
  handler: async (ctx, args) => {
    const { tournament: found, user } = await requireOrganizerAccess(
      ctx,
      args.tournamentId,
    );
    // Moving a time that has passed never keeps registration open.
    const tournament =
      args.registrationClosesAt === undefined
        ? found
        : await settleClosing(ctx, found);
    requirePreStartEditable(tournament);
    if (
      args.format !== undefined ||
      args.decklistRequired !== undefined ||
      args.enforceDecklistLegality !== undefined ||
      args.decklistDeadline !== undefined ||
      args.pairingsAudience !== undefined ||
      args.standingsAudience !== undefined ||
      args.reviewStandings !== undefined ||
      args.decklistAudience !== undefined ||
      args.decklistPublication !== undefined ||
      args.entryFeeCents !== undefined ||
      args.refundDeadline !== undefined
    ) {
      requireCompetition(tournament);
    }

    const now = Date.now();
    const patch: Partial<Doc<"tournaments">> = { updatedAt: now };
    Object.assign(patch, await configureAdmission(ctx, tournament, args));
    if (args.venue !== undefined || args.timeZone !== undefined)
      Object.assign(
        patch,
        await venuePatch(ctx, tournament.organizationId, args, tournament),
      );
    // A child already shares its convention's zone, so any change breaks that.
    if (
      tournament.conventionId !== undefined &&
      patch.timeZone !== undefined &&
      patch.timeZone !== tournament.timeZone
    )
      throw userError(
        `Convention events use the convention's time zone, ${tournament.timeZone}.`,
      );
    if (args.name !== undefined) {
      patch.name = cleanListingName(args.name, "Tournament name");
    }

    const start = editedStart(tournament, args, patch.timeZone);
    // Later sessions copy the hours, and a new zone can stretch them.
    if (tournament.onDemand && !start && patch.timeZone)
      requireWithinDay(tournament.onDemand, patch.timeZone);
    if (start) {
      const { onDemand, startDate } = start;
      if (
        onDemand?.opensAt !== tournament.onDemand?.opensAt ||
        onDemand?.closesAt !== tournament.onDemand?.closesAt
      ) {
        // Cards are held from the opening time (payments/checkout.ts). A new
        // last start stays within a day of it, so those holds still stand.
        const reopens = onDemand?.opensAt !== tournament.onDemand?.opensAt;
        if (reopens) await requireNoCardHolds(ctx, tournament._id);
        if ((await waitlistState(ctx, tournament)).openOffers)
          throw userError(
            "Waitlisted players have open payment offers. Try again once they pay or their offers expire.",
          );
        if (reopens && tournament.entryFeeCents)
          await ctx.scheduler.runAfter(
            0,
            internal.payments.checkout.expireStaleCheckouts,
            { tournamentId: tournament._id },
          );
        patch.onDemand = onDemand;
        if (onDemand && tournament.lifecycle === "upcoming")
          await scheduleOnDemandHours(ctx, tournament._id, onDemand);
      }
      if (startDate !== tournament.startDate) {
        patch.startDate = startDate;
        // Every registration carries a denormalized copy of the start date (it
        // orders player history pages), so a reschedule must rewrite them all —
        // hence the unchanged-date guard above, which keeps unrelated settings
        // saves from even reading the registration table.
        // Small events sync within this transaction; heavy register/cancel churn
        // continues in self-rescheduled batches to stay within transaction
        // limits. The tournament document patched below is the source of truth
        // throughout, so its readers never see a stale date.
        if (
          !(await syncRegistrationStartDatesBatch(
            ctx,
            tournament._id,
            startDate,
          ))
        ) {
          await ctx.scheduler.runAfter(
            0,
            internal.tournaments.lifecycle.continueRegistrationStartDateSync,
            { tournamentId: tournament._id },
          );
        }
      }
    }
    if (args.registrationClosesAt !== undefined)
      patch.registrationClosesAt = editedClosing(
        tournament,
        { ...tournament, ...patch },
        args.registrationClosesAt,
      );
    if (patch.startDate !== undefined || "registrationClosesAt" in patch)
      requireRegistrationTimes({ ...tournament, ...patch });
    if (args.playerCapacity !== undefined) {
      const playerCapacity = validCapacity(args.playerCapacity);
      if (playerCapacity < (await seatsTaken(ctx, tournament._id))) {
        throw userError(
          "Player capacity cannot be lower than the confirmed registration count",
        );
      }
      // Nobody could take new seats, and fewer would let a short event start.
      if (
        playerCapacity !== tournament.playerCapacity &&
        tournament.lifecycle === "upcoming" &&
        onDemandRegistration({ ...tournament, ...patch }, now) === "over"
      )
        throw userError(
          "This event's last start has passed, so its player count can't change.",
        );
      patch.playerCapacity = playerCapacity;
      if (playerCapacity > tournament.playerCapacity)
        await requestPromotion(ctx, tournament);
    }
    if (args.format !== undefined) {
      if (args.format === "draft" && tournament.format !== "draft") {
        await retirePlayerMeetings(ctx, tournament._id);
        await requireMeetingKept(ctx, { ...tournament, ...patch });
      }
      patch.format = args.format;
    }
    Object.assign(
      patch,
      await decklistSettingsPatch(ctx, tournament, user, args),
    );
    if (args.pairingsAudience !== undefined)
      patch.pairingsAudience = args.pairingsAudience;
    if (args.reviewStandings !== undefined)
      patch.reviewStandings = args.reviewStandings;
    if (args.standingsAudience !== undefined)
      patch.standingsAudience = args.standingsAudience;
    if (
      args.decklistAudience !== undefined ||
      args.decklistPublication !== undefined
    ) {
      if (!(args.decklistRequired ?? tournament.decklistRequired)) {
        throw userError(
          "Enable decklist collection before changing publication",
        );
      }
      if (args.decklistAudience !== undefined)
        patch.decklistAudience = args.decklistAudience;
      if (args.decklistPublication !== undefined)
        patch.decklistPublication = args.decklistPublication;
    }
    if (args.registrationFields) {
      requireSetupEditable(tournament);
      const { expected, next } = args.registrationFields;
      if (
        expected?.publisher !== tournament.registrationFields?.publisher ||
        expected?.eligibility !== tournament.registrationFields?.eligibility
      )
        throw userError("Registration fields changed. Reload the settings.");
      if (
        await ctx.db
          .query("tournamentRegistrations")
          .withIndex("by_tournamentId_and_tournamentStartDate", (q) =>
            q.eq("tournamentId", tournament._id),
          )
          .first()
      )
        throw userError("Configure registration fields before adding players.");
      patch.registrationFields =
        next.publisher === "off" && next.eligibility === "off"
          ? undefined
          : next;
    }
    if (args.registrationRequiresApproval !== undefined) {
      // Turning approval off never auto-confirms already-filed applications:
      // each pending/waitlisted row still awaits an organizer decision, so
      // review stays a deliberate act with its own audit line.
      patch.registrationRequiresApproval = args.registrationRequiresApproval;
    }

    // Entry-fee settings (guards in model/payments.ts). Clearing the fee
    // clears the refund deadline with it — a deadline only means anything on
    // a paid event. Any actual change to the fee or the deadline is frozen
    // once an order exists: stored breakdowns must keep matching the
    // configured fee, and the refund window players paid under must hold.
    const clearingFee = args.entryFeeCents === 0;
    const wantsFeeChange =
      args.entryFeeCents !== undefined &&
      (clearingFee ? undefined : args.entryFeeCents) !==
        tournament.entryFeeCents;
    const wantsDeadlineChange =
      (args.refundDeadline !== undefined &&
        (args.refundDeadline ?? undefined) !== tournament.refundDeadline) ||
      (clearingFee && tournament.refundDeadline !== undefined);
    if (wantsFeeChange || wantsDeadlineChange) {
      await requireEntryFeeEditable(ctx, tournament);
    }
    if (args.entryFeeCents !== undefined) {
      if (clearingFee) {
        patch.entryFeeCents = undefined;
        patch.refundDeadline = undefined;
      } else {
        await requireTournamentFee(ctx, tournament, args.entryFeeCents);
        patch.entryFeeCents = args.entryFeeCents;
      }
    }
    if (args.refundDeadline !== undefined && !clearingFee) {
      if (args.refundDeadline === null) {
        patch.refundDeadline = undefined;
      } else {
        const effectiveFeeCents =
          args.entryFeeCents ?? tournament.entryFeeCents ?? 0;
        if (effectiveFeeCents === 0) {
          throw userError("Set an entry fee before setting a refund deadline");
        }
        patch.refundDeadline = args.refundDeadline;
      }
    }
    // A reschedule and a deadline must stay coherent whichever one moved, so
    // the check runs on the effective (post-patch) pair.
    const effectiveRefundDeadline =
      "refundDeadline" in patch
        ? patch.refundDeadline
        : tournament.refundDeadline;
    if (effectiveRefundDeadline !== undefined) {
      requireRefundDeadline(effectiveRefundDeadline, {
        ...tournament,
        ...patch,
      });
    }

    await checkSeriesEdit(ctx, tournament, { ...tournament, ...patch });
    await ctx.db.patch("tournaments", args.tournamentId, patch);
    if (
      patch.playerCapacity !== undefined &&
      patch.playerCapacity !== tournament.playerCapacity
    )
      await resizeSeats(ctx, {
        _id: tournament._id,
        playerCapacity: patch.playerCapacity,
      });
    if (
      tournament.lifecycle === "upcoming" &&
      "registrationClosesAt" in patch &&
      patch.registrationClosesAt !== tournament.registrationClosesAt
    )
      await scheduleClosing(ctx, tournament._id, patch);
    // Lowering the count completes its field.
    await requestOnDemandStart(ctx, { ...tournament, ...patch });
    return args.tournamentId;
  },
});

// Only its meeting keeps an unfilled event alive past its last start, and
// another can't begin.
async function requireMeetingKept(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
) {
  if (
    tournament.lifecycle === "upcoming" &&
    onDemandRegistration(tournament, Date.now()) === "over" &&
    !(await onDemandFieldComplete(ctx, tournament)) &&
    (await swissPhaseByOrder(ctx, tournament._id, 1))?.playerMeetingStatus !==
      "in_progress"
  )
    throw userError(
      "This event's last start has passed, so its player meeting has to stay. Start or cancel the event.",
    );
}

// The start fields this edit leaves the event with, or null when it changes
// none of them. An event is on demand or scheduled from its creation.
function editedStart(
  tournament: Doc<"tournaments">,
  args: { startDate?: number; onDemand?: OnDemandHours },
  timeZone = tournament.timeZone,
): Pick<Doc<"tournaments">, "startDate" | "onDemand"> | null {
  // Validated here, before any unchanged-date comparison: NaN !== NaN, so a
  // non-finite value would always look "changed" and reach both the
  // tournament document and the registration fan-out.
  const startDate =
    args.startDate === undefined ? undefined : validStartDate(args.startDate);
  const { onDemand } = tournament;
  if (args.onDemand) {
    if (!onDemand)
      throw userError(
        "A scheduled event can't go on demand. Create an on-demand event instead.",
      );
    if (startDate !== undefined)
      throw userError("Choose either a start time or on-demand hours.");
    if (
      args.onDemand.opensAt === onDemand.opensAt &&
      args.onDemand.closesAt === onDemand.closesAt
    )
      return null;
    return onDemandStart(args.onDemand, timeZone);
  }
  if (startDate === undefined || startDate === tournament.startDate)
    return null;
  if (onDemand)
    throw userError(
      "An on-demand event starts when it fills, so it can't take a start time.",
    );
  return { startDate };
}

// Cancels an on-demand event that didn't fill by its last start.
export const closeOnDemand = internalMutation({
  args: { tournamentId: v.id("tournaments") },
  returns: v.null(),
  handler: async (ctx, { tournamentId }) => {
    await closeOnDemandTransition(ctx, tournamentId);
    return null;
  },
});

export const startOnDemand = internalMutation({
  args: { tournamentId: v.id("tournaments") },
  returns: v.null(),
  handler: async (ctx, { tournamentId }) => {
    await startOnDemandTransition(ctx, tournamentId);
    return null;
  },
});

// Continuation for updateTournamentSetup start-date changes that exceed one
// transaction's write budget. Re-reads the tournament's current startDate each
// batch so overlapping edits converge on the latest value (last writer wins);
// a tournament deleted mid-sync ends the chain.
export const continueRegistrationStartDateSync = internalMutation({
  args: { tournamentId: v.id("tournaments") },
  handler: async (ctx, args) => {
    const tournament = await ctx.db.get("tournaments", args.tournamentId);
    if (!tournament) {
      return null;
    }
    if (
      !(await syncRegistrationStartDatesBatch(
        ctx,
        tournament._id,
        tournament.startDate,
      ))
    ) {
      await ctx.scheduler.runAfter(
        0,
        internal.tournaments.lifecycle.continueRegistrationStartDateSync,
        args,
      );
    }
    return null;
  },
});

export const setStartingTable = mutation({
  args: {
    tournamentId: v.id("tournaments"),
    // Null is automatic.
    table: v.union(v.number(), v.null()),
    expectedTable: v.union(v.number(), v.null()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { tournament } = await requireOrganizerAccess(ctx, args.tournamentId);
    await setStartingTableModel(ctx, tournament, args);
    return null;
  },
});

// This preference remains editable while play is underway because it only
// controls rounds generated after the change. Already generated rounds keep
// their explicit publication state.
export const updatePairingsAutoPublish = mutation({
  args: {
    tournamentId: v.id("tournaments"),
    autoPublishPairings: v.boolean(),
  },
  returns: v.id("tournaments"),
  handler: async (ctx, args) => {
    const { tournament } = await requireOrganizerAccess(ctx, args.tournamentId);
    requireCompetition(tournament);
    if (
      tournament.lifecycle === "completed" ||
      tournament.lifecycle === "cancelled"
    ) {
      throw userError("Tournament is no longer editable");
    }
    await ctx.db.patch("tournaments", tournament._id, {
      autoPublishPairings: args.autoPublishPairings,
      updatedAt: Date.now(),
    });
    await reviseProgression(ctx, tournament._id);
    return tournament._id;
  },
});

// Unlike updateTournamentSetup, details stay editable through the whole
// lifecycle: organizers legitimately update prize or logistics info while an
// event is in registration or already running. Cancelled events are the one
// exception — they are read-only, matching the settings UI.
export const updateTournamentDetails = mutation({
  args: {
    tournamentId: v.id("tournaments"),
    detailsMarkdown: v.string(),
  },
  returns: v.id("tournaments"),
  handler: async (ctx, args) => {
    const { tournament } = await requireOrganizerAccess(ctx, args.tournamentId);
    if (tournament.lifecycle === "cancelled") {
      throw userError("Tournament has been cancelled");
    }
    await setDetailsMarkdown(
      ctx,
      args.tournamentId,
      validDetailsMarkdown(args.detailsMarkdown),
    );
    return args.tournamentId;
  },
});

export const updateTournamentPhases = mutation({
  args: {
    tournamentId: v.id("tournaments"),
    phases: v.array(
      v.object({
        phaseId: v.optional(v.id("tournamentPhases")),
        phaseOrder: v.number(),
        phaseType: tournamentPhaseTypeValidator,
        phaseRoundMode: tournamentPhaseRoundModeValidator,
        phaseTotalRounds: v.optional(v.number()),
        bestOf: v.optional(tournamentPhaseBestOfValidator),
        phaseCutoff: v.optional(tournamentPhaseCutoffValidator),
        powerPairFinalRound: v.optional(v.boolean()),
        playerMeeting: v.optional(v.boolean()),
        keepDecks: v.optional(v.boolean()),
      }),
    ),
  },
  returns: v.array(v.id("tournamentPhases")),
  handler: async (ctx, args): Promise<Id<"tournamentPhases">[]> => {
    const { tournament } = await requireOrganizerAccess(ctx, args.tournamentId);
    requirePreStartEditable(tournament);

    const now = Date.now();
    requireCompetition(tournament);
    const orderedPhaseIds = await writePhases(
      ctx,
      args.tournamentId,
      args.phases,
      now,
    );
    await requireMeetingKept(ctx, tournament);
    // A phase can change format or round count without changing its id.
    await reviseProgression(ctx, args.tournamentId);
    // Removing the Player Meeting can release a full on-demand event.
    await requestOnDemandStart(ctx, tournament);
    return orderedPhaseIds;
  },
});

export const publishTournament = mutation({
  args: {
    tournamentId: v.id("tournaments"),
    registration: v.optional(registrationChoice),
  },
  returns: v.id("tournaments"),
  handler: async (ctx, args) => {
    const access = await requireOrganizerAccess(ctx, args.tournamentId);
    return await publishTournamentTransition(ctx, access, args.registration);
  },
});

// Opens or closes an upcoming event to players, now or at a set time.
export const setRegistration = mutation({
  args: {
    tournamentId: v.id("tournaments"),
    registration: registrationChoice,
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const access = await requireOrganizerAccess(ctx, args.tournamentId);
    await setRegistrationModel(ctx, access, args.registration);
    return null;
  },
});

export const openScheduledRegistration = internalMutation({
  args: { tournamentId: v.id("tournaments"), opensAt: v.number() },
  returns: v.null(),
  handler: async (ctx, { tournamentId, opensAt }) => {
    await openScheduledRegistrationTransition(ctx, tournamentId, opensAt);
    return null;
  },
});

export const closeScheduledRegistration = internalMutation({
  args: { tournamentId: v.id("tournaments"), closesAt: v.number() },
  returns: v.null(),
  handler: async (ctx, { tournamentId, closesAt }) => {
    await closeScheduledRegistrationTransition(ctx, tournamentId, closesAt);
    return null;
  },
});

// Visibility can change at any point in the lifecycle: an organizer may hide a
// finished event or take a live one off the public listings.
export const updateTournamentVisibility = mutation({
  args: {
    tournamentId: v.id("tournaments"),
    visibility: tournamentVisibilityValidator,
  },
  returns: v.id("tournaments"),
  handler: async (ctx, args) => {
    const { tournament } = await requireOrganizerAccess(ctx, args.tournamentId);
    await requireVisibilityChange(ctx, tournament, args.visibility);
    await ctx.db.patch("tournaments", args.tournamentId, {
      visibility: args.visibility,
      updatedAt: Date.now(),
    });
    return args.tournamentId;
  },
});

export const cancelTournament = mutation({
  args: { tournamentId: v.id("tournaments") },
  returns: v.id("tournaments"),
  handler: async (ctx, args) => {
    const access = await requireOrganizerAccess(ctx, args.tournamentId);
    await cancelTournamentTransition(ctx, access);
    await sessionTakenAway(ctx, access.tournament);
    return args.tournamentId;
  },
});

// Permanently deletes a tournament and every child row (registrations, phases,
// rounds, matches, match players, standings, test data). Only a test event or
// an unpublished event with no enrolled players may be deleted
// (requireTournamentDeletable); any other event is cancelled instead so its
// history survives for its players. The client hides the action for
// undeletable events and gates the rest behind a type-the-name confirmation.
// The tournament is immediately cancelled and hidden so it disappears from all
// public surfaces while large events drain in scheduled batches; the tournament
// row itself is deleted last so live subscriptions resolve gracefully.
// Deliberately unlogged: the audit trail is purged with the event, and no
// deletion record survives it (docs/audit-policy.md).
export const deleteTournament = mutation({
  args: { tournamentId: v.id("tournaments") },
  returns: v.id("tournaments"),
  handler: async (ctx, args) => {
    const { tournament } = await requireOrganizerAccess(
      ctx,
      args.tournamentId,
      "delete",
    );
    await requireTournamentDeletable(ctx, tournament);
    // Hard deletion destroys the payment records, so a test event with
    // synthetic money is refused while any of it is unsettled
    // (model/payments.ts). A deletable real event is unpublished with no
    // entries, so it never holds an order.
    await requireEventPaymentsSettled(ctx, {
      kind: "tournament",
      event: tournament,
    });
    await sessionTakenAway(ctx, tournament);
    await ctx.db.patch("tournaments", args.tournamentId, {
      lifecycle: "cancelled",
      ...closedRegistration,
      pendingCleanup: "delete",
      visibility: "private",
      updatedAt: Date.now(),
    });

    // Small tournaments clear within one transaction; larger ones continue in
    // self-rescheduled batches to stay within transaction limits.
    if (await deleteTournamentOperationalDataBatch(ctx, args.tournamentId)) {
      await deleteTournamentDocument(ctx, args.tournamentId);
      await deleteEmptySeries(ctx, tournament.seriesId);
    } else {
      await ctx.scheduler.runAfter(
        0,
        internal.tournaments.lifecycle.continueDeleteTournament,
        { tournamentId: args.tournamentId },
      );
    }
    return args.tournamentId;
  },
});

export const continueDeleteTournament = internalMutation({
  args: { tournamentId: v.id("tournaments") },
  handler: async (ctx, args) => {
    const tournament = await ctx.db.get("tournaments", args.tournamentId);
    if (!tournament) return null;
    // A webhook can create new work between deletion batches. Leave the
    // remaining records for recovery and let the organizer retry afterward.
    if (await eventPaymentHold(ctx, args.tournamentId)) {
      return null;
    }
    if (!(await deleteTournamentOperationalDataBatch(ctx, args.tournamentId))) {
      await ctx.scheduler.runAfter(
        0,
        internal.tournaments.lifecycle.continueDeleteTournament,
        args,
      );
      return null;
    }
    await deleteTournamentDocument(ctx, args.tournamentId);
    await deleteEmptySeries(ctx, tournament.seriesId);
    return null;
  },
});

export const completeTournament = mutation({
  args: { tournamentId: v.id("tournaments") },
  returns: v.id("tournaments"),
  handler: async (ctx, args) => {
    const access = await requireOrganizerAccess(ctx, args.tournamentId);
    await completeTournamentTransition(ctx, access);
    return args.tournamentId;
  },
});

// Churn can exceed tournament capacity, so drain the unmarked index
// range in bounded transactions. A test reset may race an old job.
export const archiveEntries = internalMutation({
  args: { tournamentId: v.id("tournaments") },
  returns: v.null(),
  handler: async (ctx, { tournamentId }) => {
    const tournament = await ctx.db.get("tournaments", tournamentId);
    if (
      tournament?.lifecycle !== "completed" &&
      tournament?.lifecycle !== "cancelled"
    ) {
      return null;
    }
    const batchSize = 256;
    const entries = await ctx.db
      .query("tournamentRegistrations")
      .withIndex("by_tournamentId_and_tournamentEnded", (q) =>
        q.eq("tournamentId", tournamentId).eq("tournamentEnded", undefined),
      )
      .take(batchSize);
    for (const entry of entries) {
      if (entry.intakeChecked) await eraseAnswers(ctx, entry._id);
      await ctx.db.patch("tournamentRegistrations", entry._id, {
        tournamentEnded: true,
        intakeChecked: undefined,
        staffFilingToken: undefined,
      });
    }
    const erased = requiresEmailReview(tournament)
      ? await eraseRosterEmails(ctx, tournamentId, batchSize)
      : 0;
    if (entries.length === batchSize || erased === batchSize) {
      await ctx.scheduler.runAfter(
        0,
        internal.tournaments.lifecycle.archiveEntries,
        { tournamentId },
      );
    }
    return null;
  },
});
