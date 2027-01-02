import { venueChoice } from "../validators";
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
import { logConventionAuditEvent } from "../model/auditLog";
import {
  conventionSearch,
  publicWindow,
  publicConventionPage,
  conventionPage,
  publicConventions,
  organizationConventions,
} from "../model/discovery";
import {
  canViewConvention,
  retainConventionHistory,
  createConvention as createConventionModel,
  requireConventionEditable,
  requireConventionOrganizerAccess,
  requireConventionSetupEditable,
  validConventionCapacity,
  validDateRange,
} from "../model/conventions";
import { deleteConventionOperationalDataBatch } from "../model/deletion";
import { userError } from "../model/errors";
import {
  conventionInviteGrantsAccess,
  deleteConventionInvite,
} from "../model/invites";
import {
  playerFacingOrganizer,
  requirePublishable,
  requireVisibilityChange,
  visibilityOnCancel,
} from "../model/organizationReview";
import {
  eventPaymentHold,
  requireEventPaymentsSettled,
  syncOrganizationPaymentHold,
} from "../model/payments";
import { parsePublicCode } from "../model/publicCodes";
import {
  conventionHasPaidTicketType,
  listTicketTypes,
  validTicketTypeInputs,
} from "../model/ticketTypes";
import { cleanListingName, validDetailsMarkdown } from "../model/tournaments";
import { enforceRateLimit } from "../rateLimits";
import {
  conventionLifecycleValidator,
  tournamentVisibilityValidator,
} from "../validators";
import {
  managedConvention,
  publicConvention,
  eventSummaryFields,
  managedConventionView,
  publicConventionView,
} from "../model/views";
import { resizeSeats, seatsTaken } from "../model/seats";
import { setDetailsMarkdown } from "../model/eventDetails";

// The convention lifecycle surface, mirroring tournaments/lifecycle.ts:
// thin adapters over model/conventions.ts. A convention has no rounds and
// no in_progress phase (ADR 0004), so its lifecycle moves only through
// these explicit transitions — publish opens the live run ("registration"),
// complete ends it and releases the payout, cancel refunds. What is
// purchasable inside the run is each ticket type's own sale window
// (conventions/ticketTypes.ts).

export const createConvention = mutation({
  args: {
    organizationId: v.id("organizations"),
    name: v.string(),
    startDate: v.number(),
    timeZone: v.optional(v.string()),
    venue: v.optional(venueChoice),
    endDate: v.number(),
    playerCapacity: v.number(),
    isTestEvent: v.optional(v.boolean()),
  },
  returns: v.id("conventions"),
  handler: async (ctx, args): Promise<Id<"conventions">> => {
    await enforceRateLimit(ctx, "createConvention");
    return await createConventionModel(ctx, {
      organizationId: args.organizationId,
      name: args.name,
      startDate: args.startDate,
      endDate: args.endDate,
      timeZone: args.timeZone,
      venue: args.venue,
      playerCapacity: args.playerCapacity,
      isTestEvent: args.isTestEvent ?? false,
    });
  },
});

export const listPublic = query({
  args: { ...conventionSearch.fields, ...publicWindow },
  returns: publicConventionPage,
  handler: publicConventions,
});

export const listForOrganization = query({
  args: {
    ...conventionSearch.fields,
    organizationId: v.id("organizations"),
    lifecycle: v.optional(conventionLifecycleValidator),
  },
  returns: conventionPage,
  handler: async (ctx, args) => {
    await requireActiveMembership(ctx, args.organizationId);
    return await organizationConventions(ctx, args);
  },
});

// The convention a raw public-code string resolves to, or null for
// malformed or unknown codes.
async function conventionByPublicCode(ctx: QueryCtx, rawPublicCode: string) {
  const publicCode = parsePublicCode(rawPublicCode);
  if (publicCode === null) {
    return null;
  }
  return await ctx.db
    .query("conventions")
    .withIndex("by_publicCode", (q) => q.eq("publicCode", publicCode))
    .unique();
}

