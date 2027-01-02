import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { venueAddress } from "./validators";
import { v } from "convex/values";

import type { Id } from "./_generated/dataModel";
import { internalMutation, mutation, query } from "./_generated/server";
import { requireIdentity } from "./auth";
import { requireCurrentUser } from "./model/access";
import { DATABASE_IO_BATCH_SIZE, mapAsyncInBatches } from "./model/batching";
import { clampPageSize } from "./model/pagination";
import {
  MAX_PROFILE_RESULTS_PAGE_SIZE,
  PROFILE_RESULTS_RAW_READ_BUDGET,
  canViewHistory,
  decodeProfileResultsCursor,
  encodeProfileResultsCursor,
  profileStanding,
  matchLogForRegistration,
  profileReader,
  qualifyingCompletedTournament,
  resolvePublicPlayer,
  takeConfirmedRegistrationsAfter,
} from "./model/playerResults";
import {
  anyGuestForEmail,
  continueGuestClaimWalk as continueGuestClaimWalkModel,
  participantForUser,
} from "./model/participants";
import { publicPlayerName } from "./model/publicResults";
import { registrationForUser } from "./model/registrations";
import {
  claimEmail,
  needsPlayerNames as needsPlayerNamesModel,
  signInCurrentUser,
  signInDue as signInDueModel,
  savePlayerNames as savePlayerNamesModel,
  userByTokenIdentifier,
} from "./model/users";
import { enforceRateLimit } from "./rateLimits";
import {
  playerNamesValidator,
  tournamentFormatValidator,
  tournamentParticipationStatusValidator,
  userProfileVisibilityValidator,
} from "./validators";
import { project, publicHistoryRow, storedDoc } from "./model/views";

const myProfile = storedDoc("users").pick(
  "_id",
  "name",
  "avatarUrl",
  "email",
  "publicCode",
  "profileVisibility",
  "historyVisibility",
  "playerNames",
);

export const me = query({
  args: {},
  returns: v.union(myProfile, v.null()),
  handler: async (ctx) => {
    const identity = await requireIdentity(ctx);
    const user = await userByTokenIdentifier(ctx, identity.tokenIdentifier);
    return user && project(myProfile, user);
  },
});

export const upsertMe = mutation({
  args: {},
  returns: v.id("users"),
  handler: async (ctx): Promise<Id<"users">> => {
    await enforceRateLimit(ctx, "upsertMe");
    const user = await signInCurrentUser(ctx);
    return user._id;
  },
});

// Whether a Guest carrying the viewer's verified email exists — one the
// sign-in's Claim (CONTEXT.md "Claim") has not merged yet, or leaves whole.
// The apps' sign-in subscribes to it (@paper-pairings/core useEnsureUserRow)
// and runs upsertMe again when the answer turns true, so an organizer
// enrolling the viewer while their app is open is claimed as the enrollment
// lands rather than at the next page load — no polling, and no write while
// there is nothing to claim. Keyed by the identity's email exactly as the
// Claim is (one bounded index read), and false, never an error, for a
// viewer Convex has not verified or whose identity carries no email: each
// app's root subscribes to this, and must not fall over on it.
export const hasUnclaimedGuest = query({
  args: {},
  returns: v.boolean(),
  handler: async (ctx) => {
    const email = claimEmail(await ctx.auth.getUserIdentity());
    if (email === undefined) {
      return false;
    }
    return await anyGuestForEmail(ctx, email);
  },
});

// Whether the sign-in has anything else to do: no account yet, a provider
// change to store, an invitation to accept or an email to take over. Read with
// hasUnclaimedGuest by the same root hook, so a page load whose account is
// already in order writes nothing. Null when there is nothing, else a key for
// what is due, which the hook signs in for once. Null rather than an error
// while Convex has not verified the viewer.
export const signInDue = query({
  args: {},
  returns: v.union(v.string(), v.null()),
  handler: async (ctx) => await signInDueModel(ctx),
});

// Whether the apps should open account setup for the viewer. Each app's root
// subscribes to this, so it answers false rather than throwing for a viewer
// Convex has not verified.
export const needsPlayerNames = query({
  args: {},
  returns: v.boolean(),
  handler: async (ctx) => await needsPlayerNamesModel(ctx),
});

