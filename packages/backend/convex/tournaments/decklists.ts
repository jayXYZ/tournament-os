import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { v } from "convex/values";

import type { Id } from "../_generated/dataModel";
import { internalMutation, mutation, query } from "../_generated/server";
import type { QueryCtx } from "../_generated/server";
import { currentUserOrNull } from "../model/access";
import {
  decklistStatusView,
  getDecklist,
  reusableDecklist,
  previousDecklist,
  previousDecklists,
  submittedDecklist,
  originalDecklist,
  submitDecklist,
  inspectDecklist,
  missingDecklists,
  reviewDecklists,
  recheckActive as recheckActiveEvents,
  recheckLists as recheckEventLists,
  setDecklistException as recordException,
} from "../model/decklists";
import {
  deckCheckPairing,
  deckCheckView,
  getDeckCheck,
} from "../model/deckChecks";
import { userError } from "../model/errors";
import {
  registrationForUser,
  requireRegistration,
} from "../model/registrations";
import {
  requireCompetition,
  requireOrganizerAccess,
  requireTournament,
} from "../model/tournaments";
import { ensureCurrentUser } from "../model/users";
import { enforceRateLimit } from "../rateLimits";
import {
  decklistCardEntryValidator,
  decklistCheck,
  decklistStatus,
  tournamentFormatValidator,
  decklistExceptionValidator,
  onDemandHoursValidator,
} from "../validators";

const boards = {
  expectedRevision: v.number(),
  deckName: v.optional(v.string()),
  maindeck: v.array(decklistCardEntryValidator),
  sideboard: v.array(decklistCardEntryValidator),
  companion: v.optional(v.string()),
};
const decklistView = v.object({
  format: tournamentFormatValidator,
  enforceDecklistLegality: v.boolean(),
  dataVersion: v.string(),
  check: v.union(decklistCheck, v.null()),
  registrationId: v.id("tournamentRegistrations"),
  decklist: v.union(submittedDecklist, v.null()),
  submissionOpen: v.boolean(),
  revision: v.number(),
  deadline: v.optional(v.number()),
  timeZone: v.string(),
  exception: v.optional(decklistExceptionValidator),
});

// Creates or wholly replaces the caller's decklist for the tournament. The
// client sends parsed entries (plus, when the list came from a paste, the
// original text); the server re-validates and canonicalizes them — merged
// duplicates, trimmed names, integer quantities — so the stored form never
// depends on client behavior.
export const submitMyDecklist = mutation({
  args: {
    tournamentId: v.id("tournaments"),
    ...boards,
    // Bind queued saves to the editor that initiated them across account changes.
    expectedRegistrationId: v.optional(v.id("tournamentRegistrations")),
    rawText: v.optional(v.string()),
  },
  returns: v.id("tournamentDecklists"),
  handler: async (ctx, args): Promise<Id<"tournamentDecklists">> => {
    await enforceRateLimit(ctx, "submitDecklist");
    const user = await ensureCurrentUser(ctx);
    const tournament = await requireTournament(ctx, args.tournamentId);
    const registration = await registrationForUser(
      ctx,
      args.tournamentId,
      user._id,
    );
    if (!registration) {
      throw userError("You are not registered for this tournament");
    }
    requireCompetition(tournament);
    if (
      args.expectedRegistrationId &&
      args.expectedRegistrationId !== registration._id
    ) {
      throw userError("Registration changed. Reopen your decklist.");
    }
    return await submitDecklist(ctx, { tournament, registration, user }, args);
  },
});

async function myConfirmedEntry(
  ctx: QueryCtx,
  tournamentId: Id<"tournaments">,
) {
  const user = await currentUserOrNull(ctx);
  if (!user) {
    return null;
  }
  const tournament = await ctx.db.get("tournaments", tournamentId);
  if (!tournament || tournament.format === "registration only") {
    return null;
  }
  const registration = await registrationForUser(ctx, tournamentId, user._id);
  return registration?.entryStatus === "confirmed"
    ? { tournament, registration }
    : null;
}

// The caller's decklist for the tournament, with the server's verdict on
// whether submitMyDecklist would accept a (re)submission right now. Null when
// the caller is signed out or holds no confirmed entry — indistinguishable on
// purpose, matching getMyRegistration's contract. The client clock only
// informs this display. The mutation checks its own clock.
export const getMyDecklist = query({
  args: { tournamentId: v.id("tournaments"), now: v.number() },
  returns: v.union(decklistView, v.null()),
  handler: async (ctx, args) => {
    const entry = await myConfirmedEntry(ctx, args.tournamentId);
    return (
      entry &&
      (await getDecklist(ctx, entry.tournament, entry.registration, args.now))
    );
  },
});

// The player controller's lighter read. Same audience as getMyDecklist.
export const getMyDecklistStatus = query({
  args: { tournamentId: v.id("tournaments") },
  returns: v.union(
    decklistView
      .pick(
        "registrationId",
        "submissionOpen",
        "deadline",
        "timeZone",
        "exception",
      )
      .extend({
        decklist: v.union(
          submittedDecklist
            .pick("deckName", "corrected")
            .extend({ mainCount: v.number(), sideCount: v.number() }),
          v.null(),
        ),
      }),
    v.null(),
  ),
  handler: async (ctx, args) => {
    const entry = await myConfirmedEntry(ctx, args.tournamentId);
    return (
      entry &&
      (await decklistStatusView(ctx, entry.tournament, entry.registration))
    );
  },
});