// The public convention page's read, mirroring getPublicTournament's access
// rules: a private convention resolves only for the organizing team, badge
// holders, and visitors carrying its live invite code (canViewConvention —
// the rule every public convention read shares). `invited` says whether a
// private convention's code was live, so the page can tell a viewer who can
// only look (staff without a badge) from one who can also register.
export const getPublicConvention = query({
  args: { publicCode: v.string(), inviteCode: v.optional(v.string()) },
  returns: v.union(
    v.null(),
    v.object({
      convention: publicConvention,
      invited: v.boolean(),
      ...eventSummaryFields,
    }),
  ),
  handler: async (ctx, args) => {
    const convention = await conventionByPublicCode(ctx, args.publicCode);
    if (
      !convention ||
      !(await canViewConvention(ctx, convention, args.inviteCode))
    ) {
      return null;
    }

    const organization = await ctx.db.get(
      "organizations",
      convention.organizationId,
    );
    // Ticket availability is returned by listPublicTicketTypes. Keep the
    // discovery projection out of the public convention document.
    return {
      convention: await publicConventionView(ctx, convention),
      invited:
        convention.visibility === "private" &&
        (await conventionInviteGrantsAccess(ctx, convention, args.inviteCode)),
      ...playerFacingOrganizer(organization),
      registeredCount: await seatsTaken(ctx, convention._id),
    };
  },
});

// Unknown and inaccessible codes both close the managed route.
export const getManagedConvention = query({
  args: { publicCode: v.string() },
  returns: v.union(
    v.null(),
    v.object({ convention: managedConvention, retainHistory: v.boolean() }),
  ),
  handler: async (ctx, args) => {
    const found = await conventionByPublicCode(ctx, args.publicCode);
    if (!found || !(await canOpenWorkspace(ctx, found.organizationId))) {
      return null;
    }
    return {
      convention: await managedConventionView(ctx, found),
      retainHistory: await retainConventionHistory(ctx, found),
    };
  },
});

export const updateConventionSetup = mutation({
  args: {
    conventionId: v.id("conventions"),
    name: v.optional(v.string()),
    startDate: v.optional(v.number()),
    timeZone: v.optional(v.string()),
    venue: v.optional(venueChoice),
    endDate: v.optional(v.number()),
    playerCapacity: v.optional(v.number()),
    badgeRequiredForChildEvents: v.optional(v.boolean()),
    registrationRequiresApproval: v.optional(v.boolean()),
    // Refund cutoff for player cancellations: null clears it (the default
    // then anchors to the start date — paidEntryRefundWindowOpen), a
    // timestamp at or before startDate sets it. Pricing is not here: it
    // lives on ticket types (conventions/ticketTypes.ts, ADR 0004).
    refundDeadline: v.optional(v.union(v.number(), v.null())),
  },
  returns: v.id("conventions"),
  handler: async (ctx, args) => {
    const { convention } = await requireConventionOrganizerAccess(
      ctx,
      args.conventionId,
    );
    requireConventionEditable(convention);

    const now = Date.now();
    const patch: Partial<Doc<"conventions">> = { updatedAt: now };
    if (args.venue !== undefined || args.timeZone !== undefined)
      Object.assign(
        patch,
        await venuePatch(ctx, convention.organizationId, args, convention),
      );
    if (
      patch.timeZone !== undefined &&
      patch.timeZone !== convention.timeZone &&
      (await ctx.db
        .query("tournaments")
        .withIndex("by_conventionId_and_startDate", (q) =>
          q.eq("conventionId", convention._id),
        )
        .first())
    )
      throw userError("A convention's time zone is fixed while it has events.");
    if (args.name !== undefined) {
      patch.name = cleanListingName(args.name, "Convention name");
    }
    if (args.startDate !== undefined || args.endDate !== undefined) {
      // The pair validates together so a one-ended edit cannot invert the
      // range. No registration fan-out here — badges carry no denormalized
      // date copy.
      const range = validDateRange(
        args.startDate ?? convention.startDate,
        args.endDate ?? convention.endDate,
      );
      // Ticket-type windows were validated against the dates in force when
      // they were written (validTicketTypeInputs); the revised range must
      // not invalidate them after the fact — a shortened convention could
      // otherwise leave passes purchasable outside its own dates.
      const ticketTypes = await listTicketTypes(ctx, args.conventionId);
      for (const ticketType of ticketTypes) {
        try {
          validTicketTypeInputs({ ...convention, ...range }, ticketType);
        } catch (error) {
          throw userError(
            `These dates conflict with the "${ticketType.name}" ticket (${
              error instanceof Error ? error.message : "invalid window"
            }) — edit that ticket type first`,
          );
        }
      }
      patch.startDate = range.startDate;
      patch.endDate = range.endDate;
    }
    if (args.playerCapacity !== undefined) {
      const playerCapacity = validConventionCapacity(args.playerCapacity);
      if (playerCapacity < (await seatsTaken(ctx, convention._id))) {
        throw userError(
          "Badge capacity cannot be lower than the confirmed badge count",
        );
      }
      patch.playerCapacity = playerCapacity;
    }
    if (args.badgeRequiredForChildEvents !== undefined) {
      // The gate is checked at child-event registration time, so flipping it
      // never revokes entries already made (an admission gate, not a
      // standing entitlement).
      patch.badgeRequiredForChildEvents = args.badgeRequiredForChildEvents;
    }
    if (args.registrationRequiresApproval !== undefined) {
      // Turning review off never admits the applications already filed. Each
      // still waits for its own decision, as on a tournament.
      patch.registrationRequiresApproval = args.registrationRequiresApproval;
    }
    if (args.refundDeadline !== undefined) {
      // A policy input, not a price snapshot: editable while the convention
      // runs (no freeze), since refund decisions read it live.
      patch.refundDeadline = args.refundDeadline ?? undefined;
    }
    const effectiveRefundDeadline =
      args.refundDeadline !== undefined
        ? patch.refundDeadline
        : convention.refundDeadline;
    if (effectiveRefundDeadline !== undefined) {
      const effectiveStartDate = patch.startDate ?? convention.startDate;
      if (!Number.isFinite(new Date(effectiveRefundDeadline).getTime())) {
        throw userError("Enter a valid refund deadline");
      }
      if (effectiveRefundDeadline > effectiveStartDate) {
        throw userError(
          "Refund deadline must be at or before the convention start date",
        );
      }
    }

    await ctx.db.patch("conventions", args.conventionId, patch);
    if (
      patch.playerCapacity !== undefined &&
      patch.playerCapacity !== convention.playerCapacity
    )
      await resizeSeats(ctx, {
        _id: convention._id,
        playerCapacity: patch.playerCapacity,
      });
    return args.conventionId;
  },
});

