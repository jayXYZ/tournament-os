import { registrationAnswers } from "../registrationValues";
import {
  advanceWaitlist as advance,
  expireOffer as expire,
  canQueue,
  queueBusy,
  requireRevision,
} from "../model/waitlist";
import {
  canSetFixedTable,
  setFixedTable as reserveTable,
} from "../model/fixedTables";
import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import {
  mutation,
  internalMutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "../_generated/server";
import {
  attendanceTotals,
  canConfigureCheckIn,
  configureCheckIn,
  recordAttendance,
} from "../model/attendance";
import {
  favoriteIds,
  favoritePage,
  fieldFavorites,
  setFavorite,
} from "../model/favorites";
import { currentUserOrNull } from "../model/access";
import { userError } from "../model/errors";
import {
  playerPage,
  playerSearch,
  playerTournaments,
} from "../model/discovery";
import {
  admitLatePlayer as admitLatePlayerEntry,
  lateEntryWindow,
  latePlayer,
  latePreview,
  reviewLateEntry,
} from "../model/lateEntry";
import { latestStandingsRowFor } from "../model/latestStanding";
import { ORGANIZER_LIST_PAGE_SIZE, requirePageSize } from "../model/pagination";
import { linkableProfileForRegistration } from "../model/participants";
import {
  expectedCancellation,
  requireCancellationQuote,
  isPaidEvent,
} from "../model/payments";
import {
  activeRegistrations,
  hasAttendanceDecision,
  cancelledFiling,
  entryReviewActions,
  paginateRegistrationHistory,
  pendingReviewCount,
  registrationDropEffect,
  organizerDropToken,
  registrationDisqualifyEffect,
  registrationForUser,
  registrationHasUsableName,
  registrationNameEffect,
  registrationOrganizerLabel,
  registrationReinstateEffect,
  reinstatementReview,
  requireRegistration,
  searchRegistrationHistory,
} from "../model/registrations";
import {
  exportRoster as exportRosterCsv,
  addGuest as addGuestEntry,
  admissionContext,
  approveEntry,
  canReenrollByEmail,
  canRestoreEntry,
  requiresEmailReview,
  cancelEntry,
  continueAsGuest as continueAsGuestEntry,
  dropReviewedRegistration,
  organizerDropReview,
  enrollPlayerByEmail,
  registerEntry,
  reinstatePlayer,
  reinstateRefusals,
  rejectEntry,
  restoreEntry,
  waitlistEntry,
  type RosterTransitionArgs,
} from "../model/roster";
import { hasSeats, spreadSeats } from "../model/seats";
import { ensureCurrentUser } from "../model/users";
import {
  requireCompetition,
  requireOrganizerAccess,
  requireTournament,
  requireRound,
  type TournamentAccess,
} from "../model/tournaments";
import { enforceRateLimit } from "../rateLimits";
import {
  paymentOrderStatusValidator,
  attendanceDecisionValidator,
  attendanceTotalsValidator,
  registrationFilterValidator,
} from "../validators";
import { myRegistration, project, storedDoc } from "../model/views";

const registrationRow = v.object({
  favorite: v.boolean(),
  favoriteMembershipId: v.id("organizationMemberships"),
  registration: storedDoc("tournamentRegistrations").pick(
    "_id",
    "_creationTime",
    "waitlistTicket",
    "admissionRevision",
    "tournamentId",
    "participantId",
    "tournamentStartDate",
    "entryStatus",
    "participationStatus",
    "attendance",
    "attendanceRevision",
    "fixedTable",
    "lateEntry",
    "awaitingReview",
    "eliminatedByRoundId",
    "playerName",
    "organizerLabel",
    "decklistId",
    "deckName",
    "decklistException",
    "decklistRevision",
    "tournamentEnded",
    "paymentStatus",
    "entryFeeExempt",
    "createdAt",
    "tiebreakRandom",
    "updatedAt",
  ),
  playerName: v.optional(v.string()),
  canSetFixedTable: v.boolean(),
  awaitingPlayerDetails: v.boolean(),
  nameEffect: v.union(v.literal("name"), v.null()),
  disqualifyEffect: v.union(v.literal("disqualify"), v.null()),
  dropEffect: v.union(v.literal("cancel"), v.literal("drop"), v.null()),
  dropToken: v.union(v.string(), v.null()),
  canReinstate: v.boolean(),
  reinstateVersion: v.optional(v.number()),
  // Why a dropped player can't be reinstated right now.
  reinstateRefusal: v.optional(v.string()),
  canReenrollByEmail: v.optional(v.boolean()),
  canRestore: v.optional(v.boolean()),
  filingVersion: v.optional(v.number()),
  approveEffect: v.union(
    v.literal("pending"),
    v.literal("rejected"),
    v.literal("waitlisted"),
    v.null(),
  ),
  rejectEffect: v.union(
    v.literal("decline"),
    v.literal("remove"),
    v.literal("bar"),
    v.null(),
  ),
  waitlistEffect: v.union(v.literal("waitlist"), v.null()),
  paymentStatus: v.union(paymentOrderStatusValidator, v.null()),
});

// The organizer's player dialog: one roster row, plus the profile its name
// may link to and the player's current standing.
const registrationDetail = registrationRow.extend({
  profile: v.union(
    v.object({
      publicCode: v.number(),
      avatarUrl: v.union(v.string(), v.null()),
    }),
    v.null(),
  ),
  standing: v.union(
    storedDoc("roundStandings")
      .pick("matchPoints", "matchWins", "matchLosses", "matchDraws")
      // Null once disqualified: they keep the record but no placement.
      .extend({ rank: v.union(v.number(), v.null()) }),
    v.null(),
  ),
});

async function registrationRows(
  ctx: QueryCtx,
  access: TournamentAccess,
  registrations: Array<Doc<"tournamentRegistrations">>,
  favoritesOnly = false,
) {
  // Sparse favorite and payment filters can advance through many empty
  // pages. None need queue state or a subscription to the live round.
  if (!registrations.length) return [];
  const { tournament } = access;
  const starred = favoritesOnly
    ? null
    : new Set(await favoriteIds(ctx, access, registrations));
  const hasRoom = await hasSeats(ctx, tournament);
  const busy = await queueBusy(ctx, tournament);
  const queues = busy || (await canQueue(ctx, tournament));
  const dropTokens = await Promise.all(
    registrations.map((registration) =>
      organizerDropToken(tournament, registration),
    ),
  );
  const reenrollment = requiresEmailReview(tournament)
    ? await Promise.all(
        registrations.map((row) =>
          canReenrollByEmail(ctx, tournament, row, hasRoom, busy),
        ),
      )
    : null;
  const refusals = await reinstateRefusals(ctx, tournament, registrations);
  // Names come straight off the registration's stamps.
  // Organizer-only surface: an entry without a usable name is labelled
  // by its email (registrationOrganizerLabel) — the enrollment email of an
  // entry awaiting player details, or a nameless account's.
  return registrations.map((registration, index) => ({
    favorite: starred?.has(registration._id) ?? true,
    favoriteMembershipId: access.membership._id,
    canSetFixedTable: canSetFixedTable(tournament, registration),
    registration: project(registrationRow.fields.registration, registration),
    playerName: registrationOrganizerLabel(registration),
    // Whether the entry still awaits a usable name (CONTEXT.md "Awaiting
    // Player Details") on an entrant the start gate counts, so the roster's
    // readiness marker and the board's refusal always agree: a nameless row
    // that is cancelled, rejected, or dropped holds nothing up.
    awaitingPlayerDetails:
      registration.entryStatus === "confirmed" &&
      registration.participationStatus === "active" &&
      !registrationHasUsableName(registration),
    // Whether continueAsGuest would name this row right now (null when
    // unavailable), from the same projection the verb enforces.
    nameEffect: registrationNameEffect(tournament.lifecycle, registration),
    // What dropRegistration would do to this row right now (null when it
    // is unavailable), so the client renders the drop action from server
    // truth instead of mirroring the lifecycle rules.
    disqualifyEffect: registrationDisqualifyEffect(
      tournament.lifecycle,
      registration,
    ),
    dropEffect: registrationDropEffect(tournament.lifecycle, registration),
    // Identifies the entry as listed. The drop dialog trades it for a review
    // (getDropReview), which alone knows whether the drop concedes a match.
    // Every reported result can change that, so no row carries it.
    dropToken: dropTokens[index],
    // Rejected and cancelled rows can accept a fresh staff filing. Bind
    // it to this occurrence of the status, even across a rapid reversal.
    ...(tournament.registrationFields &&
    (registration.entryStatus === "rejected" ||
      registration.entryStatus === "cancelled")
      ? { filingVersion: registration.factVersion ?? 0 }
      : {}),
    ...(reenrollment?.[index] ? { canReenrollByEmail: true } : {}),
    ...(canRestoreEntry(tournament, registration, hasRoom, busy)
      ? { canRestore: true }
      : {}),
    ...reinstatementReview(tournament.lifecycle, registration, refusals[index]),
    // The entry-review actions available on this row (null when
    // unavailable), from the same projections and capacity rule the verbs
    // enforce, so the approve/reject/waitlist menu items and their wording
    // always match what confirming them will do.
    ...entryReviewActions(tournament, registration, hasRoom, busy, queues),
    // The row's payment state on paid events: the newest order's status,
    // read from the mirror every order write maintains (schema.ts
    // tournamentRegistrations.paymentStatus) rather than a per-row order
    // lookup; null on free events or when the player has no order yet.
    paymentStatus: isPaidEvent(tournament)
      ? (registration.paymentStatus ?? null)
      : null,
  }));
}

// registerEntry captures the account's admission before sign-in can claim a guest.
export const registerSelf = mutation({
  args: {
    answers: v.optional(registrationAnswers),
    tournamentId: v.id("tournaments"),
    inviteCode: v.optional(v.string()),
    personalInvitation: v.optional(v.string()),
    expectedRevision: v.optional(v.string()),
    expectedCancelledFiling: v.optional(v.string()),
    claimOnly: v.optional(v.boolean()),
  },
  returns: v.id("tournamentRegistrations"),
  handler: async (ctx, args): Promise<Id<"tournamentRegistrations">> => {
    await enforceRateLimit(ctx, "registerSelf");
    spreadSeats(ctx);
    return await registerEntry(ctx, {
      ...(await admissionContext(ctx, args.tournamentId)),
      answers: args.answers,
      inviteCode: args.inviteCode,
      personalInvitation: args.personalInvitation,
      expectedRevision: args.expectedRevision,
      expectedCancelledFiling: args.expectedCancelledFiling,
      claimOnly: args.claimOnly,
    });
  },
});

export const getLateEntrySeats = query({
  args: { tournamentId: v.id("tournaments") },
  returns: v.union(v.null(), v.number()),
  handler: async (ctx, args) => {
    const { tournament } = await requireOrganizerAccess(ctx, args.tournamentId);
    return (await lateEntryWindow(ctx, tournament))?.seatsRemaining ?? null;
  },
});

export const previewLateEntry = query({
  args: { tournamentId: v.id("tournaments"), player: latePlayer },
  returns: latePreview,
  handler: async (ctx, args) => {
    const { tournament } = await requireOrganizerAccess(ctx, args.tournamentId);
    return (await reviewLateEntry(ctx, tournament, args.player)).preview;
  },
});

export const admitLatePlayer = mutation({
  args: {
    tournamentId: v.id("tournaments"),
    player: latePlayer,
    reason: v.string(),
    expected: latePreview,
  },
  returns: v.union(
    v.object({ kind: v.literal("changed"), preview: latePreview }),
    v.object({
      kind: v.literal("admitted"),
      registrationId: v.id("tournamentRegistrations"),
      firstEligibleRound: v.number(),
    }),
  ),
  handler: async (ctx, args) => {
    await enforceRateLimit(ctx, "enrollPlayer");
    return await admitLatePlayerEntry(
      ctx,
      await requireOrganizerAccess(ctx, args.tournamentId),
      args,
    );
  },
});

// The organizer's direct enrollment of a player by email (CONTEXT.md
// "Enrollment", "Enroll player"): a thin adapter — the rate limit
// (enrollment mints guest rows, see rateLimits.ts) and organizer access —
// over the roster verb (model/roster.ts enrollPlayerByEmail), which owns the
// input rules, the identity resolution, the entry gates, the write, the seat
// counter, and the audit event. The entry is confirmed at once and awaits
// player details until the player signs in or the organizer names them.
export const enrollPlayer = mutation({
  args: {
    expectedRevision: v.optional(v.string()),
    answers: v.optional(registrationAnswers),
    tournamentId: v.id("tournaments"),
    email: v.string(),
  },
  returns: v.id("tournamentRegistrations"),
  handler: async (ctx, args): Promise<Id<"tournamentRegistrations">> => {
    await enforceRateLimit(ctx, "enrollPlayer");
    const { tournament, user } = await requireOrganizerAccess(
      ctx,
      args.tournamentId,
    );
    return await enrollPlayerByEmail(ctx, {
      expectedRevision: args.expectedRevision,
      answers: args.answers,
      tournament,
      actor: user,
      email: args.email,
    });
  },
});

// The organizer's direct enrollment of a player by name alone (CONTEXT.md
// "Enrollment", "Add guest"): the same adapter shape over model/roster.ts
// addGuest. The guest is confirmed, seated, and ready to play.
export const addGuest = mutation({
  args: {
    answers: v.optional(registrationAnswers),
    tournamentId: v.id("tournaments"),
    displayName: v.string(),
  },
  returns: v.id("tournamentRegistrations"),
  handler: async (ctx, args): Promise<Id<"tournamentRegistrations">> => {
    await enforceRateLimit(ctx, "enrollPlayer");
    const { tournament, user } = await requireOrganizerAccess(
      ctx,
      args.tournamentId,
    );
    return await addGuestEntry(ctx, {
      answers: args.answers,
      tournament,
      actor: user,
      displayName: args.displayName,
    });
  },
});

// "Continue as guest": the organizer names an entry still awaiting player
// details, for this event (model/roster.ts continueAsGuest). Roster
// management, so no rate limit (see rateLimits.ts); the verb owns the rule.
export const continueAsGuest = mutation({
  args: {
    registrationId: v.id("tournamentRegistrations"),
    displayName: v.string(),
  },
  returns: v.id("tournamentRegistrations"),
  handler: async (ctx, args): Promise<Id<"tournamentRegistrations">> => {
    const registration = await requireRegistration(ctx, args.registrationId);
    const { tournament, user } = await requireOrganizerAccess(
      ctx,
      registration.tournamentId,
    );
    await continueAsGuestEntry(ctx, {
      tournament,
      registration,
      actor: user,
      displayName: args.displayName,
    });
    return args.registrationId;
  },
});

export const cancelMyRegistration = mutation({
  args: {
    tournamentId: v.id("tournaments"),
    expectedCancellation,
    expectedRevision: v.optional(v.string()),
  },
  returns: v.id("tournamentRegistrations"),
  handler: async (ctx, args) => {
    await enforceRateLimit(ctx, "cancelRegistration");
    spreadSeats(ctx);
    const user = await ensureCurrentUser(ctx);
    const tournament = await requireTournament(ctx, args.tournamentId);
    const registration = await registrationForUser(
      ctx,
      args.tournamentId,
      user._id,
    );
    if (!registration) {
      throw userError("Active registration not found");
    }
    requireRevision(registration, args.expectedRevision);
    await requireCancellationQuote(
      ctx,
      { kind: "tournament", event: tournament },
      registration,
      args.expectedCancellation,
    );
    await cancelEntry(ctx, {
      tournament,
      registration,
      actor: user,
      actorRole: "player",
    });
    return registration._id;
  },
});

// The holder sees their own live status, including whether they can still
// play. Neither their random tiebreaker nor the cut's source round is public.
export const getMyRegistration = query({
  args: { tournamentId: v.id("tournaments") },
  returns: v.union(
    myRegistration.extend({ cancelledFiling: v.optional(v.string()) }),
    v.null(),
  ),
  handler: async (ctx, args) => {
    const user = await currentUserOrNull(ctx);
    if (!user) {
      return null;
    }

    const registration = await registrationForUser(
      ctx,
      args.tournamentId,
      user._id,
    );
    if (!registration) return null;
    const filing = await cancelledFiling(registration);
    return {
      ...project(myRegistration, registration),
      ...(filing === undefined ? {} : { cancelledFiling: filing }),
    };
  },
});

export const listMyTournaments = query({
  args: playerSearch.fields,
  returns: playerPage,
  handler: playerTournaments,
});

export const setPlayerFavorite = mutation({
  args: {
    tournamentId: v.id("tournaments"),
    registrationId: v.id("tournamentRegistrations"),
    expectedParticipantId: v.id("participants"),
    expectedMembershipId: v.id("organizationMemberships"),
    favorite: v.boolean(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const access = await requireOrganizerAccess(ctx, args.tournamentId);
    await setFavorite(ctx, access, args);
    return null;
  },
});

export const roundFavorites = query({
  args: { roundId: v.id("tournamentRounds") },
  returns: v.array(v.id("tournamentRegistrations")),
  handler: async (ctx, args) => {
    const round = await requireRound(ctx, args.roundId);
    return fieldFavorites(
      ctx,
      await requireOrganizerAccess(ctx, round.tournamentId),
    );
  },
});

// Every registration workflow record, newest first — or, under a filter,
// one slice of it: an entry status, or the review queue (see
// registrationFilterValidator). Unlike confirmed participants,
// pending/cancelled/rejected rows are not bounded by tournament capacity, so
// this organizer history must be cursor-paginated;
// paginateRegistrationHistory picks the index. The optional payment filter
// (any of the given order statuses, matched against the row's mirrored
// paymentStatus) narrows on the server too, so a filtered page never omits
// a match that merely sat on a later page — within a per-page row budget: a
// page that exhausts it comes back short with a split required, and the
// client pages on through the next window (see paginateRegistrationHistory).
export const listRegistrationPage = query({
  args: {
    tournamentId: v.id("tournaments"),
    filter: v.optional(registrationFilterValidator),
    payment: v.optional(v.array(paymentOrderStatusValidator)),
    favorites: v.optional(v.object({ search: v.optional(v.string()) })),
    paginationOpts: paginationOptsValidator,
  },
  returns: paginationResultValidator(registrationRow),
  handler: async (ctx, args) => {
    const access = await requireOrganizerAccess(ctx, args.tournamentId);
    requirePageSize(args.paginationOpts.numItems, ORGANIZER_LIST_PAGE_SIZE);
    const page = args.favorites
      ? await favoritePage(ctx, access, {
          ...args,
          search: args.favorites.search,
        })
      : await paginateRegistrationHistory(
          ctx,
          args.tournamentId,
          args.filter,
          args.paginationOpts,
          args.payment,
          access.tournament.automaticWaitlist,
        );
    return {
      ...page,
      page: await registrationRows(ctx, access, page.page, !!args.favorites),
    };
  },
});

// The Registrations tab's notification count: how many applications await a
// decision, so an organizer sees there is review work from anywhere in the
// manager without opening the tab (see pendingReviewCount for the cap and
// the lifecycle rule).
export const getPendingReviewCount = query({
  args: { tournamentId: v.id("tournaments") },
  returns: v.object({ count: v.number(), capped: v.boolean() }),
  handler: async (ctx, args) => {
    const { tournament } = await requireOrganizerAccess(ctx, args.tournamentId);
    return await pendingReviewCount(ctx, tournament);
  },
});

// Organizer roster search across the full registration history, one page of
// best matches; the optional filters compose with the search the same way
// they narrow the list (see searchRegistrationHistory).
export const searchRegistrations = query({
  args: {
    tournamentId: v.id("tournaments"),
    search: v.string(),
    filter: v.optional(registrationFilterValidator),
    payment: v.optional(v.array(paymentOrderStatusValidator)),
  },
  returns: v.array(registrationRow),
  handler: async (ctx, args) => {
    const access = await requireOrganizerAccess(ctx, args.tournamentId);
    const matches = await searchRegistrationHistory(
      ctx,
      args.tournamentId,
      args.search,
      args.filter,
      args.payment,
    );

    return await registrationRows(ctx, access, matches);
  },
});

// What dropping the seat staff selected would do. Reads one player's match and
// payments. Null once the entry is no longer the one they opened.
export const getDropReview = query({
  args: {
    registrationId: v.id("tournamentRegistrations"),
    expectedDropToken: v.string(),
  },
  returns: v.union(
    v.null(),
    v.object({
      dropToken: v.string(),
      concedes: v.boolean(),
      refundCount: v.number(),
      cardHeld: v.optional(v.literal(true)),
    }),
  ),
  handler: async (ctx, args) => {
    const registration = await ctx.db.get(
      "tournamentRegistrations",
      args.registrationId,
    );
    if (!registration) return null;
    const { tournament } = await requireOrganizerAccess(
      ctx,
      registration.tournamentId,
    );
    if (
      args.expectedDropToken !==
      (await organizerDropToken(tournament, registration))
    )
      return null;
    const review = await organizerDropReview(ctx, tournament, registration);
    if (!review) return null;
    const { concession, ...rest } = review;
    return { ...rest, concedes: concession !== null };
  },
});

// One player at a glance, for the organizer's player dialog: the same roster
// row the Registrations tab lists (so the dialog's status actions are the
// menu's, offered from the same server-computed effects), plus what only a
// single-player surface can afford to join — the profile the name may link
// to and the player's row in the latest completed round's standings. Opened
// by registration id from any organizer list that names a player (pairings,
// standings, seatings), so it resolves the tournament from the registration.
// Null once the registration is gone, so a dialog left open across a deleted
// entry says so instead of throwing.
export const getRegistrationDetail = query({
  args: { registrationId: v.id("tournamentRegistrations") },
  returns: v.union(registrationDetail, v.null()),
  handler: async (ctx, args) => {
    const registration = await ctx.db.get(
      "tournamentRegistrations",
      args.registrationId,
    );
    if (!registration) {
      return null;
    }
    const access = await requireOrganizerAccess(ctx, registration.tournamentId);
    const [row] = await registrationRows(ctx, access, [registration]);
    const standing = await latestStandingsRowFor(ctx, registration._id);
    return {
      ...row,
      profile: await linkableProfileForRegistration(ctx, registration),
      standing: standing
        ? {
            // The stored row moves to the tail to keep tiebreakers exact, so
            // its number is not a placement.
            rank:
              registration.participationStatus === "disqualified"
                ? null
                : standing.rank,
            matchPoints: standing.matchPoints,
            matchWins: standing.matchWins,
            matchLosses: standing.matchLosses,
            matchDraws: standing.matchDraws,
          }
        : null,
    };
  },
});

export const dropRegistration = mutation({
  args: {
    registrationId: v.id("tournamentRegistrations"),
    expectedDropToken: v.string(),
  },
  returns: v.id("tournamentRegistrations"),
  handler: async (ctx, args) => {
    const registration = await requireRegistration(ctx, args.registrationId);
    const { tournament, user } = await requireOrganizerAccess(
      ctx,
      registration.tournamentId,
    );
    await dropReviewedRegistration(ctx, {
      tournament,
      registration,
      actor: user,
      actorRole: "organizer",
      expectedDropToken: args.expectedDropToken,
    });
    return args.registrationId;
  },
});

// The organizer entry-review actions. Like dropRegistration and
// reinstateRegistration these are thin adapters over the roster verbs, which
// own eligibility (via the effect projections in model/registrations.ts),
// the state write, the seat counter, and the audit event; the three
// endpoints differ only in the verb, so one adapter serves them all. Roster
// management deliberately carries no rate limit — see rateLimits.ts.

const entryReviewMutation = (
  verb: (ctx: MutationCtx, args: RosterTransitionArgs) => Promise<void>,
) =>
  mutation({
    args: {
      registrationId: v.id("tournamentRegistrations"),
      expectedRevision: v.optional(v.string()),
      answers: v.optional(registrationAnswers),
      filingVersion: v.optional(v.number()),
    },
    returns: v.id("tournamentRegistrations"),
    handler: async (ctx, args) => {
      const registration = await requireRegistration(ctx, args.registrationId);
      const { tournament, user } = await requireOrganizerAccess(
        ctx,
        registration.tournamentId,
      );
      requireRevision(registration, args.expectedRevision);
      if (
        (args.answers || args.filingVersion !== undefined) &&
        verb !== approveEntry
      )
        throw userError("This action does not collect registration fields.");
      await verb(ctx, {
        answers: args.answers,
        filingVersion: args.filingVersion,
        tournament,
        registration,
        actor: user,
        actorRole: "organizer",
      });
      return args.registrationId;
    },
  });

export const approveRegistration = entryReviewMutation(approveEntry);
export const rejectRegistration = entryReviewMutation(rejectEntry);
export const waitlistRegistration = entryReviewMutation(waitlistEntry);

export const reinstateRegistration = mutation({
  args: {
    expectedRevision: v.optional(v.string()),
    answers: v.optional(registrationAnswers),
    registrationId: v.id("tournamentRegistrations"),
    filingVersion: v.optional(v.number()),
    // A stale drop action must never retake a cancelled seat or open an order.
    expectedEffect: v.optional(v.literal("reinstate")),
    expectedReinstateVersion: v.optional(v.number()),
  },
  returns: v.id("tournamentRegistrations"),
  handler: async (ctx, args) => {
    const registration = await requireRegistration(ctx, args.registrationId);
    const { tournament, user } = await requireOrganizerAccess(
      ctx,
      registration.tournamentId,
    );
    // A withdrawn standalone seat needs a fresh admission. Never let an
    // old restore request undo a later withdrawal on the same row.
    requireCompetition(tournament);
    const reinstateEffect = registrationReinstateEffect(
      tournament.lifecycle,
      registration,
    );
    if (
      reinstateEffect === null ||
      (args.expectedEffect && args.expectedEffect !== reinstateEffect)
    ) {
      throw userError("Registration cannot be reinstated in its current state");
    }
    // A cancelled entry may have re-entered and dropped since review.
    // Check before dispatch so a stale restore cannot undo that drop.
    requireRevision(registration, args.expectedRevision);
    if (
      args.expectedReinstateVersion !==
      reinstatementReview(tournament.lifecycle, registration).reinstateVersion
    ) {
      throw userError(
        "Registration changed. Review the current drop before reinstating.",
      );
    }
    if (reinstateEffect === "restore") {
      await restoreEntry(ctx, {
        answers: args.answers,
        filingVersion: args.filingVersion,
        tournament,
        registration,
        actor: user,
        actorRole: "organizer",
      });
    } else {
      if (args.answers || args.filingVersion !== undefined)
        throw userError("This action does not collect registration fields.");
      await reinstatePlayer(ctx, {
        tournament,
        registration,
        actor: user,
        actorRole: "organizer",
      });
    }
    return args.registrationId;
  },
});

export const getAttendance = query({
  args: { tournamentId: v.id("tournaments") },
  returns: attendanceTotalsValidator.extend({
    checkInEnabled: v.boolean(),
    canConfigure: v.boolean(),
    canRecord: v.boolean(),
    frozenAtStart: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const { tournament } = await requireOrganizerAccess(ctx, args.tournamentId);
    requireCompetition(tournament);
    const checkInEnabled = tournament.checkInEnabled ?? false;
    const canConfigure = canConfigureCheckIn(tournament);
    // Turning check-in off keeps any decisions already made, and staff still
    // see their totals until play starts. Otherwise nothing shows them.
    const shown =
      checkInEnabled ||
      (canConfigure && (await hasAttendanceDecision(ctx, tournament._id)));
    return {
      checkInEnabled,
      canConfigure,
      canRecord: checkInEnabled && tournament.lifecycle === "upcoming",
      frozenAtStart: !!tournament.attendanceAtStart,
      ...(tournament.attendanceAtStart ??
        attendanceTotals(
          shown ? await activeRegistrations(ctx, tournament._id) : [],
        )),
    };
  },
});

export const setCheckInEnabled = mutation({
  args: {
    tournamentId: v.id("tournaments"),
    enabled: v.boolean(),
    confirmDisable: v.optional(v.boolean()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const access = await requireOrganizerAccess(ctx, args.tournamentId);
    await configureCheckIn(
      ctx,
      access,
      args.enabled,
      args.confirmDisable ?? false,
    );
    return null;
  },
});

export const setAttendance = mutation({
  args: {
    tournamentId: v.id("tournaments"),
    registrationId: v.id("tournamentRegistrations"),
    expectedRevision: v.number(),
    decision: v.union(attendanceDecisionValidator, v.null()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const access = await requireOrganizerAccess(ctx, args.tournamentId);
    await recordAttendance(ctx, access, args);
    return null;
  },
});

export const setFixedTable = mutation({
  args: {
    registrationId: v.id("tournamentRegistrations"),
    table: v.union(v.number(), v.null()),
    expectedTable: v.union(v.number(), v.null()),
  },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const registration = await requireRegistration(ctx, args.registrationId);
    const { tournament } = await requireOrganizerAccess(
      ctx,
      registration.tournamentId,
    );
    return await reserveTable(ctx, tournament, registration, args);
  },
});

export const exportRoster = mutation({
  args: { tournamentId: v.id("tournaments") },
  returns: v.string(),
  handler: async (ctx, { tournamentId }) => {
    await enforceRateLimit(ctx, "exportRoster");
    return exportRosterCsv(
      ctx,
      await requireOrganizerAccess(ctx, tournamentId),
    );
  },
});

export const advanceWaitlist = internalMutation({
  args: { tournamentId: v.id("tournaments") },
  returns: v.null(),
  handler: (ctx, args) => advance(ctx, args.tournamentId),
});
export const expireOffer = internalMutation({
  args: { orderId: v.id("paymentOrders") },
  returns: v.null(),
  handler: (ctx, args) => expire(ctx, args.orderId),
});