export const listMyPreviousDecklists = query({
  args: {
    destinationId: v.id("tournamentRegistrations"),
    now: v.number(),
    paginationOpts: paginationOptsValidator,
  },
  returns: paginationResultValidator(
    v.object({
      registrationId: v.id("tournamentRegistrations"),
      deckName: v.optional(v.string()),
      tournamentName: v.string(),
      format: tournamentFormatValidator,
      startDate: v.number(),
      // Set for an on-demand event that never started, so has no start time.
      onDemandHours: v.optional(onDemandHoursValidator),
      timeZone: v.string(),
    }),
  ),
  handler: (ctx, args) =>
    previousDecklists(ctx, args.destinationId, args.now, args.paginationOpts),
});

export const getMyPreviousDecklist = query({
  args: {
    destinationId: v.id("tournamentRegistrations"),
    now: v.number(),
    sourceId: v.id("tournamentRegistrations"),
  },
  returns: v.union(reusableDecklist, v.null()),
  handler: (ctx, args) =>
    previousDecklist(ctx, args.destinationId, args.now, args.sourceId),
});

async function staffAccess(
  ctx: QueryCtx,
  registrationId: Id<"tournamentRegistrations">,
) {
  const registration = await requireRegistration(ctx, registrationId);
  const access = await requireOrganizerAccess(ctx, registration.tournamentId);
  requireCompetition(access.tournament);
  return { ...access, registration };
}

export const getDecklistForRegistration = query({
  args: { registrationId: v.id("tournamentRegistrations"), now: v.number() },
  returns: decklistView.extend({
    playerName: v.optional(v.string()),
    original: v.union(originalDecklist, v.null()),
    correctionReason: v.optional(v.string()),
    staffEditable: v.boolean(),
    isGuest: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const { tournament, registration } = await staffAccess(
      ctx,
      args.registrationId,
    );
    return await inspectDecklist(ctx, tournament, registration, args.now);
  },
});

export const listMissingDecklists = query({
  args: { tournamentId: v.id("tournaments") },
  returns: v.array(
    v.object({
      registrationId: v.id("tournamentRegistrations"),
      playerName: v.optional(v.string()),
    }),
  ),
  handler: async (ctx, args) => {
    const { tournament } = await requireOrganizerAccess(ctx, args.tournamentId);
    requireCompetition(tournament);
    return await missingDecklists(ctx, tournament);
  },
});

export const setDecklistException = mutation({
  args: {
    registrationId: v.id("tournamentRegistrations"),
    expectedRevision: v.number(),
    exception: v.union(decklistExceptionValidator, v.null()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const access = await staffAccess(ctx, args.registrationId);
    await recordException(ctx, access, args);
    return null;
  },
});

export const correctDecklist = mutation({
  args: {
    registrationId: v.id("tournamentRegistrations"),
    ...boards,
    reason: v.string(),
  },
  returns: v.id("tournamentDecklists"),
  handler: async (ctx, args) => {
    const access = await staffAccess(ctx, args.registrationId);
    return await submitDecklist(ctx, access, args, { reason: args.reason });
  },
});

export const listDecklistsForReview = query({
  args: {
    tournamentId: v.id("tournaments"),
    // Display clock only. The mutation checks its own clock.
    now: v.number(),
    paginationOpts: paginationOptsValidator,
  },
  returns: paginationResultValidator(
    v.object({
      registrationId: v.id("tournamentRegistrations"),
      playerName: v.optional(v.string()),
      status: decklistStatus,
      acceptedStatus: decklistStatus,
      companion: v.optional(v.string()),
    }),
  ),
  handler: async (ctx, args) => {
    const { tournament } = await requireOrganizerAccess(ctx, args.tournamentId);
    requireCompetition(tournament);
    return await reviewDecklists(
      ctx,
      tournament,
      args.paginationOpts,
      args.now,
    );
  },
});

export const recheckLists = internalMutation({
  args: {
    tournamentId: v.id("tournaments"),
    recheck: v.number(),
    cursor: v.union(v.string(), v.null()),
    small: v.optional(v.boolean()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await recheckEventLists(ctx, args);
    return null;
  },
});

export const recheckActive = internalMutation({
  args: {
    lifecycle: v.union(v.literal("upcoming"), v.literal("in_progress")),
    cursor: v.union(v.string(), v.null()),
    generation: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await recheckActiveEvents(ctx, args);
    return null;
  },
});

export const getTableDeckCheck = query({
  // A new observation requires a fresh authorized result, even if Convex
  // still has boards cached from before a disconnect.
  args: deckCheckPairing.extend({ observation: v.optional(v.string()) }).fields,
  returns: v.union(deckCheckView, v.null()),
  handler: async (ctx, args) => await getDeckCheck(ctx, args),
});