export const savePlayerNames = mutation({
  args: playerNamesValidator.fields,
  returns: v.id("users"),
  handler: async (ctx, args): Promise<Id<"users">> => {
    await enforceRateLimit(ctx, "savePlayerNames");
    return await savePlayerNamesModel(ctx, args);
  },
});

export const updateMyProfileSettings = mutation({
  args: {
    profileVisibility: v.optional(userProfileVisibilityValidator),
    historyVisibility: v.optional(userProfileVisibilityValidator),
  },
  returns: v.id("users"),
  handler: async (ctx, args) => {
    await enforceRateLimit(ctx, "updateProfileSettings");
    const user = await requireCurrentUser(ctx);
    await ctx.db.patch("users", user._id, {
      ...(args.profileVisibility !== undefined
        ? { profileVisibility: args.profileVisibility }
        : {}),
      ...(args.historyVisibility !== undefined
        ? { historyVisibility: args.historyVisibility }
        : {}),
      updatedAt: Date.now(),
    });
    return user._id;
  },
});

// Resolves a player's public code (from a profile URL) to the fields that are
// safe to show publicly. Takes the code as a string because it arrives from the
// URL; unknown or malformed codes return null instead of throwing, as do
// private profiles viewed by anyone but their owner (indistinguishable by
// design — see resolvePublicPlayer). Email and the Convex id are intentionally
// omitted. Owners always resolve their own profile; profileHidden tells the UI
// to explain that nobody else can see it.
export const getPublicPlayer = query({
  args: { publicCode: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      publicCode: v.number(),
      name: v.string(),
      avatarUrl: v.union(v.string(), v.null()),
      isOwner: v.boolean(),
      profileHidden: v.boolean(),
      historyVisible: v.boolean(),
      historyHidden: v.boolean(),
    }),
  ),
  handler: async (ctx, args) => {
    const resolved = await resolvePublicPlayer(ctx, args.publicCode);
    if (!resolved) {
      return null;
    }
    const { user, isOwner } = resolved;

    return {
      publicCode: user.publicCode,
      name: publicPlayerName(user.name) ?? "Player",
      avatarUrl: user.avatarUrl ?? null,
      isOwner,
      profileHidden: user.profileVisibility === "private",
      // historyVisible is viewer-relative (owners always see their own
      // history); historyHidden reports the underlying setting so the owner's
      // page can explain that others can't see it. For non-owners the two are
      // simply inverses, so this reveals nothing new.
      historyVisible: canViewHistory(resolved),
      historyHidden: user.historyVisibility === "private",
    };
  },
});

const profileEvent = v.object({
  tournamentId: v.id("tournaments"),
  tournamentPublicCode: v.string(),
  tournamentName: v.string(),
  startDate: v.number(),
  timeZone: v.string(),
  venue: v.optional(venueAddress),
  format: tournamentFormatValidator,
});

