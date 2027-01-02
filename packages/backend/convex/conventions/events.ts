import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { v } from "convex/values";

import type { Id, Doc } from "../_generated/dataModel";
import { mutation, query, type QueryCtx } from "../_generated/server";
import {
  attachTournamentToConvention,
  canViewConvention,
  detachTournamentFromConvention,
  requireConvention,
  requireConventionOrganizerAccess,
} from "../model/conventions";
import {
  createTournament as createTournamentModel,
  isPubliclyViewable,
  requireTournament,
} from "../model/tournaments";
import {
  conventionOnDemand,
  pageOptions,
  pageReads,
  publicListing,
  publicTournamentPage,
} from "../model/discovery";
import { userError } from "../model/errors";
import { playerFacingOrganizer } from "../model/organizationReview";
import { enforceRateLimit } from "../rateLimits";
import { tournamentCreationArgs } from "../validators";
import {
  managedTournament,
  managedTournamentView,
  project,
} from "../model/views";

const childEvent = managedTournament
  .omit("confirmedRegistrationCount")
  .extend({ registeredCount: v.number() });
async function childEventView(ctx: QueryCtx, tournament: Doc<"tournaments">) {
  const { confirmedRegistrationCount: registeredCount, ...event } =
    await managedTournamentView(ctx, tournament);
  return { ...event, registeredCount };
}

// The parent-child surface: which tournaments a convention holds, and the
// attach/detach/create verbs that change it. The rules live in
// model/conventions.ts; a tournament belongs to zero or one convention and
// conventions never nest (schema.ts).

// The organizer's child-event list: attached tournaments in schedule order,
// paginated — a convention can hold more events than any fixed cap.
export const listChildEvents = query({
  args: {
    conventionId: v.id("conventions"),
    paginationOpts: paginationOptsValidator,
  },
  returns: paginationResultValidator(childEvent),
  handler: async (ctx, args) => {
    await requireConventionOrganizerAccess(ctx, args.conventionId);
    const result = await ctx.db
      .query("tournaments")
      .withIndex("by_conventionId_and_startDate", (q) =>
        q.eq("conventionId", args.conventionId),
      )
      .order("asc")
      .paginate(pageOptions(args, 50));
    return {
      ...result,
      page: await Promise.all(
        result.page.map((tournament) => childEventView(ctx, tournament)),
      ),
    };
  },
});

// The public convention page's child-event list: attached tournaments the
// viewer could open themselves, paginated like the organizer list. Direct
// tournament URLs and standalone discovery stay untouched — this is one
// more way in, not the only one. Follows the convention page's own access
// rule (canViewConvention), so the organizing team, badge holders, and
// invite-link visitors get the child-event list on a private convention. The
// convention's invite opens no child of its own: non-public children are
// filtered from each page after the read, so a page may come back short;
// the cursor still advances.
export const listPublicChildEvents = query({
  args: {
    conventionId: v.id("conventions"),
    inviteCode: v.optional(v.string()),
    paginationOpts: paginationOptsValidator,
  },
  returns: publicTournamentPage,
  handler: async (ctx, args) => {
    const convention = await requireConvention(ctx, args.conventionId);
    if (!(await canViewConvention(ctx, convention, args.inviteCode))) {
      return { page: [], isDone: true, continueCursor: "" };
    }
    const result = await ctx.db
      .query("tournaments")
      .withIndex("by_conventionId_and_startDate", (q) =>
        q.eq("conventionId", args.conventionId),
      )
      .order("asc")
      .paginate(pageOptions(args, 50));
    const { organizationName } = playerFacingOrganizer(
      await ctx.db.get("organizations", convention.organizationId),
    );
    const read = pageReads(ctx);
    return {
      ...result,
      page: await Promise.all(
        result.page
          .filter(
            (tournament) =>
              isPubliclyViewable(tournament) && !tournament.formingFrom,
          )
          .map((tournament) =>
            publicListing(ctx, read, tournament, organizationName),
          ),
      ),
    };
  },
});

// The same page's on-demand events still to come, which belong at the top of
// the list however late their last start is.
export const listPublicOnDemandEvents = query({
  args: {
    conventionId: v.id("conventions"),
    inviteCode: v.optional(v.string()),
    now: v.number(),
  },
  returns: v.array(publicTournamentPage.fields.page.element),
  handler: async (ctx, args) => {
    const convention = await requireConvention(ctx, args.conventionId);
    if (!(await canViewConvention(ctx, convention, args.inviteCode))) return [];
    const { organizationName } = playerFacingOrganizer(
      await ctx.db.get("organizations", convention.organizationId),
    );
    const events = await conventionOnDemand(ctx, convention._id, args.now);
    const read = pageReads(ctx);
    return await Promise.all(
      events
        .filter((tournament) => isPubliclyViewable(tournament))
        .map((tournament) =>
          publicListing(ctx, read, tournament, organizationName),
        ),
    );
  },
});

