import { v, type Infer } from "convex/values";

import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { internalMutation, mutation, query } from "../_generated/server";
import { currentUserOrNull, requireActiveMembership } from "../model/access";
import { DATABASE_IO_BATCH_SIZE, mapAsyncInBatches } from "../model/batching";
import {
  badgeChildEventAdmission,
  badgeForUser,
  childEventBadgeGate,
  conventionVisibleTo,
} from "../model/conventions";
import { deleteTournamentOperationalDataBatch } from "../model/deletion";
import { userError } from "../model/errors";
import { phasesInOrder, writePhases } from "../model/phases";
import {
  requireEntryFeeEditable,
  requireEventPaymentsSettled,
  requirePayoutsReadyOrganization,
  requireValidEntryFee,
} from "../model/payments";
import { syncRegistrationStartDatesBatch } from "../model/registrations";
import {
  cancelTournament as cancelTournamentTransition,
  completeTournament as completeTournamentTransition,
  publishTournament as publishTournamentTransition,
} from "../model/progression";
import { enforceRateLimit } from "../rateLimits";
import {
  cleanName,
  createTournament as createTournamentModel,
  listTournamentsForOrganization,
  requireOrganizerAccess,
  requirePreStartEditable,
  requireTournamentDeletable,
  tournamentByPublicCode,
  tournamentViewAccess,
  validCapacity,
  validDetailsMarkdown,
  validStartDate,
} from "../model/tournaments";
import {
  tournamentCreationArgs,
  tournamentFormatValidator,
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
  publicTournamentListing,
  tournamentSummary,
  eventSummaryFields,
  managedPhase,
  storedDoc,
} from "../model/views";

// `now` is the client's clock (see the web app's useClientClock): a query
// is not rerun merely because time advances, so reading Date.now() here
// would leave a started event in the list until an unrelated write
// re-executed it. Clients round it coarsely so they share a cache entry.
export const listUpcomingPublic = query({
  args: { now: v.number() },
  returns: v.array(
    publicTournamentListing.extend({
      conventionId: v.optional(v.id("conventions")),
    }),
  ),
  handler: async (ctx, args) => {
    const tournaments = await ctx.db
      .query("tournaments")
      .withIndex("by_visibility_and_lifecycle_and_startDate", (q) =>
        q
          .eq("visibility", "public")
          .eq("lifecycle", "registration")
          .gte("startDate", args.now),
      )
      .order("asc")
      .take(100);

    // The schedule groups children by parent id. Only list that id for a
    // discoverable parent, and resolve each shared parent once per query.
    const parents = new Map<
      Id<"conventions">,
      Promise<Doc<"conventions"> | null>
    >();
    return await mapAsyncInBatches(
      tournaments,
      DATABASE_IO_BATCH_SIZE,
      async (tournament) => {
        const organization = await ctx.db.get(tournament.organizationId);
        let conventionId: Id<"conventions"> | undefined;
        if (tournament.conventionId) {
          const id = tournament.conventionId;
          const pending = parents.get(id) ?? ctx.db.get(id);
          parents.set(id, pending);
          const parent = await pending;
          if (
            parent?.visibility === "public" &&
            parent.lifecycle === "registration" &&
            parent.startDate >= args.now
          ) {
            conventionId = id;
          }
        }
        return {
          ...project(tournamentSummary, tournament),
          conventionId,
          organizationName: organization?.name ?? null,
          registeredCount: tournament.confirmedRegistrationCount,
        };
      },
    );
  },
});

export const listForOrganization = query({
  args: {
    organizationId: v.id("organizations"),
    // Only these lifecycles are read. The organizer's table opens on the
    // events still in play and reaches completed and cancelled ones through
    // its Status chip, so it asks for the ended lifecycles only then: this
    // query is reactive, and reading every lifecycle would re-run a read of
    // up to five lifecycles' worth of whole documents (details markdown
    // included) in every open tab on every write to any of the
    // organization's tournaments — a registration count, a round timer
    // tick — and a long history could push that past the transaction's
    // read limit.
    lifecycles: v.array(tournamentLifecycleValidator),
  },
  returns: v.object({
    tournaments: v.array(
      tournamentSummary.extend({
        conventionId: v.optional(v.id("conventions")),
        registeredCount: v.number(),
      }),
    ),
    hasEventsInOtherLifecycles: v.boolean(),
  }),
  handler: async (ctx, args) => {
    await requireActiveMembership(ctx, args.organizationId);
    return await listTournamentsForOrganization(
      ctx,
      args.organizationId,
      args.lifecycles,
    );
  },
});

const parentConvention = v.union(
  v.null(),
  v.object({
    name: v.string(),
    publicCode: v.string(),
    myBadgeCompsThisEvent: v.boolean(),
  }),
);