// Past tournament results for a profile page. Rows the viewer can't see
// (in-progress events, test events, private/unlisted tournaments without
// their own access — see qualifyingCompletedTournament, whose rules this
// query never bends) are topped up SERVER-SIDE: the handler seeks the
// registrations index itself, skipping hidden rows until the page is full,
// the index is exhausted, or PROFILE_RESULTS_RAW_READ_BUDGET raw rows have
// been examined. The paging contract callers get:
//   - a non-empty page: up to numItems visible results, newest first;
//   - an empty page with isDone: true — the history is truly exhausted;
//   - an empty page with isDone: false — ONLY when the read budget ran out
//     inside an all-hidden stretch; continueCursor has then advanced past
//     every examined row, so simply loading more always makes budget-sized
//     progress and terminates (see TournamentHistory in user-public-page.tsx).
// Convex permits one .paginate() per query, so the top-up loop uses an
// explicit cursor instead of the native paginate cursor: the last examined
// index position, AEAD-encrypted server-side (see
// encodeProfileResultsCursor) because that position is often a row the
// viewer is not allowed to see — native cursors get the same opacity from
// the backend's own cursor encryption, and this one must not do worse.
// Trade-off: no query journal, so reactive re-runs don't pin loaded
// page boundaries — a row completing mid-session can transiently vanish or
// duplicate at a boundary until pagination resets. Completed-tournament
// history churns rarely, and in exchange every consumer (web today, native
// next) gets "empty means done" without client-side compensation loops.
// Malformed cursors throw the InvalidCursor handshake usePaginatedQuery
// answers by resetting.
export const getPublicPlayerResults = query({
  args: {
    publicCode: v.string(),
    paginationOpts: paginationOptsValidator,
  },
  returns: paginationResultValidator(
    v.union(
      profileEvent.extend({
        registrationStatus: v.null(),
        matchesVisible: v.boolean(),
        standingsPending: v.optional(v.literal(true)),
      }),
      profileEvent.extend({
        matchesVisible: v.boolean(),
        registrationStatus: tournamentParticipationStatusValidator,
        provisionalRound: v.optional(v.number()),
        finalRank: v.union(v.number(), v.null()),
        matchPoints: v.number(),
        matchWins: v.number(),
        matchLosses: v.number(),
        matchDraws: v.number(),
      }),
    ),
  ),
  handler: async (ctx, args) => {
    const resolved = await resolvePublicPlayer(ctx, args.publicCode);
    if (!resolved || !canViewHistory(resolved)) {
      return {
        page: [],
        isDone: true,
        continueCursor: "",
      };
    }
    const { user, viewer } = resolved;

    const numItems = clampPageSize(
      args.paginationOpts.numItems,
      MAX_PROFILE_RESULTS_PAGE_SIZE,
    );
    let position =
      args.paginationOpts.cursor === null
        ? null
        : await decodeProfileResultsCursor(args.paginationOpts.cursor);

    // Registrations belong to the player's participant identity (ADR 0002);
    // a user without one has never held a registration. Checked after cursor
    // decoding so a malformed cursor still gets the InvalidCursor handshake.
    const participant = await participantForUser(ctx, user._id);
    if (!participant) {
      return {
        page: [],
        isDone: true,
        continueCursor: "",
      };
    }

    const reader = profileReader(viewer);
    const results = [];
    let rowsExamined = 0;
    let exhausted = false;
    // Batches start at the requested page size (the common case: everything
    // visible, one batch) and double after each miss so a hidden stretch
    // costs O(log budget) index seeks rather than one per page-sized bite.
    let batchSize = numItems;

    while (
      results.length < numItems &&
      rowsExamined < PROFILE_RESULTS_RAW_READ_BUDGET &&
      !exhausted
    ) {
      const limit = Math.min(
        batchSize,
        PROFILE_RESULTS_RAW_READ_BUDGET - rowsExamined,
      );
      const batch = await takeConfirmedRegistrationsAfter(
        ctx,
        participant._id,
        position,
        limit,
      );
      // The visibility gate runs over the whole fetched batch concurrently:
      // per-row verdicts are independent, and concurrent misses on one
      // organization share a single membership read through the
      // shared profile reader. Verdicts are consumed strictly in
      // index order below, so page contents, cursor placement, and budget
      // accounting match the previous row-at-a-time walk exactly; the only
      // extra work is gate reads for a batch tail past the fill point, which
      // never influences the returned page, cursor, or isDone.
      const verdicts = await mapAsyncInBatches(
        batch,
        DATABASE_IO_BATCH_SIZE,
        (registration) =>
          qualifyingCompletedTournament(ctx, registration, reader),
      );

      const pageRows = [];
      let consumed = 0;
      for (let index = 0; index < batch.length; index += 1) {
        consumed = index + 1;
        const result = verdicts[index];
        if (!result) {
          continue;
        }
        pageRows.push({ registration: batch[index], ...result });
        if (results.length + pageRows.length >= numItems) {
          // Position sits on the last row consumed onto the page; the
          // unconsumed tail of this batch is re-read by the next page rather
          // than skipped.
          break;
        }
      }
      rowsExamined += consumed;
      if (consumed > 0) {
        const lastConsumed = batch[consumed - 1];
        position = {
          startDate: lastConsumed.tournamentStartDate,
          creationTime: lastConsumed._creationTime,
        };
      }

      // Enrichment runs concurrently but only for rows that actually landed
      // on the page — the fill decision above is already final, so hidden
      // rows and the unconsumed tail never cost a standings walk.
      results.push(
        ...(await mapAsyncInBatches(
          pageRows,
          DATABASE_IO_BATCH_SIZE,
          async ({ registration, tournament, audience }) => {
            const event = {
              tournamentId: tournament._id,
              tournamentPublicCode: tournament.publicCode,
              tournamentName: tournament.name,
              startDate: tournament.startDate,
              timeZone: tournament.timeZone,
              venue: tournament.venue,
              format: tournament.format,
            };
            if (!audience.standings) {
              return {
                ...event,
                registrationStatus: null,
                matchesVisible: true as const,
              };
            }
            const standing = await profileStanding(
              ctx,
              tournament,
              registration._id,
            );
            if (tournament.reviewStandings && !standing)
              return {
                ...event,
                registrationStatus: null,
                matchesVisible: audience.pairings,
                standingsPending: true as const,
              };
            return {
              ...event,
              matchesVisible: audience.pairings,
              ...(standing?.provisionalRound && {
                provisionalRound: standing.provisionalRound,
              }),
              registrationStatus:
                standing?.registrationStatus ??
                registration.participationStatus ??
                "active",
              finalRank: standing?.rank ?? null,
              matchPoints: standing?.matchPoints ?? 0,
              matchWins: standing?.matchWins ?? 0,
              matchLosses: standing?.matchLosses ?? 0,
              matchDraws: standing?.matchDraws ?? 0,
            };
          },
        )),
      );

      // Reaching here without a full page means the whole batch was
      // processed, so a short batch proves the index holds nothing further.
      if (results.length < numItems && batch.length < limit) {
        exhausted = true;
      }
      batchSize = Math.min(batchSize * 2, PROFILE_RESULTS_RAW_READ_BUDGET);
    }

    return {
      page: results,
      isDone: exhausted,
      continueCursor:
        position === null ? "" : await encodeProfileResultsCursor(position),
    };
  },
});