// The overview page's stat: how many events the convention holds, capped
// honestly ("200+") — one integer over the wire instead of a 200-row live
// page subscribed just to be counted.
export const countChildEvents = query({
  args: { conventionId: v.id("conventions") },
  returns: v.object({ count: v.number(), hasMore: v.boolean() }),
  handler: async (ctx, args) => {
    await requireConventionOrganizerAccess(ctx, args.conventionId);
    const rows = await ctx.db
      .query("tournaments")
      .withIndex("by_conventionId_and_startDate", (q) =>
        q.eq("conventionId", args.conventionId),
      )
      .take(201);
    return { count: Math.min(rows.length, 200), hasMore: rows.length > 200 };
  },
});

const attachable = managedTournament.pick(
  "_id",
  "name",
  "venue",
  "startDate",
  "timeZone",
  "onDemand",
  "lifecycle",
);

// The organization's tournaments an attach dialog can offer: unattached,
// not started, in the convention's time zone, newest start first. The
// conventionId filter is in memory
// over a bounded read — no index can express "field absent".
export const listAttachableTournaments = query({
  args: { conventionId: v.id("conventions") },
  returns: v.array(attachable),
  handler: async (ctx, args) => {
    const { convention } = await requireConventionOrganizerAccess(
      ctx,
      args.conventionId,
    );
    const rows = (
      await Promise.all(
        (["setup", "upcoming"] as const).map((lifecycle) =>
          ctx.db
            .query("tournaments")
            .withIndex("by_organizationId_and_lifecycle_and_startDate", (q) =>
              q
                .eq("organizationId", convention.organizationId)
                .eq("lifecycle", lifecycle),
            )
            .order("desc")
            .take(100),
        ),
      )
    ).flat();
    rows.sort((left, right) => right.startDate - left.startDate);
    return rows
      .filter(
        (tournament) =>
          tournament.conventionId === undefined &&
          tournament.timeZone === convention.timeZone &&
          tournament.format !== "registration only",
      )
      .map((tournament) => project(attachable, tournament));
  },
});

export const attachTournament = mutation({
  args: {
    conventionId: v.id("conventions"),
    tournamentId: v.id("tournaments"),
  },
  returns: v.id("tournaments"),
  handler: async (ctx, args) => {
    const { convention, user } = await requireConventionOrganizerAccess(
      ctx,
      args.conventionId,
    );
    const tournament = await requireTournament(ctx, args.tournamentId);
    await attachTournamentToConvention(ctx, {
      convention,
      tournament,
      actor: user,
    });
    return args.tournamentId;
  },
});

export const detachTournament = mutation({
  args: {
    conventionId: v.id("conventions"),
    tournamentId: v.id("tournaments"),
  },
  returns: v.id("tournaments"),
  handler: async (ctx, args) => {
    const { convention, user } = await requireConventionOrganizerAccess(
      ctx,
      args.conventionId,
    );
    const tournament = await requireTournament(ctx, args.tournamentId);
    await detachTournamentFromConvention(ctx, {
      convention,
      tournament,
      actor: user,
    });
    return args.tournamentId;
  },
});

// Creates a child tournament directly under the convention: the same create
// path as createTournamentWithPhases, then the attach verb (with its audit
// line) links it. Test children follow the convention's own flag so a test
// convention never mints real events.
export const createTournamentForConvention = mutation({
  args: {
    conventionId: v.id("conventions"),
    ...tournamentCreationArgs,
  },
  returns: v.id("tournaments"),
  handler: async (ctx, args): Promise<Id<"tournaments">> => {
    await enforceRateLimit(ctx, "createTournament");
    const { convention, user } = await requireConventionOrganizerAccess(
      ctx,
      args.conventionId,
    );
    // The zone the organizer entered the start in. A stale one would save a
    // different local time than they reviewed.
    if (args.timeZone !== undefined && args.timeZone !== convention.timeZone)
      throw userError(
        `Convention events use the convention's time zone, ${convention.timeZone}. Check the start time and try again.`,
      );
    const { tournamentId } = await createTournamentModel(ctx, {
      organizationId: convention.organizationId,
      name: args.name,
      startDate:
        args.startDate ?? (args.onDemand ? undefined : convention.startDate),
      onDemand: args.onDemand,
      repeats: args.repeats,
      registrationClosesAt: args.registrationClosesAt,
      // A saved venue brings its own zone, which attaching checks.
      timeZone:
        typeof args.venue === "string" ? undefined : convention.timeZone,
      venue: args.venue === undefined ? convention.venueId : args.venue,
      playerCapacity: args.playerCapacity,
      format: args.format,
      isTestEvent: convention.isTestEvent,
      decklistRequired: args.decklistRequired ?? false,
      enforceDecklistLegality: args.enforceDecklistLegality,
      phases: args.phases,
    });
    const tournament = await requireTournament(ctx, tournamentId);
    await attachTournamentToConvention(ctx, {
      convention,
      tournament,
      actor: user,
    });
    return tournamentId;
  },
});
