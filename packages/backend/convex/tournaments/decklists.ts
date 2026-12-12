import { v } from "convex/values";

import type { Id } from "../_generated/dataModel";
import { mutation, query } from "../_generated/server";
import type { QueryCtx } from "../_generated/server";
import schema from "../schema";
import { currentUserOrNull } from "../model/access";
import {
  getDecklist,
  submitDecklist,
  inspectDecklist,
  missingDecklists,
  setDecklistException as recordException,
} from "../model/decklists";
import { userError } from "../model/errors";
import {
  registrationForUser,
  requireRegistration,
} from "../model/registrations";
import {
  requireOrganizerAccess,
  requireTournament,
} from "../model/tournaments";
import { ensureCurrentUser } from "../model/users";
import { enforceRateLimit } from "../rateLimits";
import {
  decklistCardEntryValidator,
  decklistExceptionValidator,
} from "../validators";

const boards = {
  expectedRevision: v.number(),
  deckName: v.optional(v.string()),
  maindeck: v.array(decklistCardEntryValidator),
  sideboard: v.array(decklistCardEntryValidator),
};
const decklistView = v.object({
  registrationId: v.id("tournamentRegistrations"),
  decklist: v.union(
    schema.tables.tournamentDecklists.validator.extend({
      _id: v.id("tournamentDecklists"),
      _creationTime: v.number(),
    }),
    v.null(),
  ),
  submissionOpen: v.boolean(),
  revision: v.number(),
  deadline: v.optional(v.number()),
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
    return await submitDecklist(ctx, { tournament, registration, user }, args);
  },
});

// The caller's decklist for the tournament, with the server's verdict on
// whether submitMyDecklist would accept a (re)submission right now. Null when
// the caller is signed out or holds no confirmed entry — indistinguishable on
// purpose, matching getMyRegistration's contract. The client clock only
// informs this display. The mutation checks its own clock.
export const getMyDecklist = query({
  args: { tournamentId: v.id("tournaments"), now: v.number() },
  returns: v.union(decklistView, v.null()),
  handler: async (ctx, args) => {
    const user = await currentUserOrNull(ctx);
    if (!user) {
      return null;
    }
    const tournament = await ctx.db.get(args.tournamentId);
    if (!tournament) {
      return null;
    }
    const registration = await registrationForUser(
      ctx,
      args.tournamentId,
      user._id,
    );
    if (!registration || registration.entryStatus !== "confirmed") {
      return null;
    }
    return await getDecklist(ctx, tournament, registration, args.now);
  },
});

async function staffAccess(
  ctx: QueryCtx,
  registrationId: Id<"tournamentRegistrations">,
) {
  const registration = await requireRegistration(ctx, registrationId);
  const access = await requireOrganizerAccess(ctx, registration.tournamentId);
  return { ...access, registration };
}

export const getDecklistForRegistration = query({
  args: { registrationId: v.id("tournamentRegistrations"), now: v.number() },
  returns: decklistView.extend({
    playerName: v.optional(v.string()),
    original: v.union(
      schema.tables.tournamentDecklistOriginals.validator.extend({
        _id: v.id("tournamentDecklistOriginals"),
        _creationTime: v.number(),
      }),
      v.null(),
    ),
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
