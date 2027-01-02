import { registrationAnswers, registrationFields } from "./registrationValues";
import * as push from "./pushValues";
import {
  ownerId,
  fact,
  state,
  outcome,
  suppression,
  confirmation,
} from "./outboxValues";
import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import { subject, change } from "./conductValues";

import {
  publicationSettings,
  releasedStanding,
  venueAddress,
  missedRoundsValidator,
  attendanceDecisionValidator,
  missedCheckInValidator,
  attendanceTotalsValidator,
  auditActorRoleValidator,
  conventionAuditEventValidator,
  conventionLifecycleValidator,
  eventPayoutStatusValidator,
  invitationStatusValidator,
  matchResultKindValidator,
  matchResultLineValidator,
  orderAmountBreakdownValidator,
  paymentOrderPurposeValidator,
  paymentOrderStatusValidator,
  paymentRefundKindValidator,
  paymentRefundReasonValidator,
  paymentRefundStatusValidator,
  participationCountsValidator,
  payoutTransferStatusValidator,
  tournamentPhaseBestOfValidator,
  membershipStatusValidator,
  organizationReviewStatusValidator,
  organizationStatusValidator,
  organizerInviteRoleValidator,
  organizerRoleValidator,
  stripeTransfersCapabilityStatusValidator,
  tournamentFormatValidator,
  tournamentVisibilityValidator,
  tournamentLifecycleValidator,
  registrationState,
  tournamentEntryStatusValidator,
  tournamentParticipationStatusValidator,
  tournamentPhaseStatusValidator,
  tournamentPhaseTypeValidator,
  tournamentPhaseRoundModeValidator,
  tournamentPhaseCutoffValidator,
  playerMeetingStatusValidator,
  draftStatusValidator,
  decklistCardEntryValidator,
  cardEntry,
  decklistVerdict,
  reviewFlagValidator,
  decklistExceptionValidator,
  tournamentAuditEventValidator,
  tournamentRoundStatusValidator,
  tournamentRoundTimerValidator,
  tournamentMatchStatusValidator,
  matchTallyFields,
  matchTimeExtensionValidator,
  onDemandHoursValidator,
  userProfileVisibilityValidator,
  playerNamesValidator,
} from "./validators";

// Only the server supplies catalog spellings, never the editor or paste.
const savedCardValidator = decklistCardEntryValidator.extend({
  catalogName: v.optional(v.string()),
});

const decklistContents = {
  // Immutable for this revision. Reads also check against the current policy.
  verdict: decklistVerdict,
  // Player-facing label for the deck (e.g. "Boros Burn"). Absent when the
  // player didn't name it.
  deckName: v.optional(v.string()),
  maindeck: v.array(decklistCardEntryValidator),
  // Constructed sideboards are 0–15 cards; for limited (sealed/draft) this
  // holds the rest of the pool. Size rules are per-format submission-time
  // validation, not schema shape.
  sideboard: v.array(decklistCardEntryValidator),
  // Submitted spelling of the sideboard row containing the declared copy.
  companion: v.optional(v.string()),
  // The submission exactly as the player typed or pasted it (ordering,
  // set codes, comments), so the editor round-trips their input and
  // disputes can reference the original text. Absent when the list was
  // built structurally rather than from text.
  rawText: v.optional(v.string()),
  updatedAt: v.number(),
};

const deliveryFields = {
  eventId: v.id("domainEvents"),
  state,
  handoffs: v.number(),
  retryNotBefore: v.optional(v.number()),
  dueAt: v.optional(v.number()),
  expiresAt: v.number(),
  attempt: v.number(),
  suppression: v.optional(suppression),
  confirmation: v.optional(confirmation),
};

const eventVenue = {
  venueId: v.optional(v.id("venues")),
  venue: v.optional(venueAddress),
  cityKey: v.optional(v.string()),
  timeZone: v.string(),
};