// Details stay editable through the whole lifecycle except cancellation,
// matching updateTournamentDetails.
export const updateConventionDetails = mutation({
  args: {
    conventionId: v.id("conventions"),
    detailsMarkdown: v.string(),
  },
  returns: v.id("conventions"),
  handler: async (ctx, args) => {
    const { convention } = await requireConventionOrganizerAccess(
      ctx,
      args.conventionId,
    );
    if (convention.lifecycle === "cancelled") {
      throw userError("Convention has been cancelled");
    }
    await setDetailsMarkdown(
      ctx,
      args.conventionId,
      validDetailsMarkdown(args.detailsMarkdown),
    );
    return args.conventionId;
  },
});

export const updateConventionVisibility = mutation({
  args: {
    conventionId: v.id("conventions"),
    visibility: tournamentVisibilityValidator,
  },
  returns: v.id("conventions"),
  handler: async (ctx, args) => {
    const { convention } = await requireConventionOrganizerAccess(
      ctx,
      args.conventionId,
    );
    await requireVisibilityChange(ctx, convention, args.visibility);
    await ctx.db.patch("conventions", args.conventionId, {
      visibility: args.visibility,
      updatedAt: Date.now(),
    });
    return args.conventionId;
  },
});

export const publishConvention = mutation({
  args: { conventionId: v.id("conventions") },
  returns: v.id("conventions"),
  handler: async (ctx, args) => {
    const { convention, user } = await requireConventionOrganizerAccess(
      ctx,
      args.conventionId,
    );
    requireConventionSetupEditable(convention);
    await requirePublishable(ctx, convention);
    await ctx.db.patch("conventions", args.conventionId, {
      lifecycle: "registration",
      updatedAt: Date.now(),
    });
    await logConventionAuditEvent(ctx, {
      conventionId: args.conventionId,
      actor: user,
      actorRole: "organizer",
      event: { type: "convention_published" },
    });
    return args.conventionId;
  },
});

// The organizer explicitly completes the convention — a convention has no
// rounds to derive completion from, and no in_progress phase to pass
// through (ADR 0004): "registration" runs until exactly this. Completion is
// the payout trigger for paid conventions, exactly as completing a
// tournament is (model/progression.ts).
export const completeConvention = mutation({
  args: { conventionId: v.id("conventions") },
  returns: v.id("conventions"),
  handler: async (ctx, args) => {
    const { convention, user } = await requireConventionOrganizerAccess(
      ctx,
      args.conventionId,
    );
    if (convention.lifecycle !== "registration") {
      throw userError("Convention cannot be completed in its current state");
    }
    await ctx.db.patch("conventions", args.conventionId, {
      lifecycle: "completed",
      updatedAt: Date.now(),
    });
    await logConventionAuditEvent(ctx, {
      conventionId: args.conventionId,
      actor: user,
      actorRole: "organizer",
      event: { type: "convention_completed" },
    });
    if (await conventionHasPaidTicketType(ctx, args.conventionId)) {
      await syncOrganizationPaymentHold(ctx, {
        kind: "convention",
        conventionId: args.conventionId,
      });
      // Sales ran until this very moment, so live checkouts may still be
      // open. Close them before the payout sweep runs: an unswept session
      // could charge after completion, and an orphaned open order would
      // block deletion forever (completed conventions cannot be cancelled
      // to sweep it).
      await ctx.scheduler.runAfter(
        0,
        internal.payments.refunds.closeOpenOrdersSweep,
        { conventionId: args.conventionId },
      );
      await ctx.scheduler.runAfter(
        0,
        internal.payments.payouts.startPayoutSweep,
        { conventionId: args.conventionId },
      );
    }
    return args.conventionId;
  },
});