// Per-round match log for one tournament on a profile page, loaded when the
// viewer expands that tournament's card. Re-runs the full privacy gate rather
// than trusting that the client obtained the tournamentId from
// getPublicPlayerResults; any failure returns null.
export const getPublicPlayerTournamentLog = query({
  args: { publicCode: v.string(), tournamentId: v.id("tournaments") },
  returns: v.union(v.null(), v.array(publicHistoryRow)),
  handler: async (ctx, args) => {
    const resolved = await resolvePublicPlayer(ctx, args.publicCode);
    if (!resolved || !canViewHistory(resolved)) {
      return null;
    }
    const { user, viewer } = resolved;

    const registration = await registrationForUser(
      ctx,
      args.tournamentId,
      user._id,
    );
    if (!registration) {
      return null;
    }
    const result = await qualifyingCompletedTournament(
      ctx,
      registration,
      profileReader(viewer),
    );
    if (!result?.audience.pairings) return null;

    const history = await matchLogForRegistration(
      ctx,
      result.tournament._id,
      registration._id,
    );
    // The participant log can include an email typed as a guest name.
    // Apply the same public redaction as the event's matches and standings.
    return history.map((row) => ({
      ...project(publicHistoryRow, row),
      opponentName: publicPlayerName(row.opponentName ?? undefined),
    }));
  },
});

// One page of the scheduled Claim of a guest too large to merge at sign-in
// (model/participants.ts continueGuestClaimWalk). Internal: scheduled only
// by the claim itself.
export const continueGuestClaimWalk = internalMutation({
  args: {
    guestId: v.id("participants"),
    claimerId: v.id("participants"),
    phase: v.union(v.literal("check"), v.literal("move")),
    cursor: v.union(v.string(), v.null()),
  },
  handler: async (ctx, args): Promise<null> => {
    await continueGuestClaimWalkModel(ctx, args);
    return null;
  },
});

// A new observation forces a server transition on the subscription socket.
// Echo only the caller's own subject, including before their user row exists.
// No authorization decision depends on the client counter.
export const viewerSubject = query({
  args: { observation: v.number() },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx) => (await ctx.auth.getUserIdentity())?.subject ?? null,
});