export default defineSchema({
  venues: defineTable({
    organizationId: v.id("organizations"),
    address: venueAddress,
    timeZone: v.string(),
  }).index("by_organizationId", ["organizationId"]),
  organizerFavorites: defineTable({
    organizationId: v.id("organizations"),
    userId: v.id("users"),
    participantId: v.id("participants"),
  }).index("by_organizationId_and_userId_and_participantId", [
    "organizationId",
    "userId",
    "participantId",
  ]),
  notificationSettings: defineTable({
    userId: v.id("users"),
    preferences: push.preferences,
  }).index("by_userId", ["userId"]),
  notificationOverrides: defineTable({
    userId: v.id("users"),
    ownerId: push.ownerId,
    channels: push.channels,
  })
    .index("by_ownerId", ["ownerId"])
    .index("by_userId_and_ownerId", ["userId", "ownerId"]),
  pushDevices: defineTable({
    userId: v.id("users"),
    installation: v.string(),
    token: v.optional(v.string()),
    ...push.device.fields,
    tokenVersion: v.number(),
    priority: v.number(),
  })
    .index("by_installation", ["installation"])
    .index("by_token", ["token"])
    .index("by_userId_and_priority", ["userId", "priority"]),

  // Immutable transition log. The stream is the affected registration, match,
  // round or event. Versions order recurring changes even in one millisecond.
  domainEvents: defineTable({
    ownerId,
    stream: v.string(),
    version: v.number(),
    occurredAt: v.number(),
    schemaVersion: v.literal(1),
    correlationId: v.string(),
    fact,
  })
    .index("by_ownerId", ["ownerId"])
    .index("by_stream_and_version", ["stream", "version"])
    .index("by_stream_and_fact_kind", ["stream", "fact.kind"]),

  outboxConsumers: defineTable({
    ownerId: v.id("tournaments"),
    eventId: v.id("domainEvents"),
    consumer: v.union(
      v.literal("pairing_push"),
      v.literal("result_deadline"),
      v.literal("start_push"),
      v.literal("round_push"),
      v.literal("check_in_push"),
    ),
    cursor: v.union(v.string(), v.null()),
    dueAt: v.optional(v.number()),
  })
    .index("by_ownerId", ["ownerId"])
    .index("by_dueAt", ["dueAt"]),

  // Synthetic, account-bound installations for capture only. No device tokens.
  captureRoutes: defineTable({
    ownerId: v.id("tournaments"),
    registrationId: v.id("tournamentRegistrations"),
    userId: v.id("users"),
    participantId: v.id("participants"),
    tokenVersion: v.number(),
    enabled: v.boolean(),
    afterPublication: v.number(),
    response: outcome,
    retryAfterMs: v.optional(v.number()),
  })
    .index("by_ownerId", ["ownerId"])
    .index("by_registrationId", ["registrationId"]),

  deliveries: defineTable(
    v.union(
      v.object({
        ...deliveryFields,
        ownerId: v.id("tournaments"),
        channel: v.literal("push"),
        notice: push.deliveryNotice,
        userId: v.id("users"),
        reference: v.string(),
        combined: v.optional(v.boolean()),
        renderedNotice: v.optional(push.deliveryNotice),
        schedule: v.optional(v.string()),
        simulated: v.boolean(),
        retryIndividually: v.optional(v.boolean()),
        registrationId: v.id("tournamentRegistrations"),
        // Absent only when asking a player to check in, before any round.
        roundId: v.optional(v.id("tournamentRounds")),
        matchId: v.optional(v.id("tournamentMatches")),
        installationId: push.installationId,
        tokenVersion: v.number(),
      }),
      v.object({
        ...deliveryFields,
        ownerId: v.union(v.id("tournaments"), v.id("organizations")),
        channel: v.literal("email"),
        mode: v.union(v.literal("capture"), v.literal("resend")),
      }),
    ),
  )
    .index("by_ownerId", ["ownerId"])
    .index("by_reference", ["reference"])
    .index("by_roundId_and_registrationId_and_channel_and_notice_and_matchId", [
      "roundId",
      "registrationId",
      "channel",
      "notice",
      "matchId",
    ])
    .index("by_channel_and_state_and_dueAt", ["channel", "state", "dueAt"]),
  deliveryAttempts: defineTable({
    ownerId: v.union(v.id("tournaments"), v.id("organizations")),
    deliveryId: v.id("deliveries"),
    attempt: v.number(),
    installationId: v.optional(push.installationId),
    tokenVersion: v.optional(v.number()),
    startedAt: v.number(),
    handoffAt: v.optional(v.number()),
    capture: v.optional(
      v.object({ round: v.number(), table: v.union(v.number(), v.null()) }),
    ),
    finishedAt: v.optional(v.number()),
    outcome: v.optional(
      v.union(outcome, v.literal("abandoned"), v.literal("suppressed")),
    ),
    providerRef: v.optional(v.string()),
    retryAt: v.optional(v.number()),
    confirmation: v.optional(confirmation),
  })
    .index("by_ownerId", ["ownerId"])
    .index("by_deliveryId_and_attempt", ["deliveryId", "attempt"]),
  // When each channel next looks for lost workers, while it has leases out. One
  // row per channel, so a pool that empties and fills again keeps its watch.
  deliveryWatches: defineTable({
    channel: v.union(v.literal("push"), v.literal("email")),
    at: v.number(),
  }).index("by_channel", ["channel"]),

  // One active release and its compressed download, replaced together.
  cardPreviews: defineTable({ contentHash: v.string(), gzip: v.bytes() }),
  cardReleases: defineTable({
    // Absent until the first compressed publication on an existing deployment.
    contentHash: v.optional(v.string()),
    delayed: v.optional(v.boolean()),
    // The newest export that failed to import, while this release is older.
    // It stays delayed until an export at least that new is in place.
    missed: v.optional(v.number()),
    version: v.string(),
    updatedAt: v.number(),
    source: v.string(),
    counts: v.array(v.number()),
    // Which cardEntries rows belong to this release.
    generation: v.number(),
    // Set until recheckActive has reached every event in use.
    rechecking: v.optional(v.boolean()),
  }),
  // One row per accepted card name or alias. A whole catalog exceeds one
  // transaction, so each import writes a new generation in batches and the
  // release switches to it atomically. Readers never see a partial import.
  cardEntries: defineTable(cardEntry.extend({ generation: v.number() })).index(
    "by_generation_and_nameKey",
    ["generation", "nameKey"],
  ),

  users: defineTable({
    tokenIdentifier: v.string(),
    // Human-facing, URL-safe player identifier so profile URLs never expose the
    // Convex document id. A random number (model/publicCodes.ts), and the
    // stable key of each tiebreakRandom.
    publicCode: v.number(),
    // Whether the public profile page (users/$publicCode) is visible to anyone.
    // Optional: readers treat a missing value as "public" (see getPublicPlayer),
    // and upsertUser sets it explicitly for new users.
    profileVisibility: v.optional(userProfileVisibilityValidator),
    // Whether the profile page shows past tournament results. Lets a player
    // keep their profile card visible while hiding their history. Optional with
    // the same missing-means-"public" reading as profileVisibility.
    historyVisibility: v.optional(userProfileVisibilityValidator),
    // The provider's verified email, stored normalized (model/users.ts
    // upsertUser applies normalizeEmail) so it is an exact key: organizer
    // enrollment by email resolves an existing account through by_email
    // with the same normalized form invitations and guest claims match on.
    email: v.optional(v.string()),
    // The name other players see, required so the name an entry's stamps copy
    // (registrationNameStamp) is never cleared from under a roster or
    // standings. Derived from playerNames once the player has chosen them
    // (listedName), which the apps require before filing the account. An
    // account filed any other way has the provider's name until then: a first
    // sign-in without a usable one is refused, and a later one keeps the
    // stored name (model/users.ts upsertUser).
    name: v.string(),
    // The player's own choices from account setup (CONTEXT.md "Player Name").
    // Absent until setup is finished. The real name of a player listed
    // by username reaches that player and the organizers of their events only.
    playerNames: v.optional(playerNamesValidator),
    // Lowercased playerNames.username, set with it. Unique per account.
    usernameKey: v.optional(v.string()),
    avatarUrl: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index("by_tokenIdentifier", ["tokenIdentifier"])
    .index("by_publicCode", ["publicCode"])
    .index("by_usernameKey", ["usernameKey"])
    .index("by_email", ["email"]),

  organizations: defineTable({
    name: v.string(),
    slug: v.string(),
    profileImageStorageId: v.optional(v.id("_storage")),
    createdBy: v.id("users"),
    status: organizationStatusValidator,
    // Restoring an archived workspace for payment recovery must not
    // resurrect invitations or their pending email.
    invitationEpoch: v.optional(v.number()),
    // Operator review of the name (model/organizationReview.ts).
    reviewStatus: organizationReviewStatusValidator,
    // Counts the names this organization has requested, and never goes back,
    // so a decision can say exactly which one it is about.
    reviewRequest: v.optional(v.number()),
    // Set while a name waits for a decision. Orders the queue.
    reviewRequestedAt: v.optional(v.number()),
    // The new name an approved organization has asked for.
    pendingName: v.optional(v.string()),
    // Why the last requested name was rejected. Shown to organizers.
    reviewNote: v.optional(v.string()),
    // Set while the operator has suspended the organization. Shown to its
    // members.
    suspensionReason: v.optional(v.string()),
    // nameKey (model/nameChecks.ts) of the approved name. Finds lookalikes.
    approvedNameKey: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index("by_reviewRequestedAt", ["reviewRequestedAt"])
    .index("by_approvedNameKey", ["approvedNameKey"]),

  // One row per operator decision, kept as a record of who decided and why.
  organizationReviews: defineTable({
    organizationId: v.id("organizations"),
    name: v.string(),
    decision: v.union(
      v.literal("approved"),
      v.literal("rejected"),
      v.literal("suspended"),
      v.literal("reinstated"),
    ),
    reviewer: v.string(),
    reason: v.optional(v.string()),
  }).index("by_organizationId_and_decision", ["organizationId", "decision"]),

  // One row per closed event with unfinished payments. Keep this separate
  // from public event documents and independent of organization history size.
  organizationPaymentHolds: defineTable({
    organizationId: v.id("organizations"),
    eventId: v.union(v.id("tournaments"), v.id("conventions")),
  })
    .index("by_organizationId", ["organizationId"])
    .index("by_eventId", ["eventId"]),

  organizationMemberships: defineTable({
    organizationId: v.id("organizations"),
    userId: v.id("users"),
    email: v.optional(v.string()),
    role: organizerRoleValidator,
    status: membershipStatusValidator,
    updatedAt: v.number(),
  })
    // Kept: listMembers pages members in the order they joined.
    // eslint-disable-next-line @convex-dev/no-duplicate-indexes
    .index("by_organizationId", ["organizationId"])
    .index("by_organizationId_and_userId_and_status", [
      "organizationId",
      "userId",
      "status",
    ])
    .index("by_userId_and_status", ["userId", "status"]),

  personalInvitations: defineTable({
    listName: v.optional(v.string()),
    inviteeName: v.optional(v.string()),
    acceptedAt: v.optional(v.number()),
    acceptedBy: v.optional(v.id("users")),
    ownerId: v.id("tournaments"),
    email: v.string(),
    reference: v.string(),
    status: v.union(
      v.literal("draft"),
      v.literal("pending"),
      v.literal("expired"),
      v.literal("revoked"),
    ),
    expiresAt: v.number(),
    version: v.number(),
    lastStart: v.optional(v.id("domainEvents")),
    draftsSeated: v.optional(v.number()),
    deliveryId: v.optional(v.id("deliveries")),
  })
    // Kept: the organizer's list pages invitations newest first.
    // eslint-disable-next-line @convex-dev/no-duplicate-indexes
    .index("by_ownerId", ["ownerId"])
    .index("by_ownerId_and_email", ["ownerId", "email"])
    .index("by_ownerId_and_listName", ["ownerId", "listName"])
    .index("by_reference", ["reference"]),

  invitationSuppressions: defineTable({ email: v.string() }).index("by_email", [
    "email",
  ]),

  organizationInvitations: defineTable({
    organizationId: v.id("organizations"),
    email: v.string(),
    invitationEpoch: v.optional(v.number()),
    requiresVerifiedEmail: v.optional(v.boolean()),
    role: organizerInviteRoleValidator,
    status: invitationStatusValidator,
    invitedBy: v.id("users"),
    deliveryId: v.optional(v.id("deliveries")),
    updatedAt: v.number(),
  })
    // Kept: listInvitations pages invitations newest first.
    // eslint-disable-next-line @convex-dev/no-duplicate-indexes
    .index("by_organizationId", ["organizationId"])
    .index("by_email_and_status_and_requiresVerifiedEmail", [
      "email",
      "status",
      "requiresVerifiedEmail",
    ])
    .index("by_organizationId_and_email_and_status", [
      "organizationId",
      "email",
      "status",
    ]),

  // One row per organization that has started Stripe Connect onboarding: the
  // connected account identity plus a capability snapshot from the last
  // retrieve. Kept off the organization document because every organizer
  // surface subscribes to that doc, while this row changes on sync cadence
  // and is read only by payment surfaces. Money movement never trusts the
  // snapshot — the payout action re-checks the live capability first.
  organizationStripeAccounts: defineTable({
    organizationId: v.id("organizations"),
    stripeAccountId: v.string(),
    // The account's Accounts v2 identity.country, fixed at creation; one of
    // SUPPORTED_STRIPE_COUNTRIES (shared/payment-fees).
    country: v.string(),
    transfersCapabilityStatus: stripeTransfersCapabilityStatusValidator,
    // Denormalized transfersCapabilityStatus === "active" so guards and UI
    // read one boolean.
    payoutsReady: v.boolean(),
    // When the stored snapshot's Stripe read began; absent until the first
    // sync (the row is created "pending" before any read). The model-layer
    // writer uses it as a freshness guard against out-of-order syncs.
    lastSyncedAt: v.optional(v.number()),
    createdBy: v.id("users"),
    updatedAt: v.number(),
  })
    .index("by_organizationId", ["organizationId"])
    .index("by_stripeAccountId", ["stripeAccountId"]),

  // One row per entry-fee payment attempt chain (TODO.md §9: order, payment,
  // and refund records separate from registration status). The registration
  // stays "pending" while an order is live — the joined order is what
  // disambiguates "awaiting review" from "awaiting payment" — and the
  // Checkout webhook is the only thing that seats a paid player. The
  // amountBreakdown is snapshotted at creation and never recomputed. The
  // Stripe transfer_group is derived (`order:{_id}`, model/payments.ts), not
  // stored.
  // Orders belong to exactly one paid event — a tournament entry fee or a
  // convention badge fee. Exactly one of tournamentId/conventionId is set,
  // matching registrationId's table; createEntryOrder (model/payments.ts) is
  // the single insertion point that enforces the pairing, and every reader
  // decodes the pair through model/paidEventOwner.ts, the one validated
  // parser.
  paymentOrders: defineTable({
    offerExpiresAt: v.optional(v.number()),
    offerGeneration: v.optional(v.number()),
    tournamentId: v.optional(v.id("tournaments")),
    conventionId: v.optional(v.id("conventions")),
    organizationId: v.id("organizations"),
    registrationId: v.union(
      v.id("tournamentRegistrations"),
      v.id("conventionRegistrations"),
    ),
    participantId: v.id("participants"),
    // The pass a badge order pays for; set exactly when conventionId is
    // (createEntryOrder enforces the pairing). It scopes the per-type price
    // freeze (requireTicketTypePriceEditable) and the delete guard in
    // model/ticketTypes.ts.
    ticketTypeId: v.optional(v.id("conventionTicketTypes")),
    // The paying account. Paid registration is self-serve only, so unlike
    // registrations an order always has a user.
    userId: v.id("users"),
    purpose: paymentOrderPurposeValidator,
    amountBreakdown: orderAmountBreakdownValidator,
    status: paymentOrderStatusValidator,
    // Monotonic checkout-attempt counter, bumped by beginEntryCheckout. It is
    // the Stripe idempotency scope (each begin mints a distinct session even
    // when two begins share a wall-clock millisecond) and the attach
    // compare-and-set token (a stale action can never attach over a newer
    // attempt's session).
    checkoutAttempt: v.optional(v.number()),
    stripeCheckoutSessionId: v.optional(v.string()),
    // The session a begin detached but no action has yet proven dead. It
    // keeps the supersede honest across retries: while set, every new
    // checkout must expire (or verify expired) this session before minting a
    // replacement, so a completed-but-unfulfilled charge can never be paid
    // over twice. Cleared when a replacement session attaches.
    supersededSessionId: v.optional(v.string()),
    stripePaymentIntentId: v.optional(v.string()),
    // Set when Checkout holds the card instead of charging it (an on-demand
    // event). Follows what Stripe holds (payments/holds.ts).
    hold: v.optional(
      v.union(v.literal("requested"), v.literal("held"), v.literal("settled")),
    ),
    // The opening time its latest checkout holds the card from, unset when that
    // checkout charges at once. Each Checkout Session also carries its own.
    holdDay: v.optional(v.number()),
    // source_transaction for the payout transfer (phase E).
    stripeChargeId: v.optional(v.string()),
    // Reporting only. Settlement always uses the original amountBreakdown.
    chargeFee: v.optional(
      v.object({
        chargeId: v.string(),
        paymentIntentId: v.string(),
        balanceTransactionId: v.string(),
        totalCents: v.number(),
        estimatedCents: v.number(),
        actualCents: v.number(),
        checkedAt: v.number(),
      }),
    ),
    paidAt: v.optional(v.number()),
    updatedAt: v.number(),
  })
    .index("by_organizationId_and_paidAt", ["organizationId", "paidAt"])
    .index("by_chargeFee_balanceTransactionId", [
      "chargeFee.balanceTransactionId",
    ])
    .index("by_organizationId_and_status", ["organizationId", "status"])
    .index("by_registrationId", ["registrationId"])
    // Kept: the start sweep reads a status up to a creation time, and
    // offerGeneration would sit between the two.
    // eslint-disable-next-line @convex-dev/no-duplicate-indexes
    .index("by_tournamentId_and_status", ["tournamentId", "status"])
    .index("by_tournamentId_and_status_and_offerGeneration", [
      "tournamentId",
      "status",
      "offerGeneration",
    ])
    .index("by_conventionId_and_status", ["conventionId", "status"])
    // The per-type price freeze and delete guard read this.
    .index("by_ticketTypeId", ["ticketTypeId"])
    .index("by_tournamentId_and_hold", ["tournamentId", "hold"])
    // A lapsed card hold is reported by its PaymentIntent.
    .index("by_stripePaymentIntentId", ["stripePaymentIntentId"])
    // Dispute webhooks arrive keyed by charge, not by order metadata.
    .index("by_stripeChargeId", ["stripeChargeId"]),

  // Refund records for paymentOrders rows. absorbedFeeCents is the
  // organizer-payout deduction the refund caused (the non-returnable
  // processing-fee estimate on organizer-attributable full refunds; 0 for
  // entry-only and seat-unavailable refunds) — the payout sweep sums it, so
  // there is no separate ledger to drift.
  // Owner pair mirrors paymentOrders: exactly one of
  // tournamentId/conventionId is set, copied from the refunded order by
  // queueRefund (payments/refunds.ts), the single insertion point.
  paymentRefunds: defineTable({
    organizationId: v.id("organizations"),
    orderId: v.id("paymentOrders"),
    tournamentId: v.optional(v.id("tournaments")),
    conventionId: v.optional(v.id("conventions")),
    registrationId: v.union(
      v.id("tournamentRegistrations"),
      v.id("conventionRegistrations"),
    ),
    participantId: v.id("participants"),
    kind: paymentRefundKindValidator,
    reason: paymentRefundReasonValidator,
    amountCents: v.number(),
    absorbedFeeCents: v.number(),
    // Set only when the refund targets a charge other than the order's
    // recorded one (a payment that landed on a superseded checkout session).
    // Such a refund returns stray money and never drives the order's status.
    stripeChargeId: v.optional(v.string()),
    stripeRefundId: v.optional(v.string()),
    status: paymentRefundStatusValidator,
    // The event owed a refund for an unseated charge. A later successful
    // attempt can clear the obligation while preserving this attempt's
    // failed status. Stray charges settle independently of the order.
    outstandingSeatRefundFor: v.optional(
      v.union(v.id("tournaments"), v.id("conventions")),
    ),
    // Execution bookkeeping (payments/refunds.ts): how many Stripe calls
    // have been recorded as thrown, and the latest diagnostic — the Stripe
    // error, or why the row parked. Lives on the row rather than in
    // scheduler args so a parked refund is inspectable by the organizer
    // and the platform operator (docs/refund-recovery.md).
    attemptCount: v.number(),
    lastError: v.optional(v.string()),
    // Absent for system-initiated refunds (webhook races, sweeps).
    initiatedByUserId: v.optional(v.id("users")),
    updatedAt: v.number(),
  })
    .index("by_organizationId_and_status_and_stripeRefundId", [
      "organizationId",
      "status",
      "stripeRefundId",
    ])
    .index("by_orderId", ["orderId"])
    .index("by_outstandingSeatRefundFor", ["outstandingSeatRefundFor"])
    .index("by_tournamentId_and_participantId", [
      "tournamentId",
      "participantId",
    ])
    // Kept: refunds are paged oldest first. stripeRefundId is missing on
    // some rows and arbitrary on the rest, so it gives no useful order.
    // eslint-disable-next-line @convex-dev/no-duplicate-indexes
    .index("by_tournamentId_and_status", ["tournamentId", "status"])
    // Owner + status + Stripe id, so "pending rows Stripe holds a refund
    // for" (refundsNeedingAttention) is an index range rather than a
    // filter over every pending row: undefined sorts first, so the rows
    // with a Stripe id are the tail of the range.
    .index("by_tournamentId_and_status_and_stripeRefundId", [
      "tournamentId",
      "status",
      "stripeRefundId",
    ])
    .index("by_conventionId_and_participantId", [
      "conventionId",
      "participantId",
    ])
    // Kept: paged oldest first, like the tournament side.
    // eslint-disable-next-line @convex-dev/no-duplicate-indexes
    .index("by_conventionId_and_status", ["conventionId", "status"])
    .index("by_conventionId_and_status_and_stripeRefundId", [
      "conventionId",
      "status",
      "stripeRefundId",
    ])
    .index("by_stripeRefundId", ["stripeRefundId"]),

  // One row per completed paid event — a tournament's entry fees or a
  // convention's badge fees — paying the organization, created by the sweep
  // completeTournament/completeConvention schedules (payments/payouts.ts).
  // Exactly one of tournamentId/conventionId is set; uniqueness per owner is
  // read through .unique() on the owner index. netCents = totalEntryCents −
  // absorbedFeeCents; remainingDeductionCents is the greedy-deduction carry
  // the batched enumeration spends across transfer rows.
  eventPayouts: defineTable({
    tournamentId: v.optional(v.id("tournaments")),
    conventionId: v.optional(v.id("conventions")),
    organizationId: v.id("organizations"),
    // Destination snapshot at sweep start; the send action re-checks the
    // live capability before transferring.
    stripeAccountId: v.string(),
    status: eventPayoutStatusValidator,
    totalEntryCents: v.number(),
    absorbedFeeCents: v.number(),
    netCents: v.number(),
    remainingDeductionCents: v.number(),
    // Pagination cursor shared by the sweep's batched stages: the
    // absorbed-fee summation over succeeded refunds, then (cleared between
    // stages) the enumeration over paid orders — which stay "paid" while
    // transfer rows are written, so a plain take() would re-read the same
    // page forever.
    enumerationCursor: v.optional(v.string()),
    // The send stage's current batch (payments/payouts.ts
    // scheduleSendBatch): every scheduled batch takes the next number, and
    // a batch carrying any other one stands down, so a superseded batch or
    // its guard can never run a second send chain beside the live one.
    sendEpoch: v.optional(v.number()),
    // Send batches interrupted in a row (a crash, a failed capability
    // lookup); a batch that finishes resets it, and too many block the
    // payout for a manual retry.
    sendInterruptions: v.optional(v.number()),
    error: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index("by_organizationId_and_status", ["organizationId", "status"])
    .index("by_tournamentId", ["tournamentId"])
    .index("by_conventionId", ["conventionId"]),

  // One transfer per paid order within a payout, anchored to the order's
  // charge via source_transaction so availability follows the original
  // payment. amountCents is the entry fee minus this row's share of the
  // absorbed-fee deduction.
  payoutTransfers: defineTable({
    organizationId: v.id("organizations"),
    payoutId: v.id("eventPayouts"),
    // The queue rechecks the payout's owner pair (exactly one set)
    // against the organization, order and payout before showing a transfer.
    tournamentId: v.optional(v.id("tournaments")),
    conventionId: v.optional(v.id("conventions")),
    orderId: v.id("paymentOrders"),
    stripeChargeId: v.string(),
    // Gross entry fee counted at enumeration, before any refund deduction.
    entryFeeCents: v.number(),
    amountCents: v.number(),
    status: payoutTransferStatusValidator,
    stripeTransferId: v.optional(v.string()),
    attemptCount: v.number(),
    // When the row's idempotency key may first have reached Stripe: the
    // start of the replay window (payments/payouts.ts
    // TRANSFER_REPLAY_WINDOW_MS).
    firstRequestAt: v.optional(v.number()),
    // Set once any request for the row ended without a definitive answer
    // (a dropped connection, a 5xx, a batch that died mid-call): Stripe may
    // hold a transfer for it, so the row is never sent under a fresh key.
    outcomeUnknown: v.optional(v.boolean()),
    // Once a lookup is required, a later row absorbing the pending fee
    // cannot turn a retry back into a transfer creation.
    reconcileOnly: v.optional(v.boolean()),
    lastError: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index("by_organizationId_and_status_and_outcomeUnknown", [
      "organizationId",
      "status",
      "outcomeUnknown",
    ])
    // Kept: the send queue claims the oldest row first, whatever its
    // attempt count.
    // eslint-disable-next-line @convex-dev/no-duplicate-indexes
    .index("by_payoutId_and_status", ["payoutId", "status"])
    .index("by_payoutId_and_status_and_attemptCount", [
      "payoutId",
      "status",
      "attemptCount",
    ])
    .index("by_orderId", ["orderId"]),

  // Processed Stripe webhook event ids. Every webhook internalMutation
  // checks-then-inserts here first and performs its whole state change in
  // the same transaction, so redelivered events are exact no-ops.
  stripeWebhookEvents: defineTable({
    stripeEventId: v.string(),
    type: v.string(),
    processedAt: v.number(),
  }).index("by_stripeEventId", ["stripeEventId"]),

  // A convention: a first-class umbrella event (CONTEXT.md "Convention")
  // that holds child tournaments and sells its own registrations (badges),
  // priced per pass through conventionTicketTypes rows (ADR 0004). The
  // lifecycle/capacity fields deliberately reuse the tournament field names
  // so Doc<"tournaments"> and Doc<"conventions"> structurally share the
  // projection the payment engine reads — the engine generalizes by
  // signature, not by per-entity branches. Conventions never nest: there is
  // no parent link here, and only tournaments carry a conventionId.
  conventions: defineTable({
    name: v.string(),
    // Random URL identity (CONTEXT.md "Public Code", model/publicCodes.ts),
    // unique among conventions; a tournament may hold the same code, since
    // the two never share a route.
    publicCode: v.string(),
    organizationId: v.id("organizations"),
    createdBy: v.id("users"),
    // Same independent visibility/lifecycle axes as tournaments; see
    // validators.ts. "registration" is when badge sales are open.
    visibility: tournamentVisibilityValidator,
    lifecycle: conventionLifecycleValidator,
    // Set while the organization is suspended (model/suspension.ts). Kept here
    // so every visibility and entry check sees it without another read.
    suspended: v.optional(v.literal(true)),
    // A convention spans a date range (epoch ms, endDate >= startDate) —
    // the first entity to carry one. startDate keeps the tournament field
    // name so refund-window and discovery code reads it structurally.
    startDate: v.number(),
    ...eventVenue,
    endDate: v.number(),
    // Badge capacity. Same required shape as the tournament field so
    // capacity guards generalize structurally; confirmed badges occupy it.
    playerCapacity: v.number(),
    isTestEvent: v.boolean(),
    // When true, self-serve registration for a child tournament requires a
    // confirmed badge (model/conventions.ts requireChildEventBadge).
    // Admission gate only: cancelling a badge never revokes child
    // registrations already made, and organizer verbs bypass it.
    badgeRequiredForChildEvents: v.boolean(),
    // When true, a player applies for a badge and an organizer decides
    // (CONTEXT.md "Badge", model/badgeReview.ts). Absent = never set, so
    // only direct sales; turning review off stores false.
    registrationRequiresApproval: v.optional(v.boolean()),
    // One window per pass with remaining capacity (at most 64). Discovery
    // never has to read ticket descriptions. A sale writes it only when it
    // takes a pass's last seat.
    availableTicketWindows: v.array(
      v.object({
        ticketTypeId: v.id("conventionTicketTypes"),
        saleStartDate: v.optional(v.number()),
        saleEndDate: v.optional(v.number()),
      }),
    ),
    // No fee here: badge pricing lives on conventionTicketTypes rows
    // (ADR 0004) — a convention is paid exactly when it holds a paid type.
    // Cancellation refund cutoff, at or before startDate. Unlike the
    // tournament field, absent does NOT mean "until the event starts is
    // fine": with registration spanning the whole live run, the effective
    // window is refundDeadline ?? startDate (paidEntryRefundWindowOpen in
    // model/payments.ts) so an attendee can never self-refund mid-con.
    refundDeadline: v.optional(v.number()),
    updatedAt: v.number(),
  })
    .index("by_publicCode", ["publicCode"])
    .index("by_visibility_and_lifecycle_and_cityKey_and_startDate", [
      "visibility",
      "lifecycle",
      "cityKey",
      "startDate",
    ])
    .index("by_organizationId_and_lifecycle_and_cityKey_and_startDate", [
      "organizationId",
      "lifecycle",
      "cityKey",
      "startDate",
    ])
    .index("by_visibility_and_lifecycle_and_startDate", [
      "visibility",
      "lifecycle",
      "startDate",
    ])
    .index("by_visibility_and_lifecycle_and_cityKey_and_endDate", [
      "visibility",
      "lifecycle",
      "cityKey",
      "endDate",
    ])
    .index("by_organizationId_and_cityKey_and_startDate", [
      "organizationId",
      "cityKey",
      "startDate",
    ])
    .index("by_visibility_and_lifecycle_and_endDate", [
      "visibility",
      "lifecycle",
      "endDate",
    ])
    .index("by_organizationId_and_suspended", ["organizationId", "suspended"])
    .index("by_organizationId_and_lifecycle_and_startDate", [
      "organizationId",
      "lifecycle",
      "startDate",
    ])
    .index("by_organizationId_and_startDate", ["organizationId", "startDate"]),

  // A purchasable pass for a convention (ADR 0004). A type composes three
  // orthogonal fields — price, per-type capacity and admission window — so "day pass", "weekend pass", and "VIP" are all
  // just rows; deliberately no entitlement rules engine. Selling is governed
  // by the sale window plus the convention's "registration" lifecycle
  // (isTicketTypeOnSale in model/ticketTypes.ts); the effective sale end
  // defaults to the admission end so a day pass can never be bought for a
  // day already over. The price locks once any order references the type
  // (requireTicketTypePriceEditable); a type with orders or badges is never
  // hard-deleted — end its sale instead.
  conventionTicketTypes: defineTable({
    conventionId: v.id("conventions"),
    name: v.string(),
    description: v.optional(v.string()),
    // Integer USD cents; 0 = a free pass (registers without checkout).
    priceCents: v.number(),
    // Display/selection order on the public page and settings list.
    sortOrder: v.number(),
    // Per-type cap, inside the convention's global playerCapacity; absent =
    // bounded only by the global cap. Confirmed badges of this type occupy
    // it, counted in seatCounts.
    capacity: v.optional(v.number()),
    // The days this pass admits (epoch ms, within the convention's range);
    // both absent = the whole convention. The badge-gate day check and the
    // sale-end default read it.
    admissionStartDate: v.optional(v.number()),
    admissionEndDate: v.optional(v.number()),
    // Purchasable window. Absent start = on sale from publish; the
    // effective end is saleEndDate ?? admissionEndDate ?? convention
    // endDate, and an explicit saleEndDate may never exceed that bound.
    saleStartDate: v.optional(v.number()),
    saleEndDate: v.optional(v.number()),
    updatedAt: v.number(),
  }).index("by_conventionId_and_sortOrder", ["conventionId", "sortOrder"]),

  // A participant's badge for a convention (CONTEXT.md "Badge").
  // Deliberately its own table rather than a tournamentRegistrations reuse:
  // a badge has no competitive state (no participationStatus, tiebreaker,
  // decklist, or standings write-through), so it gets a small writer in
  // model/conventions.ts instead of the roster machinery. entryStatus reuses
  // the tournament validator: a direct sale writes only
  // pending/confirmed/cancelled, and the review flow (model/badgeReview.ts)
  // adds waitlisted and rejected.
  conventionRegistrations: defineTable({
    // Only the purchase that seated this entry. The row may be reused
    // for a new checkout or a free pass while old orders stay paid.
    seatOrderId: v.optional(v.id("paymentOrders")),
    conventionId: v.id("conventions"),
    participantId: v.id("participants"),
    // Which pass this badge is (ADR 0004). One badge per participant stays
    // the invariant; a cancel → re-register round trip may switch types,
    // and a checkout begun for a different type re-stamps the revived row.
    ticketTypeId: v.id("conventionTicketTypes"),
    entryStatus: tournamentEntryStatusValidator,
    // The ticket price when an organizer added this Guest, for a paid
    // ticket only. The app never collects it and creates no order, so this
    // records what was theirs to settle, not that they were paid.
    organizerSettledFeeCents: v.optional(v.number()),
    // Present (true) only on a pending application nobody has decided yet,
    // as on tournamentRegistrations. A pending badge without it is waiting
    // for its payment, so the review queue never needs an order join.
    awaitingReview: v.optional(v.literal(true)),
    // Names the current filing of a badge, and changes with every
    // transition. Withdrawals, decisions and checkouts compare it, so none
    // can land on a filing nobody looked at. It starts when a badge is
    // requested, or first changes after its convention has ever reviewed
    // badges; elsewhere a direct sale has none.
    admissionRevision: v.optional(v.string()),
    // Denormalized like tournamentRegistrations.playerName and
    // organizerLabel so the badge roster renders without per-row user joins
    // (see registrationNameStamp in model/registrations.ts).
    playerName: v.optional(v.string()),
    organizerLabel: v.optional(v.string()),
    accountRealName: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    // The uniqueness key: one badge row per participant per convention,
    // reused across cancel → re-register round trips.
    .index("by_conventionId_and_participantId", [
      "conventionId",
      "participantId",
    ])
    // The ticket-type delete guard reads this (a free badge creates no
    // order, so orders alone cannot prove a type unreferenced).
    .index("by_ticketTypeId", ["ticketTypeId"])
    // The roster pagination order (newest badge first), mirroring the role
    // by_tournamentId_and_tournamentStartDate plays for tournament rosters.
    .index("by_conventionId_and_createdAt", ["conventionId", "createdAt"])
    // The roster's status filter and its review queue. The last column is
    // set only on that queue, so other statuses read as a plain prefix.
    .index("by_conventionId_and_entryStatus_and_awaitingReview", [
      "conventionId",
      "entryStatus",
      "awaitingReview",
    ])
    .index("by_participantId_and_entryStatus", ["participantId", "entryStatus"])
    // Over the organizer label — the stamp shared with tournament
    // registrations (model/nameStamps.ts): the account's name, or the name
    // an organizer typed for a Guest.
    .searchIndex("search_organizerLabel", {
      searchField: "organizerLabel",
      filterFields: ["conventionId", "entryStatus", "awaitingReview"],
    }),

  // Append-only audit trail of convention actions, the parallel of
  // tournamentAuditEvents (see conventionAuditEventValidator for why it is
  // a separate table). Rows are immutable; deleted only when the convention
  // is deleted. Organizer-only, so player references may carry an email
  // label (see auditPlayerRefValidator).
  conventionAuditEvents: defineTable({
    conventionId: v.id("conventions"),
    // Absent exactly when actorRole is "system".
    actorUserId: v.optional(v.id("users")),
    actorName: v.union(v.string(), v.null()),
    actorRole: auditActorRoleValidator,
    event: conventionAuditEventValidator,
  }).index("by_conventionId", ["conventionId"]),

  // The parent of an event that runs more than once (model/series.ts). Its
  // name and sharing are its line's, or its newest session's without one.
  eventSeries: defineTable({
    // Shares /join/<code> with tournaments, so no tournament holds it either.
    publicCode: v.string(),
    organizationId: v.id("organizations"),
    createdBy: v.id("users"),
    // The on-demand event whose line its sessions take players from.
    lineId: v.optional(v.id("tournaments")),
    // Keep creating sessions from the line until its last start. Otherwise the
    // line closes once its session starts.
    repeats: v.boolean(),
    updatedAt: v.number(),
  }).index("by_publicCode", ["publicCode"]),

  // Settings and lifecycle only. Nearly every query of an event reads this
  // document, and a write reruns them all, so what changes as players register
  // or a clock runs has its own table below, and so does long text.
  tournaments: defineTable({
    name: v.string(),
    // Random URL identity (CONTEXT.md "Public Code", model/publicCodes.ts):
    // the 6-character code in /tournaments/<code> and /join/<code>.
    publicCode: v.string(),
    organizationId: v.id("organizations"),
    createdBy: v.id("users"),
    // The convention this tournament is held at, absent for standalone
    // events (TODO.md §4: zero or one umbrella event, no nesting). Attach/
    // detach rules live in model/conventions.ts; deleting a convention
    // force-detaches its children rather than touching them.
    conventionId: v.optional(v.id("conventions")),
    // Visibility (who can see it) and lifecycle (where it is in its run) are
    // independent axes; see validators.ts for the semantics of each value.
    visibility: tournamentVisibilityValidator,
    lifecycle: tournamentLifecycleValidator,
    // Whether players can register themselves. Open only while "upcoming".
    registration: registrationState,
    // When a closed "upcoming" event opens by itself. Cleared by opening or
    // closing registration by hand, and by starting play.
    registrationOpensAt: v.optional(v.number()),
    // When an open event closes by itself, off when absent. A setting rather
    // than a state, so it outlives its moment and copies of the event keep it.
    registrationClosesAt: v.optional(v.number()),
    // Set while the organization is suspended (model/suspension.ts). Kept here
    // so every visibility and entry check sees it without another read.
    suspended: v.optional(v.literal(true)),
    // For a line this is its last start (shared/event-start).
    startDate: v.number(),
    // Set on a line: an on-demand event's waiting players (CONTEXT.md
    // "On-demand Event"). Holds the hours it takes players and creates sessions
    // in. A line never plays. Its playerCapacity is the size of each session.
    onDemand: v.optional(onDemandHoursValidator),
    // The line a session takes its players from until it starts (model/line.ts).
    // Starting clears it, and undoing the start doesn't bring it back.
    formingFrom: v.optional(v.id("tournaments")),
    // Set when an on-demand event is created or a scheduled one gets more start
    // times, then kept.
    seriesId: v.optional(v.id("eventSeries")),
    ...eventVenue,
    playerCapacity: v.number(),
    format: tournamentFormatValidator,
    isTestEvent: v.boolean(),
    // The original test config identifies a scheduled reset until the new
    // roster is ready, even if cleanup has already removed that config.
    // Deletion supersedes a pending reset and cannot itself be reset.
    pendingCleanup: v.optional(
      v.union(
        v.literal("delete"),
        v.object({ resetConfigId: v.id("tournamentTestConfigs") }),
      ),
    ),
    // When enabled, newly generated rounds are immediately visible on player
    // surfaces. Disabled by default so organizers can review pairings first.
    // Revoke reviews of a promoted round without binding them to the clock.
    standingsRewindRevision: v.optional(v.number()),
    autoPublishPairings: v.boolean(),
    // First ordinary table for future draws. Fixed requests are absolute.
    // Absent means automatic (model/startingTable.ts).
    startingTable: v.optional(v.number()),
    // First table of the opening player meeting, from seating until round one
    // is drawn. An automatic round one starts here too if it still fits.
    meetingTable: v.optional(v.number()),
    // Unset audiences follow event access. Collected lists default to completion.
    ...publicationSettings.fields,
    checkInEnabled: v.optional(v.boolean()),
    // How long a player has to check in once a line gives them a seat.
    checkInMinutes: v.optional(v.number()),
    // A rewind reopens attendance review, but the first meeting or pairing
    // permanently closes configuration until a test event is reset.
    checkInLocked: v.optional(v.literal(true)),
    // Frozen when play starts (a first draft included) so later drops and cuts
    // cannot change the organizer's record of the field that cleared check-in.
    attendanceAtStart: v.optional(attendanceTotalsValidator),
    // Historical field name: collection only. Missing lists never block play.
    decklistRequired: v.boolean(),
    enforceDecklistLegality: v.boolean(),
    // Players submit before this optional cutoff and before round one.
    decklistDeadline: v.optional(v.number()),
    // Identifies the recheck bringing stored review flags up to date after a
    // format or catalog change. Absent when they all are. See startRecheck.
    decklistRecheck: v.optional(v.number()),
    // When enabled, registerSelf files a "pending" application instead of a
    // confirmed seat, and an organizer decides it through the entry-review
    // verbs (approve/reject/waitlist — see model/roster.ts). Toggleable
    // pre-start via updateTournamentSetup; turning it off admits new
    // registrations directly but leaves already-filed applications awaiting
    // review.
    registrationRequiresApproval: v.boolean(),
    inviteOnly: v.optional(v.boolean()),
    automaticWaitlist: v.optional(v.boolean()),
    registrationFields: v.optional(registrationFields),
    // Entry fee in integer USD cents; absent means the event is free and the
    // whole paid-registration flow keys off its presence. Setting it requires
    // the organization's Stripe account to be payouts-ready, and it freezes
    // once any payment order exists (see model/payments.ts). Per paid player
    // the organizer is paid out exactly this amount; the player additionally
    // absorbs the platform fee and estimated processing fee
    // (@paper-pairings/shared/payment-fees).
    entryFeeCents: v.optional(v.number()),
    // Optional organizer-set cutoff (epoch ms, at or before startDate) after
    // which a player cancellation no longer triggers the automatic full
    // refund. Absent means refunds run until the tournament starts. Only
    // meaningful — and only settable — while entryFeeCents is set.
    refundDeadline: v.optional(v.number()),
    // Deterministic seed for pairing's within-bracket shuffle and each
    // registration's tiebreakRandom, so pairings are reproducible and
    // auditable.
    seed: v.number(),
    reminderMinutes: v.optional(v.number()),
    // Organizer default round length in ms, pre-filling the timer start
    // control. Absent means the app default (see timer-utils).
    roundDurationMs: v.optional(v.number()),
    // Deck building length after a draft. Absent means the app default.
    buildDurationMs: v.optional(v.number()),
    // How often a draft has been seated, any phase's. Seating one ends the
    // Personal Invitations sent before it, even once undone, and an
    // organizer's drop review from before it.
    draftsSeated: v.optional(v.number()),
    updatedAt: v.number(),
  })
    .index("by_publicCode", ["publicCode"])
    .index("by_lifecycle", ["lifecycle"])
    .index("by_visibility_and_lifecycle_and_cityKey_and_startDate", [
      "visibility",
      "lifecycle",
      "cityKey",
      "startDate",
    ])
    .index("by_organizationId_and_lifecycle_and_cityKey_and_startDate", [
      "organizationId",
      "lifecycle",
      "cityKey",
      "startDate",
    ])
    .index("by_visibility_and_lifecycle_and_startDate", [
      "visibility",
      "lifecycle",
      "startDate",
    ])
    .index("by_organizationId_and_suspended", ["organizationId", "suspended"])
    .index("by_organizationId_and_lifecycle_and_startDate", [
      "organizationId",
      "lifecycle",
      "startDate",
    ])
    .index("by_visibility_and_lifecycle_and_format_and_startDate", [
      "visibility",
      "lifecycle",
      "format",
      "startDate",
    ])
    .index("by_organizationId_and_lifecycle_and_format_and_startDate", [
      "organizationId",
      "lifecycle",
      "format",
      "startDate",
    ])
    // A convention's child events, schedule-ordered. Rows without a
    // conventionId never appear when querying a concrete convention.
    .index("by_conventionId_and_startDate", ["conventionId", "startDate"])
    // For events that have been on demand. The rest have no closesAt.
    .index("by_visibility_and_lifecycle_and_onDemand_closesAt", [
      "visibility",
      "lifecycle",
      "onDemand.closesAt",
    ])
    .index("by_visibility_and_lifecycle_and_cityKey_and_onDemand_closesAt", [
      "visibility",
      "lifecycle",
      "cityKey",
      "onDemand.closesAt",
    ])
    .index("by_conventionId_and_lifecycle_and_onDemand_closesAt", [
      "conventionId",
      "lifecycle",
      "onDemand.closesAt",
    ])
    // Sorts a series' sessions by age.
    // eslint-disable-next-line @convex-dev/no-duplicate-indexes
    .index("by_seriesId", ["seriesId"])
    .index("by_formingFrom", ["formingFrom"])
    .index("by_seriesId_and_lifecycle", ["seriesId", "lifecycle"])
    .index("by_conventionId_and_lifecycle_and_meetingTable", [
      "conventionId",
      "lifecycle",
      "meetingTable",
    ]),

  // Organizer-authored details (description, prizes, logistics) as markdown,
  // at most 20,000 characters. No row means none were written. Read only where
  // they are shown, edited or copied (model/eventDetails.ts).
  eventDetails: defineTable({
    ownerId: v.union(v.id("tournaments"), v.id("conventions")),
    markdown: v.string(),
  }).index("by_ownerId", ["ownerId"]),

  // Confirmed entries or badges, split over several rows so that players
  // registering together rarely write the same one. Each row may hold only its
  // own share of the capacity, so no set of them can oversell. Write through
  // model/seats.ts. A confirmed entry keeps its seat after a later drop or
  // elimination. A missing row counts as zero.
  seatCounts: defineTable({
    ownerId: v.union(
      v.id("tournaments"),
      v.id("conventions"),
      v.id("conventionTicketTypes"),
    ),
    shard: v.number(),
    taken: v.number(),
  }).index("by_ownerId_and_shard", ["ownerId", "shard"]),

  // The queue of an event with an automatic waitlist (model/waitlistState.ts).
  // No row reads as all zeros.
  waitlists: defineTable({
    tournamentId: v.id("tournaments"),
    lastTicket: v.number(),
    // Tickets up to this one lapsed when registration closed.
    closedThrough: v.number(),
    // Seats offered to a player who hasn't paid yet.
    openOffers: v.number(),
    // Offers made before the last closing carry an earlier number.
    offerGeneration: v.number(),
  }).index("by_tournamentId", ["tournamentId"]),

  // The live clock (model/clock.ts). No row means it never ran.
  tournamentClocks: defineTable({
    tournamentId: v.id("tournaments"),
    // For the current round, or for deck building before one (no roundId
    // then). Absent = no timer. Only one can be live per tournament. Cleared
    // when its round completes.
    roundTimer: v.optional(tournamentRoundTimerValidator),
    // The fact current reminders follow.
    reminderClock: v.optional(v.id("domainEvents")),
    // Distinguish a return to the same step after a rewind or timer reset.
    progressionRevision: v.number(),
  }).index("by_tournamentId", ["tournamentId"]),

  // The durable competitor identity registrations belong to (CONTEXT.md
  // "Participant"): at most one linked user account per participant, exactly
  // one participant per account (created lazily at first need), and a
  // participant without one is a Guest. Conduct history and favorites anchor
  // here as they land, so identity survives individual registrations.
  participants: defineTable({
    // The linked account; absent for Guests. See ADR 0002 for how a Guest is
    // claimed into an account holder's participant at sign-in.
    userId: v.optional(v.id("users")),
    // Guest fields. displayName is set only for a guest added by name alone
    // (CONTEXT.md "Enrollment": "Add guest"), whose one registration carries
    // the same name; a guest enrolled by email has none — the name an
    // organizer later gives it belongs to that event's registration
    // (tournamentRegistrations.playerName), never to the shared guest,
    // so naming a regular in one event never renames them in another. The
    // normalized contact email keys the Claim. A user-linked participant
    // reads name and avatar through its user instead and leaves both unset.
    displayName: v.optional(v.string()),
    contactEmail: v.optional(v.string()),
    // When a Claim last started (or advanced) a scheduled walk over this
    // guest's history — set only on a guest too large to merge inside the
    // sign-in (model/participants.ts startGuestClaimWalk). It throttles
    // re-scheduling: the apps can sign in again while it runs, and one walk
    // per guest at a time is enough.
    claimWalkAt: v.optional(v.number()),
    updatedAt: v.number(),
  })
    .index("by_userId", ["userId"])
    .index("by_contactEmail", ["contactEmail"]),

  // The tournament's shared join code (see CONTEXT.md "Invite Link"). Its own
  // table rather than a tournament field because tournament documents are
  // returned verbatim to players and public viewers, and the code is a bearer
  // secret: anyone holding it can view and register for a private event. At
  // most one row per tournament — the management mutations upsert through
  // by_tournamentId, so rotating the code rewrites the row and every
  // previously shared link dies with it.
  tournamentInvites: defineTable({
    tournamentId: v.id("tournaments"),
    // Normalized join code; model/invites.ts owns the alphabet and the
    // normalization rule that maps user-typed lookalikes onto it.
    code: v.string(),
    updatedAt: v.number(),
  })
    .index("by_tournamentId", ["tournamentId"])
    .index("by_code", ["code"]),

  // The invite code of a series, with the same one-row lifecycle. A session
  // has no invite of its own: this one opens them all.
  eventSeriesInvites: defineTable({
    seriesId: v.id("eventSeries"),
    code: v.string(),
    updatedAt: v.number(),
  })
    .index("by_seriesId", ["seriesId"])
    .index("by_code", ["code"]),

  // A convention's shared invite code, kept off the convention document for
  // the same reason and with the same one-row lifecycle. The link carries
  // the convention's public code beside it, so nothing looks a convention up
  // by invite code and there is no by_code index: /join is for tournaments.
  conventionInvites: defineTable({
    conventionId: v.id("conventions"),
    code: v.string(),
    updatedAt: v.number(),
  }).index("by_conventionId", ["conventionId"]),

  // An open roster can see several staff enrollment addresses
  // for one seat. Keep each replay check until closure or cancellation.
  rosterEnrollmentEmails: defineTable({
    tournamentId: v.id("tournaments"),
    registrationId: v.id("tournamentRegistrations"),
    emailKey: v.string(),
  })
    .index("by_tournamentId_and_emailKey", ["tournamentId", "emailKey"])
    .index("by_registrationId", ["registrationId"]),

  registrationAnswers: defineTable({
    registrationId: v.id("tournamentRegistrations"),
    tournamentId: v.id("tournaments"),
    answers: registrationAnswers,
    staffFiled: v.boolean(),
    shared: v.boolean(),
    revision: v.number(),
  })
    .index("by_registrationId", ["registrationId"])
    .index("by_tournamentId", ["tournamentId"]),

  tournamentRegistrations: defineTable({
    waitlistTicket: v.optional(v.number()),
    admissionRevision: v.optional(v.string()),
    intakeChecked: v.optional(v.literal(true)),
    // Independent of whether staff supplied answers or a player erased them.
    staffFilingToken: v.optional(v.string()),
    // Last domain event on this entry's stream. No facts yet means zero.
    factVersion: v.optional(v.number()),
    // Staff-only request. Player and paper views use the actual match table.
    fixedTable: v.optional(v.number()),
    // Only the purchase that seated this entry. The row may be reused
    // for a new checkout or a free pass while old orders stay paid.
    seatOrderId: v.optional(v.id("paymentOrders")),
    alertsAfter: v.optional(v.number()),
    tournamentId: v.id("tournaments"),
    participantId: v.id("participants"),
    // Denormalized from the tournament so a player's history can be indexed
    // and paginated newest-first without joining every registration first.
    tournamentStartDate: v.number(),
    // Terminal events leave the player's discovery index in batches. Until
    // then listMyTournaments also checks the authoritative lifecycle.
    tournamentEnded: v.optional(v.literal(true)),
    entryStatus: tournamentEntryStatusValidator,
    // Present only for confirmed entries. Mutations centralize transitions so
    // non-confirmed entries never carry a competitive state.
    participationStatus: v.optional(tournamentParticipationStatusValidator),
    attendance: v.optional(attendanceDecisionValidator),
    // The admission is separate from frozen check-in. Append to print
    // numbering even if this was an older cancelled registration.
    lateEntry: v.optional(
      missedRoundsValidator.extend({ seatNumber: v.number() }),
    ),
    attendanceRevision: v.optional(v.number()),
    // When the entry last became confirmed, which is its place in a line.
    confirmedAt: v.optional(v.number()),
    // When a seat from a line goes to the next player unless this one has
    // checked in.
    checkInBy: v.optional(v.number()),
    // The seat this entry lost by not checking in, until it enters again.
    missedCheckIn: v.optional(missedCheckInValidator),
    // Present (true) only on a pending application the organizer has yet to
    // decide — the Registrations tab's review queue (CONTEXT.md "Review
    // Queue"). A pending row without it is pending for another reason: an
    // approved (or directly filed) entry awaiting its payment, which is a
    // pending entry plus a live order (docs/payments.md) and is not review
    // work. setRegistrationState keeps the flag in step with every
    // transition, so the queue is an index range, never an order join.
    awaitingReview: v.optional(v.literal(true)),
    // Set only when tournament progression changes an active player to
    // "eliminated". Rewinding that round can then restore exactly those
    // players without reviving voluntary drops or disqualifications.
    eliminatedByRoundId: v.optional(v.id("tournamentRounds")),
    // The player-safe display name (user.name or an organizer-typed name —
    // no email fallback) stamped at registration time and copied onto standings
    // rows, match players, and meeting seats, so roster, standings, and
    // pairings list queries never join through to the user document per
    // row. Absent when the entry has no usable name yet — one enrolled by
    // email alone (CONTEXT.md "Awaiting Player Details"): player-facing
    // readers show nothing for such a row, and play cannot start while one
    // is in the field (model/registrations.ts registrationHasUsableName).
    // An organizer-typed name lasts only while a guest holds the entry: the
    // Claim replaces it with the account's.
    // Kept current as the account signs in or saves its names
    // (syncRegistrationNameStamps in model/registrations.ts).
    // model/nameStamps.ts documents the fields.
    playerName: v.optional(v.string()),
    // The organizer label: real name first, then a distinct listed name
    // in parentheses, or the enrollment email for an entry
    // enrolled by email that nobody has named yet (an account always has a
    // name). The roster search indexes it and the organizer readers
    // label nameless rows with it. Organizer-only by construction: the
    // registration document is returned to its holder and to organizers
    // only, so this must never be copied onto a row other players read.
    organizerLabel: v.optional(v.string()),
    accountRealName: v.optional(v.string()),
    // Denormalized from the player's decklist at submission time (see
    // submitDecklist, the shared writer) so the organizer roster
    // shows who has submitted — and which deck — without a per-row decklist
    // join. decklistId is present iff the registration has a submitted list;
    // deckName mirrors the list's optional name, so "has a decklist" must
    // key off decklistId — an unnamed list has no deckName here either.
    decklistId: v.optional(v.id("tournamentDecklists")),
    // A public link key only for a recognized, non-illegal submission.
    // Like decklistId, maintained atomically by submitDecklist. Audience
    // and participation must still be checked on every read.
    decklistCode: v.optional(v.string()),
    deckName: v.optional(v.string()),
    // A recorded exception stands in for a missing list until staff undo it.
    decklistException: v.optional(decklistExceptionValidator),
    // Shared by submissions, corrections and exceptions. Zero before any write.
    decklistRevision: v.optional(v.number()),
    // The newest order's status on a paid event, mirrored from paymentOrders
    // by syncRegistrationPaymentStatus (model/payments.ts) — every order
    // write runs through it, so this never lags the orders table. Absent
    // until the row's first order, so always absent on free events, and
    // absent again on a confirmed seat whose newest order closed unpaid
    // (an enrolled or restored entry whose checkout had lapsed) — re-derived whenever a
    // row enters or leaves the confirmed state (model/participation.ts
    // setRegistrationState) as well as on every order write. The
    // roster's Payment filter narrows the list and search walks on this
    // column instead of joining every row to its orders after the page is
    // cut, which is what would make a filtered page lie by omission: the
    // search through the filter field below, the list through a
    // row-budgeted post-filter (paginateRegistrationHistory).
    paymentStatus: v.optional(paymentOrderStatusValidator),
    // Present (true) on an entry an organizer enrolled (CONTEXT.md
    // "Enrollment"): enrollment admits the player without an entry-fee
    // order, the fee settled outside the app, and that treatment belongs to
    // the entry rather than to who holds it. restoreEntry and approveEntry
    // read it so re-admitting the entry never bills it — including after the
    // Claim moves it to an account holder, whom the guest check alone would
    // start charging. A player's own re-entry (registerSelf, checkout)
    // clears it: they come back in under the event's ordinary terms.
    entryFeeExempt: v.optional(v.literal(true)),
    // Only a confirmed seat moved from a Guest. A retry after sign-in
    // returns it just like a Claim in the same transaction. An organizer
    // can also exempt an already linked player, so fee treatment alone
    // cannot establish this. Cleared when the seat is released.
    claimedGuestSeat: v.optional(v.literal(true)),
    // Event-scoped digest for CSV replay after a claim and address change.
    // Never used to associate a player with an account.
    csvEmailKey: v.optional(v.string()),
    createdAt: v.number(),
    // The player's fixed random tiebreaker for this tournament, breaking
    // otherwise-perfect standings ties. Derived at registration time from
    // the tournament seed and the user's stable publicCode (see
    // model/random.ts) so it is reproducible across reseeds and never
    // correlates with registration order.
    tiebreakRandom: v.number(),
    updatedAt: v.number(),
  })
    // Whole-tournament scans prefix-query this on tournamentId alone; the
    // startDate column exists so a reschedule's sync batches can range-read
    // only rows whose denormalized copy is stale (see
    // syncRegistrationStartDatesBatch).
    .index("by_tournamentId_and_waitlistTicket", [
      "tournamentId",
      "waitlistTicket",
    ])
    .index("by_tournamentId_and_tournamentStartDate", [
      "tournamentId",
      "tournamentStartDate",
    ])
    .index("by_tournamentId_and_participantId", [
      "tournamentId",
      "participantId",
    ])
    .index("by_tournamentId_and_decklistCode", ["tournamentId", "decklistCode"])
    .index("by_tournamentId_and_entryStatus_and_participationStatus", [
      "tournamentId",
      "entryStatus",
      "participationStatus",
    ])
    .index("by_tournamentId_and_entryStatus_and_confirmedAt", [
      "tournamentId",
      "entryStatus",
      "confirmedAt",
    ])
    .index("by_tournamentId_and_participationStatus_and_attendance_kind", [
      "tournamentId",
      "participationStatus",
      "attendance.kind",
    ])
    // The Registrations tab's status filter and its pending-review count:
    // one entry status of a tournament in creation order, so a filtered
    // list pages newest-first exactly like the unfiltered one (the index
    // above would group confirmed rows by participation status first). The
    // trailing column carves the review queue out of "pending" — it is set
    // only there, so every other status reads as a plain prefix.
    .index("by_tournamentId_and_entryStatus_and_awaitingReview", [
      "tournamentId",
      "entryStatus",
      "awaitingReview",
    ])
    .index("by_tournamentId_and_tournamentEnded", [
      "tournamentId",
      "tournamentEnded",
    ])
    .index("by_participantId_and_tournamentEnded_and_tournamentStartDate", [
      "participantId",
      "tournamentEnded",
      "tournamentStartDate",
    ])
    // A player's seats in events still to come or under way, for the website's
    // alerts (model/playerAlerts.ts). The full column list is too long a name.
    .index("by_participantId_and_ended_and_statuses_and_start", [
      "participantId",
      "tournamentEnded",
      "entryStatus",
      "participationStatus",
      "tournamentStartDate",
    ])
    .index("by_participantId_and_entryStatus_and_tournamentStartDate", [
      "participantId",
      "entryStatus",
      "tournamentStartDate",
    ])
    // The Claim's page-by-page walk over one participant's whole history
    // (model/participants.ts guestRegistrationsQuery): ordered by creation
    // time alone, which never changes, so an entry changing status between
    // two pages cannot slip behind the cursor.
    // eslint-disable-next-line @convex-dev/no-duplicate-indexes
    .index("by_participantId", ["participantId"])
    // Organizer roster search over the denormalized name. tournamentId as a
    // filter field scopes matches to one event, so searching never requires
    // loading that event's registration history; the status columns let the
    // Registrations tab's filter narrow a search the same way it narrows the
    // paginated list (see searchRegistrations): entryStatus and
    // participationStatus for a status, awaitingReview for the review queue,
    // paymentStatus for the Payment chip. Every one of them is a filter
    // field rather than a `.filter` after the search, because a search reads
    // at most 1024 ranked rows out of the index and a post-filter sees only
    // those — a matching player ranked past them would read as absent.
    .searchIndex("search_organizerLabel", {
      searchField: "organizerLabel",
      filterFields: [
        "participantId",
        "tournamentId",
        "entryStatus",
        "participationStatus",
        "attendance.kind",
        "awaitingReview",
        "paymentStatus",
      ],
    }),

  // One decklist per registration, submitted by the player for the event.
  // The parsed maindeck/sideboard entries are the canonical form — legality
  // checks, organizer deck-check views, and any later metagame analytics read
  // structured fields instead of re-parsing text at every call site.
  //
  // The boards are embedded arrays rather than a child cards table: unlike
  // the unbounded lists the schema guidelines warn about, a decklist is
  // small and bounded (tournament decks run ~75 cards across at most a few
  // hundred distinct names, far under the 8192-element / 1MB document
  // limits) and is always read and written as one unit, so a child table
  // would only add per-card reads and multi-document writes.
  //
  // Deliberately no lock/status field: whether a list is still editable
  // derives from lifecycle, deadline and registration. A stored lock flag
  // would just be a second copy that could disagree.
  tournamentDecklists: defineTable({
    tournamentId: v.id("tournaments"),
    // The owning registration. Uniqueness (one list per registration) is
    // enforced by the submission mutation upserting through
    // by_registrationId; re-registering after a cancel reuses the same
    // registration row, so the player's list survives the round trip.
    registrationId: v.id("tournamentRegistrations"),
    // Deliberately no playerName copy: the deck-check surface opens a list
    // from a roster row that already carries the live registration.playerName,
    // and a snapshot taken at submission time would go stale across the
    // cancel → rename → re-register path that keeps this row alive.
    ...decklistContents,
    maindeck: v.array(savedCardValidator),
    sideboard: v.array(savedCardValidator),
    // Set on a staff correction and cleared by the next player submission.
    corrected: v.optional(v.literal(true)),
    correctionReason: v.optional(v.string()),
    // Why the list needs staff under the current format and card data, unlike
    // the verdict frozen at save. Absent when it is legal. Written with the
    // list and by recheckLists after a format or catalog change.
    review: v.optional(reviewFlagValidator),
  })
    .index("by_registrationId", ["registrationId"])
    // Creation order, which a recheck can page through while it edits flags.
    // eslint-disable-next-line @convex-dev/no-duplicate-indexes
    .index("by_tournamentId", ["tournamentId"])
    .index("by_tournamentId_and_review", ["tournamentId", "review"]),

  // One player original per corrected registration. Keep this outside both
  // the bounded-size current document and the paginated activity feed.
  tournamentDecklistOriginals: defineTable({
    tournamentId: v.id("tournaments"),
    registrationId: v.id("tournamentRegistrations"),
    ...decklistContents,
  })
    .index("by_registrationId", ["registrationId"])
    .index("by_tournamentId", ["tournamentId"]),

  tournamentPhases: defineTable({
    tournamentId: v.id("tournaments"),
    phaseName: v.optional(v.string()),
    phaseType: tournamentPhaseTypeValidator,
    phaseOrder: v.number(),
    phaseStatus: tournamentPhaseStatusValidator,
    phaseRoundMode: tournamentPhaseRoundModeValidator,
    // The phase's Match Structure (best-of-1/3/5). Drives result-entry
    // validation and the bye scoreline; editable pre-start like the rest of
    // the phase configuration.
    bestOf: tournamentPhaseBestOfValidator,
    phaseTotalRounds: v.union(v.number(), v.null()),
    phaseCurrentRound: v.optional(v.id("tournamentRounds")),
    phaseCutoff: tournamentPhaseCutoffValidator,
    // When set, the final round power-pairs (orders brackets by tiebreakers)
    // instead of random-within-bracket. Optional; readers default to true and
    // ignore it for draft events (shared powerPairsFinalRound).
    powerPairFinalRound: v.optional(v.boolean()),
    // When set, the organizer holds a seated player meeting (attendance,
    // announcements) before this phase's first round is paired. Optional;
    // readers default to false. Only decides whether the start-meeting step is
    // offered — playerMeetingStatus alone says whether a meeting is live.
    playerMeeting: v.optional(v.boolean()),
    playerMeetingStatus: v.optional(playerMeetingStatusValidator),
    // In a draft event a later phase drafts again unless this is set (shared
    // phaseDrafts). Ignored for other formats and for the first phase.
    keepDecks: v.optional(v.literal(true)),
    draftStatus: v.optional(draftStatusValidator),
    // Which seating is the draft's (see draftSeats). Set with draftStatus.
    draftSeating: v.optional(v.number()),
    updatedAt: v.number(),
  }).index("by_tournamentId_and_phaseOrder", ["tournamentId", "phaseOrder"]),

  // One row per player seated at a phase's player meeting, snapshotted when
  // the meeting starts. Rows are immutable and never deleted on drop — readers
  // live-join registration status to strike dropped players. Players who
  // register after the snapshot simply have no row.
  playerMeetingSeats: defineTable({
    tournamentId: v.id("tournaments"),
    tournamentPhaseId: v.id("tournamentPhases"),
    registrationId: v.id("tournamentRegistrations"),
    // Denormalized at snapshot time so the seating list renders without joins.
    playerName: v.union(v.string(), v.null()),
    tableNumber: v.number(),
    updatedAt: v.number(),
  })
    .index("by_tournamentPhaseId_and_tableNumber", [
      "tournamentPhaseId",
      "tableNumber",
    ])
    .index("by_tournamentPhaseId_and_registrationId", [
      "tournamentPhaseId",
      "registrationId",
    ]),

  // One row per player seated for a phase's draft. Rows never change:
  // readers live-join the registration for its name and status. Undoing the
  // draft clears the phase's draftSeating and deletes them in scheduled
  // batches, so read them only through the phase (model/draft.ts).
  draftSeats: defineTable({
    tournamentId: v.id("tournaments"),
    tournamentPhaseId: v.id("tournamentPhases"),
    // The tournament's draftsSeated count when these seats were dealt. It
    // never repeats, so a new draft can be seated before the old is deleted.
    seating: v.number(),
    registrationId: v.id("tournamentRegistrations"),
    podNumber: v.number(),
    // 1-based and clockwise around the table, so packs pass left to seat + 1.
    seatNumber: v.number(),
  })
    .index("by_tournamentPhaseId_and_seating_and_podNumber_and_seatNumber", [
      "tournamentPhaseId",
      "seating",
      "podNumber",
      "seatNumber",
    ])
    .index("by_tournamentPhaseId_and_seating_and_registrationId", [
      "tournamentPhaseId",
      "seating",
      "registrationId",
    ]),

  tournamentRounds: defineTable({
    // The round's current standings. Recompletion, a late entry or a
    // disqualification writes a whole new snapshot and moves this pointer in
    // one transaction. Reopening the round clears it. Rows under any other
    // snapshot are retired and await deletion, so reach them only through here.
    standingsId: v.optional(v.id("standingsSnapshots")),
    // Rows in that snapshot, so staff can load it a page at a time.
    standingsCount: v.optional(v.number()),
    // How many slices the round's matches were dealt into (see
    // tournamentMatches.slice).
    matchSlices: v.number(),
    tournamentId: v.id("tournaments"),
    tournamentPhaseId: v.id("tournamentPhases"),
    roundNumber: v.number(),
    roundName: v.string(),
    roundStatus: tournamentRoundStatusValidator,
    // Absent while generated pairings are organizer-only. Setting this makes
    // the round visible to players through their subscribed queries.
    pairingsPublishedAt: v.optional(v.number()),
    // Manual standings releases only. Reopening retires this approval.
    standingsRelease: v.optional(
      v.object({ revision: v.number(), final: v.boolean() }),
    ),
    // Set on the first manual edit. Release, results and clock changes leave
    // the generated pairing sheet valid.
    pairingRevision: v.optional(v.number()),
    // Swiss manual edits number new tables independently of sparse requests.
    nextManualTable: v.optional(v.number()),
    // Keep held edits in the original range if staff change the next draw.
    startingTable: v.optional(v.number()),
    // The draw avoided other convention events' tables, so held edits must
    // too, whatever staff set for later draws.
    automaticTables: v.optional(v.boolean()),
    clockStarted: v.optional(v.literal(true)),
    // Completion permanently retires publication alerts, even after rewind.
    alertsRetired: v.optional(v.literal(true)),
    // The tournament's standingsRewindRevision at completion. Part of the
    // standings version, so replaying a round never repeats an earlier one.
    completedAfterRewinds: v.optional(v.number()),
    updatedAt: v.number(),
  }).index("by_tournamentPhaseId_and_roundNumber", [
    "tournamentPhaseId",
    "roundNumber",
  ]),

  // A rewound bye can outlive its round until scheduled cleanup. Read by
  // ID through requireMatch (see liveMatch) or verify the round is live.
  tournamentMatches: defineTable({
    tournamentId: v.id("tournaments"),
    tournamentPhaseId: v.id("tournamentPhases"),
    tournamentRoundId: v.id("tournamentRounds"),
    // Byes have no table assignment; in the round index they sort before
    // numbered matches because undefined orders first.
    tableNumber: v.optional(v.number()),
    // Which share of the round this match loads with. Clients subscribe to
    // each slice separately, so one result re-reads one slice. Never changes.
    slice: v.number(),
    // Single elimination only: the match's 1-based seat-pair position within
    // its bracket round, byes included. The next round is paired from seat
    // winners in this order, which the table index cannot supply — byes have
    // no table, so it hoists them out of their bracket position.
    bracketSeat: v.optional(v.number()),
    matchStatus: tournamentMatchStatusValidator,
    // Set when a player self-reports the result; absent once an organizer
    // records or overrides it. Used for attribution in Pairings.
    reportedByRegistrationId: v.optional(v.id("tournamentRegistrations")),
    // The revision that is the match's current result; absent while the
    // match has none. Older revisions for the match are superseded history.
    currentResultRevisionId: v.optional(v.id("matchResultRevisions")),
    // The current revision's kind, denormalized so round-level guards (the
    // rewind "untouched round" check) can tell entered results from
    // automatic ones without reading every revision. Written together with
    // currentResultRevisionId, absent exactly when it is.
    currentResultKind: v.optional(matchResultKindValidator),
    // Staff-granted extra time for this match alone, on top of the round
    // timer (CONTEXT.md "Match Time Extension"). Absent when none applies.
    timeExtension: v.optional(matchTimeExtensionValidator),
    // Counts every grant, change, and removal of timeExtension; absent means
    // none yet. The staff dialog echoes it back so a write from a form that
    // has gone stale is refused (model/timer.ts requireUnchangedExtension).
    // It outlives a removal, which is why it sits beside the extension.
    timeExtensionRevision: v.optional(v.number()),
    // Staff-only Ghost Match. The revision survives reopening to reject
    // stale forms even after a mark/reopen cycle. Notes live in the journal.
    // At most two seats. A clock change cannot notify a seat twice.
    inAppReminders: v.optional(
      v.array(
        v.object({
          schedule: v.string(),
          registrationId: v.id("tournamentRegistrations"),
        }),
      ),
    ),
    tableEmpty: v.optional(v.literal(true)),
    tableStatusRevision: v.optional(v.number()),
    updatedAt: v.number(),
  })
    // Kept: the notification fan-out pages a round across transactions, and
    // manual pairing can move a match to another table between pages.
    // eslint-disable-next-line @convex-dev/no-duplicate-indexes
    .index("by_tournamentRoundId", ["tournamentRoundId"])
    .index("by_tournamentRoundId_and_tableNumber", [
      "tournamentRoundId",
      "tableNumber",
    ])
    .index("by_tournamentRoundId_and_slice_and_tableNumber", [
      "tournamentRoundId",
      "slice",
      "tableNumber",
    ]),

  // How far along a round's results are, counted in the same transaction as
  // every match write (model/matchTally.ts). The organizer board reads these
  // few rows in place of every match and seat. They are not on the round:
  // every player's view reads that, and a result must not re-run them all.
  // Sharded by match so tables reporting together rarely conflict.
  matchTallies: defineTable({
    tournamentRoundId: v.id("tournamentRounds"),
    shard: v.number(),
    ...matchTallyFields,
  }).index("by_tournamentRoundId_and_shard", ["tournamentRoundId", "shard"]),

  // Who is seated in each slice of a round (tournamentMatches.slice), written
  // only when a pairing is made or broken. The organizer board finds the
  // unpaired players here, so a result never makes it read every seat.
  roundSeatings: defineTable({
    tournamentRoundId: v.id("tournamentRounds"),
    slice: v.number(),
    playerIds: v.array(v.id("tournamentRegistrations")),
  }).index("by_tournamentRoundId_and_slice", ["tournamentRoundId", "slice"]),

  // Append-only history of every result a match has carried, one row per
  // entry or override — the adjudication record behind the denormalized
  // current-result fields on tournamentMatchPlayers, which stay the hot read
  // model for standings and pairings. Rows are immutable (no updatedAt;
  // _creationTime is the entry timestamp). Tournament deletion drains revisions first.
  // Large rewinds retire the round immediately and schedule removal
  // of automatic revisions, seats and excess bye matches by immutable ID.
  matchResultRevisions: defineTable({
    tournamentId: v.id("tournaments"),
    tournamentMatchId: v.id("tournamentMatches"),
    kind: matchResultKindValidator,
    // One line per player: two for played results, one for byes.
    lines: v.array(matchResultLineValidator),
    // Who entered the result. Absent for system-written revisions: byes at
    // pairing time and seeded test simulation.
    actorUserId: v.optional(v.id("users")),
    actorRole: v.optional(auditActorRoleValidator),
    // Optional organizer note explaining a correction, for dispute context
    // beyond what the audit log records.
    note: v.optional(v.string()),
  }).index("by_tournamentMatchId", ["tournamentMatchId"]),

  tournamentMatchPlayers: defineTable({
    tournamentRoundId: v.id("tournamentRounds"),
    tournamentMatchId: v.id("tournamentMatches"),
    playerId: v.id("tournamentRegistrations"),
    // Denormalized from the registration at pairing time so the pairings list
    // query renders names without a per-row user join. A copy of the
    // registration's optional stamp; present on every row, since the start
    // gate admits only named entrants to play.
    playerName: v.optional(v.string()),
    opponentPlayerId: v.optional(v.id("tournamentRegistrations")),
    matchPointsEarned: v.optional(v.number()),
    gameWins: v.optional(v.number()),
    gameLosses: v.optional(v.number()),
    // Drawn games are shared by both players, so a match's two rows always
    // carry the same value. Absent (like the fields above) until a result is
    // recorded.
    gameDraws: v.optional(v.number()),
    isBye: v.boolean(),
    updatedAt: v.number(),
  })
    .index("by_tournamentRoundId_and_tournamentMatchId_and_playerId", [
      "tournamentRoundId",
      "tournamentMatchId",
      "playerId",
    ])
    .index("by_tournamentMatchId_and_playerId", [
      "tournamentMatchId",
      "playerId",
    ])
    .index("by_playerId_and_tournamentRoundId", [
      "playerId",
      "tournamentRoundId",
    ]),

  // How many of an event's confirmed entries have left active play, by status.
  // Written only by model/participation.ts, in the same transaction as the
  // registrations. The organizer board and automatic table numbers read it
  // without scanning the non-active roster. It has its own row because every
  // player's queries read the tournament, and a drop must not re-run them.
  // An event without a row has had no departures. The active count is
  // confirmed minus the sum.
  participationCounts: defineTable({
    tournamentId: v.id("tournaments"),
    ...participationCountsValidator.fields,
  }).index("by_tournamentId", ["tournamentId"]),

  // One version of a round's standings. Current only while the round's
  // standingsId names it. Its rows, its history and then this document are
  // deleted in scheduled batches once it is retired.
  standingsSnapshots: defineTable({
    tournamentId: v.id("tournaments"),
    tournamentRoundId: v.id("tournamentRounds"),
    // Unguessable. getStandingsKey hands it to a confirmed entrant, and the
    // table itself is then read without an identity so they share one result.
    readKey: v.string(),
  }).index("by_tournamentId", ["tournamentId"]),

  // Everything the next round's standings and pairings need that no table
  // shows, in chunks of consecutive ranks. It never leaves the server.
  standingsHistories: defineTable({
    snapshotId: v.id("standingsSnapshots"),
    players: v.array(
      v.object({
        playerId: v.id("tournamentRegistrations"),
        // One entry per round played, in order. Cumulative through the round,
        // as are the totals below, so match history is never re-read.
        opponentIds: v.array(v.id("tournamentRegistrations")),
        gameWins: v.number(),
        gameLosses: v.number(),
        gameDraws: v.number(),
        // Kept so the percentages a player feeds into opponents' tiebreakers
        // can exclude their byes (see model/standings.ts).
        byeCount: v.number(),
        byeGameWins: v.number(),
      }),
    ),
  }).index("by_snapshotId", ["snapshotId"]),

  roundStandings: defineTable({
    // What staff approved. Names still follow the account.
    released: v.optional(releasedStanding),
    snapshotId: v.id("standingsSnapshots"),
    tournamentId: v.id("tournaments"),
    tournamentPhaseId: v.id("tournamentPhases"),
    tournamentRoundId: v.id("tournamentRounds"),
    playerId: v.id("tournamentRegistrations"),
    // The player-safe name, copied from the registration when the standings
    // row is written so the standings list query renders names without a
    // per-row user join, and re-stamped on the latest completed round's row
    // after a rename (syncRegistrationNameStamps) or when rewind promotes
    // that round. Absent only if the registration had no name as the row was
    // written — an entry enrolled by email that nobody named, which the
    // start and meeting gates keep out of play; both standings queries treat
    // the stamp as final (no read-through).
    playerName: v.optional(v.string()),
    rank: v.number(),
    matchPoints: v.number(),
    matchWins: v.number(),
    matchLosses: v.number(),
    matchDraws: v.number(),
    opponentMatchWinPct: v.number(),
    gameWinPct: v.number(),
    opponentGameWinPct: v.number(),
    // Swiss standings use "not_started". Once single elimination begins,
    // this snapshots whether the player is still advancing, was eliminated
    // or missed a cut. Only a bracket seat has an elimination round.
    // A drop before no-cut seeding is eliminated without a round number.
    playoffStatus: v.union(
      v.literal("not_started"),
      v.literal("active"),
      v.literal("eliminated"),
      v.literal("cut"),
    ),
    eliminatedInRoundNumber: v.optional(v.number()),
    // A disqualified player's row stays at the tail and holds no place. The
    // rest of the row is a snapshot from the end of the round, so drops,
    // reinstatements and cuts appear only on the registration.
    disqualified: v.optional(v.literal(true)),
    sortKey: v.number(),
    updatedAt: v.number(),
  })
    .index("by_snapshotId_and_playerId", ["snapshotId", "playerId"])
    .index("by_snapshotId_and_rank", ["snapshotId", "rank"])
    // The newest row is current unless a rewind retired its snapshot
    // (model/latestStanding.ts).
    .index("by_playerId", ["playerId"]),

  // One index entry per registration with formal history. A Claim moves
  // just this pointer, regardless of the number of private revisions.
  conductSubjects: defineTable({
    ...subject,
    organizationId: v.id("organizations"),
    participantId: v.id("participants"),
  })
    .index("by_tournamentId", ["tournamentId"])
    .index("by_registrationId", ["registrationId"])
    .index("by_organizationId_and_participantId", [
      "organizationId",
      "participantId",
    ]),

  conductEntries: defineTable({
    ...subject,
    actorUserId: v.id("users"),
    actorName: v.string(),
    previousId: v.optional(v.id("conductEntries")),
    originalId: v.optional(v.id("conductEntries")),
    change,
  })
    .index("by_tournamentId", ["tournamentId"])
    .index("by_registrationId", ["registrationId"])
    .index("by_previousId", ["previousId"])
    .index("by_change_outcome_auditEventId_and_registrationId", [
      "change.outcome.auditEventId",
      "registrationId",
    ]),

  conductAccess: defineTable({
    ...subject,
    actorUserId: v.id("users"),
    organizationId: v.id("organizations"),
    participantId: v.id("participants"),
    scope: v.union(
      v.literal("current"),
      v.literal("prior"),
      v.literal("directory"),
    ),
  }).index("by_tournamentId", ["tournamentId"]),

  conductRetention: defineTable({
    tournamentId: v.id("tournaments"),
    expiresAt: v.number(),
  })
    .index("by_tournamentId", ["tournamentId"])
    .index("by_expiresAt", ["expiresAt"]),

  // Append-only audit trail of tournament actions (result entries and edits,
  // drops, lifecycle changes) for dispute resolution. Rows are immutable — no
  // updatedAt; _creationTime is the event timestamp. Deleted only when the
  // whole tournament is deleted. Organizer-only: a player reference may
  // carry an account's email as its label (see auditPlayerRefValidator).
  tournamentAuditEvents: defineTable({
    tournamentId: v.id("tournaments"),
    // Absent exactly when actorRole is "system" (payment webhooks and
    // scheduled sweeps have no acting user).
    actorUserId: v.optional(v.id("users")),
    // Denormalized at write time so the log renders without per-row user
    // joins and reflects the actor's name as of the action.
    actorName: v.union(v.string(), v.null()),
    actorRole: auditActorRoleValidator,
    event: tournamentAuditEventValidator,
  })
    .index("by_tournamentId", ["tournamentId"])
    .index("by_event_revisionId", ["event.revisionId"])
    .index("by_event_player_registrationId_and_event_type", [
      "event.player.registrationId",
      "event.type",
    ]),

  tournamentTestConfigs: defineTable({
    tournamentId: v.id("tournaments"),
    dummyPlayerCount: v.number(),
    roundsToGenerate: v.number(),
    seed: v.number(),
    updatedAt: v.number(),
  }).index("by_tournamentId", ["tournamentId"]),

  // Seeded dummy players are Guest participants (no user account), so test
  // events exercise the same identity paths a real guest enrollment will.
  testTournamentPlayers: defineTable({
    tournamentId: v.id("tournaments"),
    participantId: v.id("participants"),
    playerNumber: v.number(),
    updatedAt: v.number(),
  }).index("by_tournamentId_and_playerNumber", [
    "tournamentId",
    "playerNumber",
  ]),
});