// Takes the code as a plain string because it arrives from a public URL; an
// unrecognized or malformed code returns null instead of throwing, as does a
// private event unless the caller is registered for it or presents the
// event's invite code.
export const getPublicTournament = query({
  args: { publicCode: v.string(), inviteCode: v.optional(v.string()) },
  returns: v.union(
    v.null(),
    v.object({
      tournament: publicTournament,
      ...eventSummaryFields,
      convention: parentConvention,
      badgeGate: v.union(
        v.null(),
        v.literal("missing"),
        v.literal("wrong_day"),
      ),
    }),
  ),
  handler: async (ctx, args) => {
    const tournament = await tournamentByPublicCode(ctx, args.publicCode);
    if (!tournament) {
      return null;
    }
    const access = await tournamentViewAccess(ctx, tournament, args.inviteCode);
    if (!access.allowed) {
      return null;
    }

    const organization = await ctx.db.get(tournament.organizationId);

    // The owning convention's summary, and — on a badge-gated child event
    // — whether registering will be refused, so the public page can show
    // "Part of {Convention}" and say up front what stands in the way
    // (registerSelf/beginEntryCheckout enforce the gate authoritatively;
    // this is the honest warning, not the gate). The summary is included
    // only for viewers who could open the convention page themselves
    // (conventionVisibleTo, getPublicConvention's rule: publicly viewable,
    // organizing team, or a badge holder) — a private or unpublished parent
    // must not leak its name and code through a public child event. The
    // gate is not: a hidden parent still refuses the viewer, so the page
    // says a badge is required without naming the convention.
    let convention: Infer<typeof parentConvention> = null;
    let badgeGate: "missing" | "wrong_day" | null = null;
    if (tournament.conventionId !== undefined) {
      const owningConvention = await ctx.db.get(tournament.conventionId);
      if (owningConvention) {
        // The viewer the access rule read, or — when it admitted the caller
        // without consulting one — resolved here, once.
        const user = access.viewer ?? (await currentUserOrNull(ctx));
        const badge = user
          ? await badgeForUser(ctx, owningConvention._id, user._id)
          : null;
        // Whether the viewer's confirmed badge comps this event (ADR 0004),
        // so a paid event's page offers free direct registration instead
        // of Checkout, and whether its pass admits the event's day, so a
        // badge-gated page can warn a wrong-day pass holder before they
        // click Register — registerSelf and beginEntryCheckout enforce both
        // authoritatively; these only pick the UI.
        const badgeAdmission = await badgeChildEventAdmission(
          ctx,
          tournament,
          badge,
        );
        badgeGate = childEventBadgeGate(
          owningConvention,
          badge,
          badgeAdmission.coversThisEvent,
        );
        if (
          await conventionVisibleTo(
            ctx,
            owningConvention,
            user?._id ?? null,
            badge,
          )
        ) {
          convention = {
            name: owningConvention.name,
            publicCode: owningConvention.publicCode,
            myBadgeCompsThisEvent: badgeAdmission.compsThisEvent,
          };
        }
      }
    }

    return {
      tournament: publicTournamentView(tournament),
      organizationName: organization?.name ?? null,
      registeredCount: tournament.confirmedRegistrationCount,
      convention,
      badgeGate,
    };
  },
});

// Resolves a public code to the tournament an organizer manages. The admin URLs
// carry the public code (not the Convex id) so organizers and players see the
// same identifier; this maps it back to the document for access-checked reads.
// Returns null for malformed or unknown codes; throws if the caller lacks
// organizer access, matching getTournamentSetup.
export const getManagedTournament = query({
  args: { publicCode: v.string() },
  returns: v.union(v.null(), v.object({ tournament: managedTournament })),
  handler: async (ctx, args) => {
    const found = await tournamentByPublicCode(ctx, args.publicCode);
    if (!found) {
      return null;
    }

    const { tournament } = await requireOrganizerAccess(ctx, found._id);
    return { tournament: project(managedTournament, tournament) };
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
      tournament: project(managedTournament, tournament),
      phases: phases.map((phase) => project(managedPhase, phase)),
      testConfig: testConfig && project(managedTestConfig, testConfig),
    };
  },
});

