import { type Infer, v, type Validator } from "convex/values";

import {
  TEMPLATE_FIELDS,
  type TemplateField,
} from "@paper-pairings/shared/broadcast-look";
import {
  invitationStatuses,
  membershipStatuses,
  organizationStatuses,
  organizerInviteRoles,
  organizerRoles,
} from "@paper-pairings/shared/organizer-utils";
import { tournamentFormats } from "@paper-pairings/shared/tournament-creation-utils";

export {
  canArchiveOrganization,
  canInviteMembers,
  canManageOrganizationPayments,
  canManageOrganizationProfile,
  normalizeInviteEmail as normalizeEmail,
  slugifyOrganizationName,
} from "@paper-pairings/shared/organizer-utils";

// A provider-supplied profile string as the app stores it: trimmed, and
// absent when blank. An identity provider can hand over "" for a claim the
// user never filled in (Clerk's full_name on an account without one), and a
// stored "" would pass every `?? fallback` and `!== undefined` check that
// decides whether an account has a name — labelling the player with an empty
// string instead of the email (organizer surfaces) or "Unknown player"
// (player surfaces). Applied where identity fields enter the database:
// upsertUser and registrationNameStamp.
export function presentText(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

export const publicationAudience = v.union(
  v.literal("event"),
  v.literal("registered"),
);
export const decklistPublication = v.union(
  v.literal("completion"),
  v.literal("start"),
  v.literal("private"),
);
export const publicationSettings = v
  .object({
    pairingsAudience: publicationAudience,
    standingsAudience: publicationAudience,
    reviewStandings: v.boolean(),
    decklistAudience: publicationAudience,
    decklistPublication,
  })
  .partial();

export const userProfileVisibilityValidator = v.union(
  v.literal("public"),
  v.literal("private"),
);

// The names a player chose at account setup (CONTEXT.md "Player Name").
export const playerNamesValidator = v.object({
  username: v.string(),
  firstName: v.string(),
  lastName: v.string(),
  listedAs: v.union(v.literal("username"), v.literal("realName")),
});

export const organizerRoleValidator = v.union(
  v.literal(organizerRoles[0]),
  v.literal(organizerRoles[1]),
  v.literal(organizerRoles[2]),
);

export const membershipStatusValidator = v.union(
  v.literal(membershipStatuses[0]),
  v.literal(membershipStatuses[1]),
  v.literal(membershipStatuses[2]),
);

export const organizationStatusValidator = v.union(
  v.literal(organizationStatuses[0]),
  v.literal(organizationStatuses[1]),
);

export const invitationStatusValidator = v.union(
  v.literal(invitationStatuses[0]),
  v.literal(invitationStatuses[1]),
  v.literal(invitationStatuses[2]),
  v.literal(invitationStatuses[3]),
);

export const organizerInviteRoleValidator = v.union(
  v.literal(organizerInviteRoles[0]),
  v.literal(organizerInviteRoles[1]),
);

// Snapshot of a connected account's stripe_balance.stripe_transfers
// capability from the last Stripe retrieve (the Stripe API's own status
// vocabulary). "active" is the only status that allows transferring an
// organization its payouts.
export const stripeTransfersCapabilityStatusValidator = v.union(
  v.literal("pending"),
  v.literal("active"),
  v.literal("restricted"),
  v.literal("rejected"),
  v.literal("unsupported"),
);

export const competitiveFormatValidator = v.union(
  v.literal(tournamentFormats[0]),
  v.literal(tournamentFormats[1]),
  v.literal(tournamentFormats[2]),
  v.literal(tournamentFormats[3]),
  v.literal(tournamentFormats[4]),
  v.literal(tournamentFormats[5]),
  v.literal(tournamentFormats[6]),
  v.literal(tournamentFormats[7]),
);

export const tournamentFormatValidator = v.union(
  competitiveFormatValidator,
  v.literal("registration only"),
);

// Who can see the tournament. Independent of lifecycle: "public" events appear
// in listings, "unlisted" events stay out of the public listings and are
// reached by their random public code, except that a convention's child
// event still appears on its convention's page with that code
// (conventions/events.ts listPublicChildEvents; CONTEXT.md "Public Code"),
// and "private" events are visible only to organizers, registered players,
// and Invite Link holders.
export const tournamentVisibilityValidator = v.union(
  v.literal("public"),
  v.literal("unlisted"),
  v.literal("private"),
);

// Where the tournament is in its run. "setup" is pre-publish configuration
// (never publicly viewable regardless of visibility; named to avoid clashing
// with the Magic "draft" format); "registration" means published and open for
// registration.
export const tournamentLifecycles = [
  "setup",
  "registration",
  "in_progress",
  "completed",
  "cancelled",
] as const;
export type TournamentLifecycle = (typeof tournamentLifecycles)[number];
export const tournamentLifecycleValidator = v.union(
  v.literal("setup"),
  v.literal("registration"),
  v.literal("in_progress"),
  v.literal("completed"),
  v.literal("cancelled"),
) satisfies { type: TournamentLifecycle };

// Conventions have no "in_progress" stage (ADR 0004): "registration" spans
// the whole live run — publish opens it, and the organizer's explicit
// completeConvention (a convention has no rounds to derive completion from)
// or cancelConvention ends it. Whether a given ticket type is purchasable
// inside that span is the type's own sale window
// (model/ticketTypes.ts isTicketTypeOnSale), which is what makes door sales
// possible. The "registration" literal deliberately matches the tournament
// value so the payment engine's structural lifecycle reads
// (isEntrySeatable, model/paidEvents.ts) serve both entities.
export const conventionLifecycleValidator = v.union(
  v.literal("setup"),
  v.literal("registration"),
  v.literal("completed"),
  v.literal("cancelled"),
);

// Overall admission workflow for an event entry. Only "confirmed" entries
// occupy capacity and become tournament participants; the remaining states
// never contribute to standings or public history.
//
// Every state has its write-side transitions in model/roster.ts: the
// organizer review verbs (approveEntry confirms pending/waitlisted/rejected
// rows, rejectEntry declines applications or removes-and-bars players,
// waitlistEntry holds a pending application) and the player's own withdrawal
// through cancelEntry. "pending" rows are created by registerSelf when the
// tournament's registrationRequiresApproval setting is on; "waitlisted" rows
// only ever come from an organizer parking a pending application.
export const tournamentEntryStatusValidator = v.union(
  v.literal("pending"),
  v.literal("waitlisted"),
  v.literal("confirmed"),
  v.literal("cancelled"),
  v.literal("rejected"),
);

// Competitive eligibility after an entry is confirmed. "active" means the
// player remains eligible to be paired; it is initialized on confirmation so
// starting round one never needs to patch every registration.
//
// "disqualified" is written only by the organizer DQ action
// (applyAdjudication in model/adjudication.ts) and has no way back: see CONTEXT.md
// "Disqualification (DQ)".
export const tournamentParticipationStatusValidator = v.union(
  v.literal("active"),
  v.literal("dropped"),
  v.literal("eliminated"),
  v.literal("disqualified"),
);

export const releasedStanding = v.object({
  rank: v.number(),
  matchPoints: v.number(),
  matchWins: v.number(),
  matchLosses: v.number(),
  matchDraws: v.number(),
  opponentMatchWinPct: v.number(),
  gameWinPct: v.number(),
  opponentGameWinPct: v.number(),
  playoffStatus: v.union(
    v.literal("not_started"),
    v.literal("active"),
    v.literal("eliminated"),
    v.literal("cut"),
    v.literal("champion"),
    v.null(),
  ),
  eliminatedInRoundNumber: v.union(v.number(), v.null()),
  registrationStatus: tournamentParticipationStatusValidator,
});

export const attendanceTotalsValidator = v.object({
  checkedIn: v.number(),
  included: v.number(),
  awaiting: v.number(),
});

const attendanceKindValidator = v.union(
  v.literal("checked_in"),
  v.literal("override"),
);

export const attendanceDecisionValidator = v.union(
  v.object({ kind: v.literal("checked_in") }),
  v.object({ kind: v.literal("override"), reason: v.string() }),
);

// One slice an organizer can narrow the Registrations tab to: an entry
// status of the tournament's history, a participation status of its
// confirmed entries (the effective status the roster shows for them —
// @paper-pairings/shared effectiveRegistrationStatus), the review queue,
// or active entrants without an attendance decision.
// "pending" has no filter of its own: "awaiting_review" lists only the
// applications the organizer has yet to decide (CONTEXT.md "Review Queue"),
// while a pending row awaiting its payment (an approved or directly filed
// entry on a paid event) is not review work and shows in the unfiltered
// history with its payment badge. Every value is an index-equality prefix
// (model/registrations.ts registrationFilterRange), so the filter never
// post-scans. listRegistrationPage and searchRegistrations share this so a
// filter and a search term always narrow the same rows.
export const registrationFilterValidator = v.union(
  v.literal("awaiting_check_in"),
  v.literal("awaiting_review"),
  v.literal("waitlisted"),
  v.literal("confirmed"),
  v.literal("cancelled"),
  v.literal("rejected"),
  tournamentParticipationStatusValidator,
);
export type RegistrationFilter = Infer<typeof registrationFilterValidator>;

// The badge roster's slices, with the same meaning of "awaiting_review".
export const badgeFilterValidator = v.union(
  v.literal("awaiting_review"),
  v.literal("waitlisted"),
  v.literal("confirmed"),
  v.literal("cancelled"),
  v.literal("rejected"),
);
export type BadgeFilter = Infer<typeof badgeFilterValidator>;

// A tournament's tally of confirmed entrants in each non-active status
// (tournaments.participationCounts); "active" is confirmed minus the sum.
export const participationCountsValidator = v.object({
  dropped: v.number(),
  eliminated: v.number(),
  disqualified: v.number(),
});

export const tournamentPhaseStatusValidator = v.union(
  v.literal("upcoming"),
  v.literal("in_progress"),
  v.literal("completed"),
  v.literal("cancelled"),
);

export const tournamentPhaseTypeValidator = v.union(
  v.literal("swiss"),
  v.literal("single_elimination"),
);

export const tournamentPhaseRoundModeValidator = v.union(
  v.literal("dynamic"),
  v.literal("fixed"),
);

// A phase's Match Structure: best-of-1, -3, or -5, meaning first to ⌈X/2⌉
// game wins (see CONTEXT.md "Match Structure" and
// @paper-pairings/shared/match-structure for the derived rules).
export const tournamentPhaseBestOfValidator = v.union(
  v.literal(1),
  v.literal(3),
  v.literal(5),
);

// How a phase cuts the field when it completes: keep only the top N ranked
// players, or everyone at or above a match-point bar. Null means no cut —
// every active player advances. Configurable on any phase with a following
// phase, whatever its type; a phase feeding the single-elimination playoff
// defaults to a top-8 cut when the input omits the field, while an explicit
// null keeps no cut (see validPhaseInputs in model/phases.ts).
const topPlayersCutoffValidator = v.object({
  kind: v.literal("top_X_players"),
  playerCount: v.number(),
});
const pointsCutoffValidator = v.object({
  kind: v.literal("X_points_or_more"),
  matchPoints: v.number(),
});

export const tournamentPhaseCutoffValidator = v.union(
  topPlayersCutoffValidator,
  pointsCutoffValidator,
  v.null(),
);

export const venueAddress = v.object({
  name: v.string(),
  street: v.string(),
  city: v.string(),
  region: v.string(),
  postalCode: v.string(),
  country: v.string(),
});
export const venueChoice = v.union(v.id("venues"), venueAddress, v.null());

export const scheduleWarningValidator = v.optional(
  v.union(
    v.literal("same_start"),
    v.literal("both_live"),
    v.literal("incomplete"),
  ),
);

// The creation-shape args shared by the standalone create mutation
// (tournaments/lifecycle.ts createTournamentWithPhases) and the
// convention-child one (conventions/events.ts createTournamentForConvention)
// — one list, so a new creation option reaches both paths.
export const tournamentCreationArgs = {
  name: v.string(),
  startDate: v.number(),
  timeZone: v.optional(v.string()),
  venue: v.optional(venueChoice),
  playerCapacity: v.number(),
  format: competitiveFormatValidator,
  decklistRequired: v.optional(v.boolean()),
  enforceDecklistLegality: v.optional(v.boolean()),
  phases: v.array(
    v.object({
      phaseOrder: v.number(),
      phaseType: v.optional(tournamentPhaseTypeValidator),
      phaseRoundMode: tournamentPhaseRoundModeValidator,
      phaseTotalRounds: v.optional(v.number()),
      bestOf: v.optional(tournamentPhaseBestOfValidator),
      phaseCutoff: v.optional(tournamentPhaseCutoffValidator),
      playerMeeting: v.optional(v.boolean()),
      keepDecks: v.optional(v.boolean()),
    }),
  ),
};

// Lifecycle of a phase's player meeting. Absent on the phase = not started;
// "in_progress" is the only state in which seats are shown to players.
//
// The remaining two states say what the meeting's seat snapshot is worth:
// pairing the phase's first round stamps "completed" (from "in_progress" or
// "superseded") in the same patch that sets the phase "in_progress", and
// rewindLatestRound stamps "superseded" when it un-pairs that round — the
// snapshot outlived the standings it was drawn from, and
// cutoffPartitionForNextPhase reads the stamp to re-draw the cut boundary
// instead of taking the seats verbatim. "completed" therefore always means
// the phase's first round is paired; it can never coexist with an "upcoming"
// phase.
export const playerMeetingStatusValidator = v.union(
  v.literal("in_progress"),
  v.literal("completed"),
  v.literal("superseded"),
);

// Where a drafting phase stands before its first round (CONTEXT.md "Draft").
// Absent means the pods have not been seated. "drafting" and "building" are
// live: the seats are the phase's entry field. Pairing the first round stamps
// "completed", and rewinding that round stamps "superseded", with the same
// meaning those two have on a player meeting above.
export const draftStatusValidator = v.union(
  v.literal("drafting"),
  v.literal("building"),
  v.literal("completed"),
  v.literal("superseded"),
);

export const tournamentRoundStatusValidator = v.union(
  v.literal("upcoming"),
  v.literal("in_progress"),
  v.literal("completed"),
  v.literal("cancelled"),
);

// No "confirmed" status: a Reported Result counts immediately and there is
// no opponent-confirmation step (see CONTEXT.md); disputes resolve through
// organizer override.
export const tournamentMatchStatusValidator = v.union(
  v.literal("upcoming"),
  v.literal("in_progress"),
  v.literal("completed"),
  v.literal("cancelled"),
);

export const decklistExceptionValidator = v.union(
  v.literal("guest"),
  v.literal("paper"),
);

export const decklistStatus = v.union(
  v.literal("legal"),
  v.literal("illegal"),
  v.literal("unverified"),
);
export const decklistVerdict = v.object({
  revision: v.number(),
  format: tournamentFormatValidator,
  enforceDecklistLegality: v.boolean(),
  dataVersion: v.string(),
  status: decklistStatus,
});
export const decklistCheck = decklistVerdict.extend({
  issues: v.array(
    v.object({
      rule: v.union(
        v.literal("minimum"),
        v.literal("sideboard"),
        v.literal("companion"),
        v.literal("notCompanion"),
        v.literal("copies"),
        v.literal("banned"),
        v.literal("ineligible"),
        v.literal("unknown"),
        v.literal("pool"),
        v.literal("restricted"),
        v.literal("delayed"),
        v.literal("unavailable"),
      ),
      card: v.optional(v.string()),
      restriction: v.optional(v.string()),
      limit: v.optional(v.number()),
      main: v.number(),
      side: v.number(),
    }),
  ),
});

// Keep submitted spelling. Resolve identity separately for legality.
export const decklistCardEntryValidator = v.object({
  name: v.string(),
  quantity: v.number(),
});

// Who performed an audited action: an organizer acting on the event, a
// player acting on their own registration/match, or the system itself —
// payment webhooks and scheduled sweeps that no user performed (these rows
// carry no actorUserId).
export const auditActorRoleValidator = v.union(
  v.literal("organizer"),
  v.literal("player"),
  v.literal("system"),
);

// Payment order lifecycle. "requires_payment" is an order with no open
// Checkout Session (a post-approval order before the player clicks pay, or
// after a session expired); "awaiting_payment" has a live session;
// "canceled" closed unpaid (withdrawal/rejection/start). The money-holding
// states are paid, refunded ("full" refund), partially_refunded (entry-only
// refund kept the fees), and disputed.
export const paymentOrderStatusValidator = v.union(
  v.literal("requires_payment"),
  v.literal("awaiting_payment"),
  v.literal("paid"),
  v.literal("expired"),
  v.literal("failed"),
  v.literal("canceled"),
  v.literal("refunded"),
  v.literal("partially_refunded"),
  v.literal("disputed"),
);

// Why the order exists: a direct paid registration, or the payment an
// organizer approval requested from a pending application.
export const paymentOrderPurposeValidator = v.union(
  v.literal("registration"),
  v.literal("post_approval"),
);

// The amount breakdown snapshotted onto an order at creation (see
// @paper-pairings/shared/payment-fees); never recomputed afterwards.
export const orderAmountBreakdownValidator = v.object({
  entryFeeCents: v.number(),
  platformFeeCents: v.number(),
  processingFeeCents: v.number(),
  totalCents: v.number(),
  currency: v.string(),
});

// "full" returns the whole charge; "entry_only" returns just the entry cost
// (a repeat drop keeps the platform and processing fees).
export const paymentRefundKindValidator = v.union(
  v.literal("full"),
  v.literal("entry_only"),
);

// What triggered the refund. Only "player_cancel" flags the player for the
// repeat-drop fee rule; "seat_unavailable" is the automatic refund when a
// completed payment can no longer seat its player (capacity filled during
// checkout, or the registration closed meanwhile).
// "tournament_cancelled"/"convention_cancelled" are the cancel sweep's
// reason for its owning event kind.
export const paymentRefundReasonValidator = v.union(
  v.literal("player_cancel"),
  v.literal("organizer_remove"),
  v.literal("tournament_cancelled"),
  v.literal("convention_cancelled"),
  v.literal("seat_unavailable"),
);

// A refund row's lifecycle: pending (queued, or the Stripe call is in
// flight / retrying, or Stripe holds the refund and is still processing
// it), succeeded, failed (Stripe definitively refused — the money never
// moved), or needs_attention (the executor could not establish the
// outcome, so whether Stripe created the refund is unknown: automation
// stops, the row stays visible to the organizer, and only Stripe's record
// — the manual status check or the refund.updated webhook — settles it).
export const paymentRefundStatusValidator = v.union(
  v.literal("pending"),
  v.literal("succeeded"),
  v.literal("failed"),
  v.literal("needs_attention"),
);

// The event payout's lifecycle (one payout per completed paid tournament or
// convention): summing (the batched absorbed-fee summation over succeeded
// refunds), enumerating (transfer rows still being written by the batched
// sweep), sending (Stripe transfers in flight), completed, failed (a
// transfer exhausted its retries), or blocked (the account is not
// payouts-ready, refunds are still settling, sending kept being
// interrupted, or a transfer's outcome could not be confirmed — an Owner or Admin
// retries it).
export const eventPayoutStatusValidator = v.union(
  v.literal("summing"),
  v.literal("enumerating"),
  v.literal("sending"),
  v.literal("completed"),
  v.literal("failed"),
  v.literal("blocked"),
);

// A skipped transfer was reduced to zero by fees. An excluded transfer
// stopped being payable before dispatch and leaves the payout totals.
// A sending row may be in flight. A needs_attention row requires
// reconciliation before the payout can complete.
export const payoutTransferStatusValidator = v.union(
  v.literal("queued"),
  v.literal("sending"),
  v.literal("sent"),
  v.literal("skipped"),
  v.literal("failed"),
  v.literal("needs_attention"),
  v.literal("excluded"),
);

// A player referenced by an audit event. The name is denormalized at write
// time so the log stays readable without per-row joins, even if the roster
// changes later. It is the ORGANIZER label (model/auditLog.ts
// auditPlayerLabel, from the registration's organizerLabel stamp): an entry
// enrolled by email that nobody has named yet is labelled by its email,
// which is safe here only because both audit logs are organizer-only. Null
// when the row carries no label at all.
const auditPlayerRefValidator = v.object({
  registrationId: v.id("tournamentRegistrations"),
  playerName: v.union(v.string(), v.null()),
});

// One side of a match result as captured in the log.
const auditMatchResultLineValidator = v.object({
  registrationId: v.id("tournamentRegistrations"),
  playerName: v.union(v.string(), v.null()),
  gameWins: v.number(),
  gameLosses: v.number(),
  gameDraws: v.number(),
});

// How a match outcome came about (see CONTEXT.md): a played result, or one
// of the Awarded Result kinds. "played", "bye", "concession" (a drop
// during the player's own unfinished match), "forfeit" and "no_show" (the
// adjudications in model/adjudication.ts), and "dq" (the loss a
// disqualification records on the player's unresolved match) all have
// writers; walkovers are byes.
export const matchResultKindValidator = v.union(
  v.literal("played"),
  v.literal("bye"),
  v.literal("concession"),
  v.literal("forfeit"),
  v.literal("no_show"),
  v.literal("dq"),
);

// A player's side of a match outcome. Stored explicitly rather than derived
// from game wins so awarded results and double losses stay representable.
export const matchOutcomeValidator = v.union(
  v.literal("win"),
  v.literal("loss"),
  v.literal("draw"),
);

// One player's line of a result revision. Match points are stored alongside
// the outcome they derive from so readers never re-derive scoring rules.
export const matchResultLineValidator = v.object({
  registrationId: v.id("tournamentRegistrations"),
  outcome: matchOutcomeValidator,
  matchPointsEarned: v.number(),
  gameWins: v.number(),
  gameLosses: v.number(),
  gameDraws: v.number(),
});

// The tournament's single live round timer. Server-side writes happen only on
// organizer actions; clients derive the ticking countdown (and overtime, which
// is never stored) from these anchors locally. Mirrored structurally by
// RoundTimerState in @paper-pairings/shared/timer-utils.
export const tournamentRoundTimerValidator = v.union(
  v.object({
    kind: v.literal("running"),
    // Absent on the deck building clock, which runs before a round exists.
    roundId: v.optional(v.id("tournamentRounds")),
    // Epoch ms when remaining time hits zero; clients tick against this.
    endsAt: v.number(),
    // Configured length including adjustments, for "12:34 of 50:00" displays.
    durationMs: v.number(),
    startedAt: v.number(),
  }),
  v.object({
    kind: v.literal("paused"),
    roundId: v.optional(v.id("tournamentRounds")),
    // Frozen remainder; negative when paused while already in overtime.
    remainingMs: v.number(),
    durationMs: v.number(),
    startedAt: v.number(),
  }),
);

export const broadcastPaletteValidator = v.union(
  v.literal("dark"),
  v.literal("maroon"),
);

// Everything else about a theme's colors is worked out from these.
export const broadcastThemeColorsValidator = v.object({
  background: v.string(),
  text: v.string(),
  muted: v.string(),
  accent: v.string(),
});

// Absent on an output that uses its palette.
export const broadcastStoredLookValidator = v.union(
  v.object({ kind: v.literal("theme"), themeId: v.id("broadcastThemes") }),
  v.object({
    kind: v.literal("template"),
    templateId: v.id("broadcastTemplates"),
  }),
);

export const broadcastTemplateKindValidator = v.union(
  v.literal("match"),
  v.literal("commentary"),
  v.literal("timer"),
  v.literal("card"),
);

const box = v.object({
  x: v.number(),
  y: v.number(),
  w: v.number(),
  h: v.number(),
});

// One layer of a template, back to front. A file is an id in the database and
// an address in an overlay. The shared templateProblem checks the rest.
export const broadcastLayerValidator = <
  TFile extends Validator<string, "required", string>,
>(
  file: TFile,
) =>
  v.union(
    v.object({ type: v.literal("image"), file, box }),
    v.object({
      type: v.literal("text"),
      field: v.union(
        ...(Object.keys(TEMPLATE_FIELDS) as TemplateField[]).map((field) =>
          v.literal(field),
        ),
      ),
      text: v.string(),
      box,
      font: v.union(file, v.null()),
      size: v.number(),
      weight: v.number(),
      lines: v.number(),
      color: v.string(),
      align: v.union(
        v.literal("left"),
        v.literal("center"),
        v.literal("right"),
      ),
      uppercase: v.boolean(),
      spacing: v.number(),
      shadow: v.union(
        v.object({ color: v.string(), offset: v.number() }),
        v.null(),
      ),
    }),
    v.object({
      type: v.literal("box"),
      box,
      fill: v.union(v.string(), v.null()),
      border: v.union(
        v.object({ color: v.string(), width: v.number() }),
        v.null(),
      ),
    }),
    v.object({
      type: v.literal("games"),
      side: v.union(v.literal("left"), v.literal("right")),
      box,
      color: v.string(),
      won: v.union(file, v.null()),
      lost: v.union(file, v.null()),
    }),
    v.object({ type: v.literal("card"), box }),
  );

export const broadcastCommentaryLayoutValidator = v.union(
  v.literal("bar"),
  v.literal("nameplates"),
);

// The page a producer chose, from 1, or the pages an overlay turns by itself.
const broadcastPages = {
  page: v.number(),
  timed: v.union(
    v.null(),
    v.object({
      // Turns through pages 1 to this one.
      pages: v.number(),
      seconds: v.number(),
      startedAt: v.number(),
    }),
  ),
};

export const cardPrintingValidator = v.object({
  printingId: v.string(),
  // The set, collector number and year.
  label: v.string(),
  twoSided: v.boolean(),
});

export const cardFaceValidator = v.union(v.literal("front"), v.literal("back"));

export const featureTableSideValidator = v.union(
  v.literal("left"),
  v.literal("right"),
);

// What an output draws. The kind is also in its URL and picks its query.
export const broadcastContentValidator = v.union(
  v.object({
    kind: v.literal("match"),
    featureTableId: v.id("featureTables"),
  }),
  v.object({ kind: v.literal("timer") }),
  v.object({
    kind: v.literal("commentary"),
    layout: broadcastCommentaryLayoutValidator,
  }),
  v.object({
    kind: v.literal("standings"),
    showDecks: v.boolean(),
    ...broadcastPages,
  }),
  v.object({ kind: v.literal("bracket"), ...broadcastPages }),
  // Follows the table, so it changes with the match and with its sides.
  v.object({
    kind: v.literal("deck"),
    featureTableId: v.id("featureTables"),
    side: featureTableSideValidator,
  }),
  v.object({
    kind: v.literal("card"),
    card: v.union(
      v.null(),
      v.object({
        name: v.string(),
        printingId: v.string(),
        face: cardFaceValidator,
        twoSided: v.boolean(),
      }),
    ),
  }),
);

export const broadcastOutputKindValidator = v.union(
  v.literal("match"),
  v.literal("timer"),
  v.literal("commentary"),
  v.literal("standings"),
  v.literal("bracket"),
  v.literal("deck"),
  v.literal("card"),
);

export const broadcastCommentatorValidator = v.object({
  name: v.string(),
  // A handle or pronouns, under the name on commentary overlays.
  detail: v.optional(v.string()),
});

// Text a producer typed over the live value. Absent shows the live value and
// a blank string hides the field.
export const playerDisplayValidator = v.object({
  name: v.optional(v.string()),
  deck: v.optional(v.string()),
  record: v.optional(v.string()),
});

// Only what a producer changed, so two of them editing one player keep both
// edits. Null goes back to the live value.
export const playerDisplayChangesValidator = v.object({
  name: v.optional(v.union(v.string(), v.null())),
  deck: v.optional(v.union(v.string(), v.null())),
  record: v.optional(v.union(v.string(), v.null())),
});

// Who life and games are counted for. A player typed in without an event has no
// registration, so the place they were typed in stands in for one.
export const tablePlayerIdValidator = v.union(
  v.id("tournamentRegistrations"),
  v.literal("first"),
  v.literal("second"),
);

export const featureMatchValidator = v.object({
  // Null for a Manual Match, whose seats hold all there is to show.
  matchId: v.union(v.id("tournamentMatches"), v.null()),
  // Left then right, as the camera sees them.
  seats: v.array(
    v.object({
      registrationId: tablePlayerIdValidator,
      display: playerDisplayValidator,
    }),
  ),
});

// What a producer types in while a broadcast follows no tournament (CONTEXT.md
// "Manual Event"). Blank text shows nothing.
export const manualEventValidator = v.object({
  name: v.string(),
  round: v.string(),
  bestOf: tournamentPhaseBestOfValidator,
  // Never has a roundId.
  timer: v.union(tournamentRoundTimerValidator, v.null()),
});

// Everything but a start names the clock it was pressed for, by when that clock
// started, so a late press never touches the next round's.
export const manualClockActionValidator = v.union(
  v.object({ kind: v.literal("start"), durationMs: v.number() }),
  v.object({ kind: v.literal("pause"), startedAt: v.number() }),
  v.object({ kind: v.literal("resume"), startedAt: v.number() }),
  v.object({
    kind: v.literal("adjust"),
    startedAt: v.number(),
    deltaMs: v.number(),
  }),
  v.object({ kind: v.literal("clear"), startedAt: v.number() }),
);

// What a connected life tracker sends (shared live-game TrackerAction).
export const trackerActionValidator = v.union(
  v.object({
    kind: v.literal("life"),
    changes: v.array(
      v.object({
        registrationId: tablePlayerIdValidator,
        change: v.number(),
      }),
    ),
  }),
  v.object({
    kind: v.literal("finish"),
    winner: v.union(tablePlayerIdValidator, v.null()),
  }),
);

// A Match Time Extension (see CONTEXT.md) as stored on its match. The timer
// math reads only extensionMs and overtimeCreditMs (shared timer-utils
// extendRoundTimer); the rest is the record of who set it and why. The
// audit log keeps every change; this holds the current value.
export const matchTimeExtensionValidator = v.object({
  extensionMs: v.number(),
  // Overtime the round timer had already run when the extension was first
  // granted, so a grant after base time ran out restarts the match's
  // countdown. Fixed at the first grant; edits keep it.
  overtimeCreditMs: v.number(),
  reason: v.optional(v.string()),
  setByUserId: v.id("users"),
  setAt: v.number(),
});

// The first Swiss phase has at most 16 rounds. Misses are always its
// contiguous prefix, identified by round id so a replacement is never missed.
export const missedRoundsValidator = v.object({
  roundIds: v.array(v.id("tournamentRounds")),
  gameLossesPerRound: v.number(),
});

const awardAuditFields = {
  revisionId: v.id("matchResultRevisions"),
  previousRevisionId: v.union(v.id("matchResultRevisions"), v.null()),
  previousReporterId: v.union(v.id("tournamentRegistrations"), v.null()),
  matchId: v.id("tournamentMatches"),
  roundNumber: v.number(),
  tableNumber: v.union(v.number(), v.null()),
  result: v.array(auditMatchResultLineValidator),
};

// What happened, as a discriminated union so the log view renders each kind
// with full type safety. Events carry enough denormalized context (names,
// round/table numbers, prior results) to reconstruct a dispute without
// joining back to rows that may since have changed.
export const eventStaffRole = v.union(
  v.literal("judge"),
  v.literal("scorekeeper"),
  v.literal("coverage"),
);
export const tournamentActorRole = v.union(
  auditActorRoleValidator,
  v.literal("judge"),
  v.literal("scorekeeper"),
);

export const tournamentAuditEventValidator = v.union(
  v.object({
    type: v.literal("event_staff_changed"),
    action: v.union(v.literal("assigned"), v.literal("revoked")),
    role: eventStaffRole,
    staffId: v.id("users"),
    staffName: v.string(),
    assignmentId: v.id("eventStaff"),
  }),
  v.object({
    type: v.literal("conduct_updated"),
    entryId: v.id("conductEntries"),
  }),
  v.object({
    type: v.literal("player_admitted_late"),
    player: auditPlayerRefValidator,
    by: v.union(v.literal("email"), v.literal("name")),
    reason: v.string(),
    missed: missedRoundsValidator,
  }),
  v.object({
    type: v.literal("match_result_recorded"),
    matchId: v.id("tournamentMatches"),
    roundNumber: v.number(),
    tableNumber: v.union(v.number(), v.null()),
    result: v.array(auditMatchResultLineValidator),
    // The result this one replaced, when the match already had one
    // (player-reported or previously recorded) — the "result edit" case.
    previousResult: v.union(v.array(auditMatchResultLineValidator), v.null()),
  }),
  v.object({
    type: v.literal("match_result_reported"),
    matchId: v.id("tournamentMatches"),
    roundNumber: v.number(),
    tableNumber: v.union(v.number(), v.null()),
    result: v.array(auditMatchResultLineValidator),
  }),
  v.object({
    // A drop during the player's own unfinished match: the awarded
    // concession the drop recorded, alongside the player_dropped event the
    // drop itself logs. The actor is whoever recorded the drop — the player
    // themself or an organizer.
    type: v.literal("match_conceded"),
    matchId: v.id("tournamentMatches"),
    roundNumber: v.number(),
    tableNumber: v.union(v.number(), v.null()),
    // The player whose drop conceded the match.
    player: auditPlayerRefValidator,
    result: v.array(auditMatchResultLineValidator),
  }),
  v.object({
    // An organizer awarded the match against a player without play (see
    // CONTEXT.md "Forfeit"). Like any organizer result it may replace one
    // already recorded, which the event preserves.
    ...awardAuditFields,
    type: v.literal("match_forfeited"),
    // The player the match was awarded against.
    player: auditPlayerRefValidator,
    previousResult: v.union(v.array(auditMatchResultLineValidator), v.null()),
  }),
  v.object({
    // An organizer recorded one or both players of a match as absent (see
    // CONTEXT.md "No-Show"). The drop a no-show carries by default is its
    // own player_dropped event, logged right after this one.
    ...awardAuditFields,
    type: v.literal("match_no_show"),
    dropped: v.array(v.id("tournamentRegistrations")),
    // The absent players: one, or both for a double match loss — which the
    // game counts in `result` (zero all around) cannot say on their own.
    players: v.array(auditPlayerRefValidator),
    previousResult: v.union(v.array(auditMatchResultLineValidator), v.null()),
  }),
  v.object({
    // The match consequence of a disqualification (see CONTEXT.md
    // "Disqualification (DQ)"): the disqualified player's unresolved match
    // in the open round, lost to the opponent. Logged right after the
    // player_disqualified event that caused it. Never an edit: a match that
    // already had a result is left alone.
    ...awardAuditFields,
    type: v.literal("match_lost_to_disqualification"),
    // The disqualified player.
    player: auditPlayerRefValidator,
  }),
  v.object({
    type: v.literal("player_registered"),
    player: auditPlayerRefValidator,
    // Set when a paid event admitted the player free because their
    // convention pass comps it (ADR 0004) — the comped-entry audit trail.
    // Absent on free events and ordinary paid registrations.
    compedByBadge: v.optional(v.boolean()),
  }),
  v.object({
    // registerSelf under organizer approval: the player filed a "pending"
    // application instead of taking a seat; the review decision that follows
    // gets its own event (registration_approved/rejected/waitlisted).
    type: v.literal("registration_requested"),
    player: auditPlayerRefValidator,
  }),
  v.object({
    // An organizer seated the player directly (enrollPlayerByEmail /
    // addGuest in model/roster.ts): no application, no approval, and on a
    // paid event no order — the organizer's enrollment is the admission
    // decision, and any fee was settled outside the app.
    type: v.literal("player_enrolled"),
    // Labelled from the row's stamp: the typed name for a guest added by
    // name; for an email enrollment the organizer label, which is the email
    // until the entry has a name (organizer-only log).
    player: auditPlayerRefValidator,
    // Which organizer action seated the entry: "email" (Enroll player — the
    // entry awaits player details until the player signs in or the
    // organizer names them) or "name" (Add guest).
    by: v.union(v.literal("email"), v.literal("name")),
  }),
  v.object({
    // An organizer gave an entry awaiting player details its name for this
    // event ("Continue as guest", model/roster.ts continueAsGuest). The
    // player ref carries the new name; previousLabel is what the row was
    // labelled by before (the enrollment email, or null).
    type: v.literal("player_named"),
    player: auditPlayerRefValidator,
    previousLabel: v.union(v.string(), v.null()),
  }),
  v.object({
    type: v.literal("decklist_policy_changed"),
    previous: v.optional(
      v.object({ enforced: v.boolean(), format: tournamentFormatValidator }),
    ),
    enforced: v.boolean(),
    format: tournamentFormatValidator,
  }),
  v.object({
    type: v.literal("decklist_settings_changed"),
    format: tournamentFormatValidator,
    enforced: v.boolean(),
    wasEnabled: v.boolean(),
    enabled: v.boolean(),
    previous: v.union(v.number(), v.null()),
    deadline: v.union(v.number(), v.null()),
  }),
  v.object({
    type: v.literal("check_in_setting_changed"),
    enabled: v.boolean(),
  }),
  v.object({
    type: v.literal("attendance_changed"),
    player: auditPlayerRefValidator,
    previous: v.union(attendanceDecisionValidator, v.null()),
    decision: v.union(attendanceDecisionValidator, v.null()),
  }),
  v.object({
    type: v.literal("decklist_exception"),
    player: auditPlayerRefValidator,
    exception: decklistExceptionValidator,
    removed: v.boolean(),
  }),
  v.object({
    type: v.literal("decklist_submitted"),
    verdict: decklistVerdict,
    correctionReason: v.optional(v.string()),
    player: auditPlayerRefValidator,
    // Keep the verdict and counts after a resubmission without retaining card names or paste text.
    maindeckCardCount: v.number(),
    sideboardCardCount: v.number(),
    // False for the first submission, true when it replaced an earlier list —
    // the resubmissions are the rows deck-check disputes care about.
    isUpdate: v.boolean(),
  }),
  v.object({
    type: v.literal("registration_cancelled"),
    voidedAttendance: v.optional(attendanceKindValidator),
    player: auditPlayerRefValidator,
  }),
  v.object({
    type: v.literal("registration_approved"),
    player: auditPlayerRefValidator,
    // The admission state the approval lifted the entry out of — an approved
    // application ("pending"), a waitlist promotion ("waitlisted"), or a
    // reversed rejection ("rejected") — so the log tells which decision was
    // made without joining back to the row. Exactly
    // registrationApproveEffect's arms: a confirmed or cancelled row has
    // nothing to approve.
    previousEntryStatus: v.union(
      v.literal("pending"),
      v.literal("waitlisted"),
      v.literal("rejected"),
    ),
    // Set when the approval seated the player free on a paid event because
    // their convention pass comps it (ADR 0004) — instead of requesting the
    // entry payment.
    compedByBadge: v.optional(v.boolean()),
  }),
  v.object({
    type: v.literal("registration_rejected"),
    voidedAttendance: v.optional(attendanceKindValidator),
    player: auditPlayerRefValidator,
    // What the rejection did: declined an application ("pending"/
    // "waitlisted"), removed a confirmed player and released their seat
    // ("confirmed"), or barred a cancelled row from re-entering
    // ("cancelled"). Never "rejected": rejecting twice is a refused no-op,
    // not a second decision.
    previousEntryStatus: v.union(
      v.literal("pending"),
      v.literal("waitlisted"),
      v.literal("confirmed"),
      v.literal("cancelled"),
    ),
  }),
  v.object({
    type: v.literal("registration_waitlisted"),
    player: auditPlayerRefValidator,
  }),
  v.object({
    type: v.literal("player_dropped"),
    voidedAttendance: v.optional(attendanceKindValidator),
    player: auditPlayerRefValidator,
  }),
  v.object({
    type: v.literal("player_disqualified"),
    table: v.optional(
      v.object({
        roundId: v.id("tournamentRounds"),
        roundNumber: v.number(),
        tableNumber: v.optional(v.number()),
      }),
    ),
    player: auditPlayerRefValidator,
    previousStatus: tournamentParticipationStatusValidator,
    reason: v.string(),
    voidedAttendance: v.optional(attendanceKindValidator),
    matchId: v.union(v.id("tournamentMatches"), v.null()),
    previousRevisionId: v.union(v.id("matchResultRevisions"), v.null()),
  }),
  v.object({
    type: v.literal("player_reinstated"),
    player: auditPlayerRefValidator,
    // Set when the restore reseated the player free on a paid event because
    // their convention pass comps it (ADR 0004) — instead of requesting a
    // new entry payment.
    compedByBadge: v.optional(v.boolean()),
  }),
  v.object({ type: v.literal("tournament_published") }),
  v.object({
    type: v.literal("player_meeting_started"),
    phaseOrder: v.number(),
    playerCount: v.number(),
  }),
  v.object({
    type: v.literal("draft_started"),
    phaseOrder: v.number(),
    playerCount: v.number(),
    podCount: v.number(),
  }),
  v.object({
    type: v.literal("deck_building_started"),
    phaseOrder: v.number(),
    durationMs: v.number(),
  }),
  v.object({ type: v.literal("draft_undone"), phaseOrder: v.number() }),
  v.object({
    // Null when the event had never set one (the platform default applied).
    type: v.literal("build_duration_changed"),
    previousDurationMs: v.union(v.number(), v.null()),
    durationMs: v.number(),
  }),
  v.object({ type: v.literal("tournament_started"), playerCount: v.number() }),
  v.object({
    type: v.literal("round_started"),
    roundId: v.id("tournamentRounds"),
    roundNumber: v.number(),
    playerCount: v.number(),
  }),
  v.object({
    // An organizer explicitly published a round's held pairings
    // (publishPairings). Auto-publication at pairing time and the
    // publish-on-complete safety net are part of round_started /
    // round_completed and log no row of their own.
    type: v.literal("pairings_published"),
    roundId: v.id("tournamentRounds"),
    roundNumber: v.number(),
  }),
  v.object({
    type: v.literal("reminder_schedule_changed"),
    minutes: v.union(v.number(), v.null()),
  }),
  v.object({
    // The default length new round timers start with changed. Null when the
    // event had never set one (the platform default applied).
    type: v.literal("round_duration_changed"),
    previousDurationMs: v.union(v.number(), v.null()),
    durationMs: v.number(),
  }),
  v.object({
    // An organizer timer control (model/timer.ts), with the stored timer
    // anchors before and after — null where no timer existed. Lifecycle
    // cleanup of the timer (round completion, rewind, cancellation) belongs
    // to the enclosing lifecycle event and never logs this.
    type: v.literal("round_timer_changed"),
    operation: v.union(
      v.literal("started"),
      v.literal("paused"),
      v.literal("resumed"),
      v.literal("adjusted"),
      v.literal("cleared"),
    ),
    previousTimer: v.union(tournamentRoundTimerValidator, v.null()),
    timer: v.union(tournamentRoundTimerValidator, v.null()),
  }),
  v.object({
    type: v.literal("table_changed"),
    roundId: v.id("tournamentRounds"),
    roundNumber: v.number(),
    matchId: v.id("tournamentMatches"),
    from: v.number(),
    to: v.number(),
    swappedMatchId: v.union(v.id("tournamentMatches"), v.null()),
  }),
  v.object({
    type: v.literal("table_status_changed"),
    matchId: v.id("tournamentMatches"),
    roundId: v.id("tournamentRounds"),
    roundNumber: v.number(),
    tableNumber: v.number(),
    empty: v.boolean(),
    note: v.optional(v.string()),
  }),
  v.object({
    // Staff set, changed, or removed one match's time extension
    // (model/timer.ts). Null on the side where no extension existed, so a
    // grant has a null previous value and a removal a null new one.
    type: v.literal("match_time_extension_changed"),
    roundId: v.id("tournamentRounds"),
    roundNumber: v.number(),
    tableNumber: v.union(v.number(), v.null()),
    players: v.array(auditPlayerRefValidator),
    previousExtensionMs: v.union(v.number(), v.null()),
    extensionMs: v.union(v.number(), v.null()),
    reason: v.union(v.string(), v.null()),
  }),
  v.object({
    // An organizer broke a pairing before the round's pairings were
    // published, freeing its players for manual re-pairing
    // (model/manualPairing.ts).
    type: v.literal("pairing_broken"),
    roundId: v.id("tournamentRounds"),
    roundNumber: v.number(),
    tableNumber: v.union(v.number(), v.null()),
    // One entry per freed seat: two for a contested pairing, one for a bye.
    players: v.array(auditPlayerRefValidator),
    wasBye: v.boolean(),
  }),
  v.object({
    // An organizer manually paired unpaired players before the round's
    // pairings were published: two players against each other, or one
    // awarded a bye (isBye, with a single players entry and no table).
    type: v.literal("pairing_created"),
    roundId: v.id("tournamentRounds"),
    roundNumber: v.number(),
    tableNumber: v.union(v.number(), v.null()),
    players: v.array(auditPlayerRefValidator),
    isBye: v.boolean(),
  }),
  v.object({
    type: v.literal("standings_released"),
    roundId: v.id("tournamentRounds"),
    roundNumber: v.number(),
    final: v.boolean(),
  }),
  v.object({
    type: v.literal("round_completed"),
    roundId: v.id("tournamentRounds"),
    roundNumber: v.number(),
  }),
  v.object({
    type: v.literal("round_rewound"),
    removedRoundId: v.id("tournamentRounds"),
    removedRoundNumber: v.number(),
    reopenedRoundId: v.union(v.id("tournamentRounds"), v.null()),
    reopenedRoundNumber: v.union(v.number(), v.null()),
  }),
  v.object({ type: v.literal("registration_closed") }),
  v.object({ type: v.literal("roster_exported"), count: v.number() }),
  v.object({ type: v.literal("tournament_completed") }),
  v.object({ type: v.literal("tournament_cancelled") }),
  v.object({
    // A player's entry-fee payment completed (fulfilled by webhook). Whether
    // it seated them is the accompanying event: player_registered when it
    // did, refund_issued (seat_unavailable) when the seat was gone.
    type: v.literal("payment_completed"),
    player: auditPlayerRefValidator,
    totalCents: v.number(),
  }),
  v.object({
    type: v.literal("payment_failed"),
    player: auditPlayerRefValidator,
  }),
  v.object({
    // The order's Checkout Session expired unpaid. A direct registration
    // closes with it; a post-approval order stays payable.
    type: v.literal("payment_expired"),
    player: auditPlayerRefValidator,
  }),
  v.object({
    // An organizer approved an application on a paid event: no seat yet —
    // the approval requests payment, and the seat is taken when it lands.
    type: v.literal("payment_requested"),
    player: auditPlayerRefValidator,
    totalCents: v.number(),
  }),
  v.object({
    type: v.literal("refund_issued"),
    player: auditPlayerRefValidator,
    kind: paymentRefundKindValidator,
    reason: paymentRefundReasonValidator,
    amountCents: v.number(),
  }),
  v.object({
    // The refund executor could not establish the Stripe outcome
    // (payments/refunds.ts): the money may or may not have moved, and the
    // refund waits on the payout page for a status check against Stripe's
    // record or the webhook's report.
    type: v.literal("refund_stalled"),
    player: auditPlayerRefValidator,
    amountCents: v.number(),
  }),
  v.object({
    // Stripe definitively returned nothing for this refund.
    type: v.literal("refund_failed"),
    player: auditPlayerRefValidator,
    amountCents: v.number(),
  }),
  v.object({
    // The completed tournament's entry fees were transferred to the
    // organization (net of organizer-absorbed refund fees).
    type: v.literal("payout_sent"),
    netCents: v.number(),
  }),
  v.object({
    type: v.literal("payout_failed"),
  }),
  v.object({
    // The player's card issuer opened a dispute on their entry payment; the
    // order is excluded from the payout while it stands.
    type: v.literal("order_disputed"),
    player: auditPlayerRefValidator,
  }),
);

// A badge holder referenced by a convention audit event. Mirrors
// auditPlayerRefValidator with the convention registration id.
const conventionAuditPlayerRefValidator = v.object({
  registrationId: v.id("conventionRegistrations"),
  playerName: v.union(v.string(), v.null()),
});

// What happened at the convention level. Deliberately a parallel union to
// tournamentAuditEventValidator rather than a generalization of it: the two
// logs share payment/refund/payout shapes but diverge everywhere else, and a
// shared union would couple every tournament log render to convention-only
// arms (and vice versa).
export const conventionAuditEventValidator = v.union(
  v.object({
    type: v.literal("badge_registered"),
    player: conventionAuditPlayerRefValidator,
  }),
  v.object({
    // An organizer added a Guest. The ticket is denormalized as it stood:
    // its name and price stay editable afterwards.
    type: v.literal("badge_enrolled"),
    player: conventionAuditPlayerRefValidator,
    ticketTypeName: v.string(),
    // Present for a paid ticket: the fee the organizer settles themself.
    organizerSettledFeeCents: v.optional(v.number()),
  }),
  v.object({
    type: v.literal("badge_cancelled"),
    player: conventionAuditPlayerRefValidator,
  }),
  v.object({
    // Organizer removed a confirmed badge (the convention counterpart of
    // removing a confirmed player).
    type: v.literal("badge_removed"),
    player: conventionAuditPlayerRefValidator,
  }),
  // The review flow's lines, worded as the tournament log words them.
  v.object({
    type: v.literal("badge_requested"),
    player: conventionAuditPlayerRefValidator,
  }),
  v.object({
    type: v.literal("badge_waitlisted"),
    player: conventionAuditPlayerRefValidator,
  }),
  v.object({
    // On a paid ticket this asks for payment. The badge is confirmed, and
    // badge_registered logged, when the payment lands.
    type: v.literal("badge_approved"),
    player: conventionAuditPlayerRefValidator,
    previousEntryStatus: v.union(
      v.literal("pending"),
      v.literal("waitlisted"),
      v.literal("rejected"),
    ),
  }),
  v.object({
    type: v.literal("badge_rejected"),
    player: conventionAuditPlayerRefValidator,
    previousEntryStatus: v.union(
      v.literal("pending"),
      v.literal("waitlisted"),
      v.literal("confirmed"),
      v.literal("cancelled"),
    ),
  }),
  v.object({
    type: v.literal("payment_requested"),
    player: conventionAuditPlayerRefValidator,
    totalCents: v.number(),
  }),
  v.object({
    type: v.literal("tournament_attached"),
    tournamentId: v.id("tournaments"),
    // Denormalized so the log stays readable after a detach or delete.
    tournamentName: v.string(),
  }),
  v.object({
    type: v.literal("tournament_detached"),
    tournamentId: v.id("tournaments"),
    tournamentName: v.string(),
  }),
  v.object({ type: v.literal("convention_published") }),
  v.object({ type: v.literal("convention_completed") }),
  v.object({ type: v.literal("convention_cancelled") }),
  // The payment/refund/payout arms mirror the tournament log's shapes so the
  // shared payment engine can emit either through one seam
  // (model/paidEvents.ts).
  v.object({
    type: v.literal("payment_completed"),
    player: conventionAuditPlayerRefValidator,
    totalCents: v.number(),
  }),
  v.object({
    type: v.literal("payment_failed"),
    player: conventionAuditPlayerRefValidator,
  }),
  v.object({
    type: v.literal("payment_expired"),
    player: conventionAuditPlayerRefValidator,
  }),
  v.object({
    type: v.literal("refund_issued"),
    player: conventionAuditPlayerRefValidator,
    kind: paymentRefundKindValidator,
    reason: paymentRefundReasonValidator,
    amountCents: v.number(),
  }),
  v.object({
    type: v.literal("refund_stalled"),
    player: conventionAuditPlayerRefValidator,
    amountCents: v.number(),
  }),
  v.object({
    type: v.literal("refund_failed"),
    player: conventionAuditPlayerRefValidator,
    amountCents: v.number(),
  }),
  v.object({
    type: v.literal("payout_sent"),
    netCents: v.number(),
  }),
  v.object({
    type: v.literal("payout_failed"),
  }),
  v.object({
    type: v.literal("order_disputed"),
    player: conventionAuditPlayerRefValidator,
  }),
);