// Cancels the convention. Child events are deliberately left attached and
// untouched — they are independent events that may still run; the client
// warns and lists still-active children before confirming. Badge money
// comes back through the same sweeps a cancelled tournament runs.
export const cancelConvention = mutation({
  args: { conventionId: v.id("conventions") },
  returns: v.id("conventions"),
  handler: async (ctx, args) => {
    const { convention, user } = await requireConventionOrganizerAccess(
      ctx,
      args.conventionId,
    );
    if (convention.lifecycle === "completed") {
      throw userError("Completed conventions cannot be cancelled");
    }
    if (convention.lifecycle === "cancelled") {
      throw userError("Convention is already cancelled");
    }
    // Leaving setup is what makes a link work, and a draft cancelled before
    // publication was never meant to be seen: a link prepared for it goes too.
    if (convention.lifecycle === "setup") {
      await deleteConventionInvite(ctx, args.conventionId);
    }
    await ctx.db.patch("conventions", args.conventionId, {
      lifecycle: "cancelled",
      visibility: await visibilityOnCancel(ctx, convention),
      updatedAt: Date.now(),
    });
    await logConventionAuditEvent(ctx, {
      conventionId: args.conventionId,
      actor: user,
      actorRole: "organizer",
      event: { type: "convention_cancelled" },
    });
    if (await conventionHasPaidTicketType(ctx, args.conventionId)) {
      await syncOrganizationPaymentHold(ctx, {
        kind: "convention",
        conventionId: args.conventionId,
      });
      await ctx.scheduler.runAfter(
        0,
        internal.payments.refunds.closeOpenOrdersSweep,
        { conventionId: args.conventionId },
      );
      await ctx.scheduler.runAfter(
        0,
        internal.payments.refunds.cancelEventPaymentsSweep,
        { conventionId: args.conventionId },
      );
    }
    return args.conventionId;
  },
});

// Only test conventions and those without admission history can be
// deleted. Children survive as standalone tournaments.
export const deleteConvention = mutation({
  args: { conventionId: v.id("conventions") },
  returns: v.id("conventions"),
  handler: async (ctx, args) => {
    const { convention } = await requireConventionOrganizerAccess(
      ctx,
      args.conventionId,
    );
    if (await retainConventionHistory(ctx, convention))
      throw userError(
        "Conventions with badge history cannot be deleted. The roster and journal are retained.",
      );
    await requireEventPaymentsSettled(ctx, {
      kind: "convention",
      event: convention,
    });
    await ctx.db.patch("conventions", args.conventionId, {
      // A completed event is already closed. Keep that fact through every
      // batch so late refunds cannot turn retained fees into cancellation debt.
      lifecycle:
        convention.lifecycle === "completed" ? "completed" : "cancelled",
      visibility: "private",
      updatedAt: Date.now(),
    });

    if (await deleteConventionOperationalDataBatch(ctx, args.conventionId)) {
      await ctx.db.delete("conventions", args.conventionId);
    } else {
      await ctx.scheduler.runAfter(
        0,
        internal.conventions.lifecycle.continueDeleteConvention,
        { conventionId: args.conventionId },
      );
    }
    return args.conventionId;
  },
});

export const continueDeleteConvention = internalMutation({
  args: { conventionId: v.id("conventions") },
  handler: async (ctx, args) => {
    const convention = await ctx.db.get("conventions", args.conventionId);
    if (!convention || (await retainConventionHistory(ctx, convention))) {
      return null;
    }
    // Leave the remaining records for recovery if a webhook adds a hold.
    if (await eventPaymentHold(ctx, args.conventionId)) {
      return null;
    }
    if (!(await deleteConventionOperationalDataBatch(ctx, args.conventionId))) {
      await ctx.scheduler.runAfter(
        0,
        internal.conventions.lifecycle.continueDeleteConvention,
        args,
      );
      return null;
    }
    await ctx.db.delete("conventions", args.conventionId);
    return null;
  },
});