export const createTournament = mutation({
  args: {
    organizationId: v.id("organizations"),
    name: v.string(),
    startDate: v.number(),
    playerCapacity: v.number(),
    format: tournamentFormatValidator,
    decklistRequired: v.optional(v.boolean()),
  },
  returns: v.id("tournaments"),
  handler: async (ctx, args): Promise<Id<"tournaments">> => {
    await enforceRateLimit(ctx, "createTournament");
    const { tournamentId } = await createTournamentModel(ctx, {
      organizationId: args.organizationId,
      name: args.name,
      startDate: args.startDate,
      isTestEvent: false,
      playerCapacity: args.playerCapacity,
      format: args.format,
      decklistRequired: args.decklistRequired ?? false,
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
      playerCapacity: args.playerCapacity,
      format: args.format,
      isTestEvent: args.isTestEvent ?? false,
      decklistRequired: args.decklistRequired ?? false,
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
    playerCapacity: v.optional(v.number()),
    format: v.optional(tournamentFormatValidator),
    decklistRequired: v.optional(v.boolean()),
    registrationRequiresApproval: v.optional(v.boolean()),
    // 0 clears the fee (a free event); a positive value sets it. The refund
    // deadline pairs with the fee: null clears it, a timestamp sets it.
    entryFeeCents: v.optional(v.number()),
    refundDeadline: v.optional(v.union(v.number(), v.null())),
  },
  returns: v.id("tournaments"),
  handler: async (ctx, args) => {
    const { tournament } = await requireOrganizerAccess(ctx, args.tournamentId);
    requirePreStartEditable(tournament);

    const now = Date.now();
    const patch: Partial<Doc<"tournaments">> = { updatedAt: now };
    if (args.name !== undefined) {
      patch.name = cleanName(args.name, "Tournament name");
    }
    if (args.startDate !== undefined) {
      // Validated before the unchanged-date comparison below: NaN !== NaN, so
      // an unvalidated non-finite value would always look "changed" and reach
      // both the tournament document and the registration fan-out.
      const startDate = validStartDate(args.startDate);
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
    if (args.playerCapacity !== undefined) {
      const playerCapacity = validCapacity(args.playerCapacity);
      if (playerCapacity < tournament.confirmedRegistrationCount) {
        throw userError(
          "Player capacity cannot be lower than the confirmed registration count",
        );
      }
      patch.playerCapacity = playerCapacity;
    }
    if (args.format !== undefined) {
      patch.format = args.format;
    }
    if (args.decklistRequired !== undefined) {
      patch.decklistRequired = args.decklistRequired;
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
        if (tournament.isTestEvent) {
          throw userError("Test events cannot charge an entry fee");
        }
        requireValidEntryFee(args.entryFeeCents);
        await requirePayoutsReadyOrganization(ctx, tournament.organizationId);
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
      const effectiveStartDate = patch.startDate ?? tournament.startDate;
      if (!Number.isFinite(effectiveRefundDeadline)) {
        throw userError("Enter a valid refund deadline");
      }
      if (effectiveRefundDeadline > effectiveStartDate) {
        throw userError(
          "Refund deadline must be at or before the tournament start date",
        );
      }
    }

    await ctx.db.patch(args.tournamentId, patch);
    return args.tournamentId;
  },
});

// Continuation for updateTournamentSetup start-date changes that exceed one
// transaction's write budget. Re-reads the tournament's current startDate each
// batch so overlapping edits converge on the latest value (last writer wins);
// a tournament deleted mid-sync ends the chain.
export const continueRegistrationStartDateSync = internalMutation({
  args: { tournamentId: v.id("tournaments") },
  handler: async (ctx, args) => {
    const tournament = await ctx.db.get(args.tournamentId);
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
    if (
      tournament.lifecycle === "completed" ||
      tournament.lifecycle === "cancelled"
    ) {
      throw userError("Tournament is no longer editable");
    }
    await ctx.db.patch(tournament._id, {
      autoPublishPairings: args.autoPublishPairings,
      updatedAt: Date.now(),
    });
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
    await ctx.db.patch(args.tournamentId, {
      detailsMarkdown: validDetailsMarkdown(args.detailsMarkdown),
      updatedAt: Date.now(),
    });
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
        playerMeeting: v.optional(v.boolean()),
      }),
    ),
  },
  returns: v.array(v.id("tournamentPhases")),
  handler: async (ctx, args): Promise<Id<"tournamentPhases">[]> => {
    const { tournament } = await requireOrganizerAccess(ctx, args.tournamentId);
    requirePreStartEditable(tournament);

    const now = Date.now();
    const orderedPhaseIds = await writePhases(
      ctx,
      args.tournamentId,
      args.phases,
      now,
    );
    await ctx.db.patch(args.tournamentId, { updatedAt: now });
    return orderedPhaseIds;
  },
});

export const publishTournament = mutation({
  args: { tournamentId: v.id("tournaments") },
  returns: v.id("tournaments"),
  handler: async (ctx, args) => {
    const access = await requireOrganizerAccess(ctx, args.tournamentId);
    return await publishTournamentTransition(ctx, access);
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
    await requireOrganizerAccess(ctx, args.tournamentId);
    await ctx.db.patch(args.tournamentId, {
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
    return await cancelTournamentTransition(ctx, access);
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
    const { tournament } = await requireOrganizerAccess(ctx, args.tournamentId);
    await requireTournamentDeletable(ctx, tournament);
    // Hard deletion destroys the payment records, so a test event with
    // synthetic money is refused while any of it is unsettled
    // (model/payments.ts). A deletable real event is unpublished with no
    // entries, so it never holds an order.
    await requireEventPaymentsSettled(ctx, {
      kind: "tournament",
      event: tournament,
    });
    await ctx.db.patch(args.tournamentId, {
      lifecycle: "cancelled",
      visibility: "private",
      updatedAt: Date.now(),
    });

    // Small tournaments clear within one transaction; larger ones continue in
    // self-rescheduled batches to stay within transaction limits.
    if (await deleteTournamentOperationalDataBatch(ctx, args.tournamentId)) {
      await ctx.db.delete(args.tournamentId);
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
    if (!(await ctx.db.get(args.tournamentId))) {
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
    await ctx.db.delete(args.tournamentId);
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
