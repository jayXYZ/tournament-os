import {
  DAY,
  HOUR,
  RateLimiter,
  SECOND,
  type RateLimitConfig,
} from "@convex-dev/rate-limiter";

import { components } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { requireIdentity } from "./auth";

// Application-layer abuse controls for the self-serve mutation surface: every
// mutation an authenticated account can call without holding a privileged
// role, plus the membership-gated mutations that create rows or storage —
// membership is not a scarcity gate, because any account can mint its own
// organization. Buckets are keyed per identity, so one abusive account never
// starves anyone else. The limits curb scripted write amplification
// (audit logs, file uploads, registration churn, and dummy-user seeding).
// Repeated Stripe sandbox runs can exhaust the shared fixture budgets.
// devSeed.prepareStripeE2E restores low balances before a test worker starts.
//
// Organizer event-day operations (pairing, timers, result entry, round
// completion, roster decisions) intentionally carry no limits: they run in
// bursts on event day and their blast radius is confined to the organizer's
// own events.
//
// Convex rolls back all writes — including the bucket debit — when a mutation
// throws, so these buckets meter successful calls only; hammering a mutation
// that always fails is compute abuse, which platform-level protection covers.
// Queries cannot be metered here at all (they cannot write), so the query
// surface relies on bounded reads, clamped page sizes, and viewer gating
// instead. The full policy lives in docs/rate-limiting.md.
const limits = {
  // Runs on every sign-in; each browser E2E test signs in afresh.
  upsertMe: { kind: "token bucket", rate: 120, period: HOUR, capacity: 60 },
  // Devices refresh on every resume and token rotation. Keep preference
  // changes independent so that disabling alerts is still available.
  pushDevice: { kind: "token bucket", rate: 360, period: HOUR, capacity: 60 },
  notifications: {
    kind: "token bucket",
    rate: 120,
    period: HOUR,
    capacity: 30,
  },
  // Each save can re-stamp the account's whole history. Refused saves (a taken
  // username) roll back without spending a token.
  savePlayerNames: {
    kind: "token bucket",
    rate: 20,
    period: HOUR,
    capacity: 10,
  },
  updateProfileSettings: {
    kind: "token bucket",
    rate: 60,
    period: HOUR,
    capacity: 20,
  },
  // registerSelf and cancelMyRegistration each write audit rows and flip the
  // denormalized confirmed count, so churning between them is the abuse case;
  // both draw from their own bucket at the same rate.
  registerSelf: { kind: "token bucket", rate: 60, period: HOUR, capacity: 20 },
  cancelRegistration: {
    kind: "token bucket",
    rate: 60,
    period: HOUR,
    capacity: 20,
  },
  // Only new sharing grants consume tokens. A player can always revoke or erase.
  shareRegistration: {
    kind: "token bucket",
    rate: 60,
    period: HOUR,
    capacity: 20,
  },
  dropSelf: { kind: "token bucket", rate: 30, period: HOUR, capacity: 10 },
  // A real player reports at most once a round.
  reportResult: { kind: "token bucket", rate: 120, period: HOUR, capacity: 40 },
  // Every resubmission before lock is legitimate, but each appends an audit
  // row, so the budget bounds audit-log growth per player.
  submitDecklist: {
    kind: "token bucket",
    rate: 60,
    period: HOUR,
    capacity: 15,
  },
  // Organizations are the root grant for every organizer surface, so minting
  // them is the strictest limit here.
  createOrganization: {
    kind: "token bucket",
    rate: 12,
    period: DAY,
    capacity: 3,
  },
  // An organizer can fill a full event in one burst. Revocation remains
  // available even at zero balance, and consumes an existing grant.
  eventStaffCode: {
    kind: "token bucket",
    rate: 30,
    period: HOUR,
    capacity: 10,
  },
  assignEventStaff: {
    kind: "token bucket",
    rate: 120,
    period: HOUR,
    capacity: 32,
  },
  // Shared staff and tournament invitation budget, including resends.
  invitationRecipient: {
    kind: "token bucket",
    rate: 3,
    period: HOUR,
    capacity: 2,
  },
  inviteMember: { kind: "token bucket", rate: 60, period: HOUR, capacity: 20 },
  // Shared by generateProfileImageUploadUrl and updateProfileImage, so one
  // completed upload costs two tokens; the budget is really about upload URLs,
  // each of which can mint an orphaned storage blob.
  profileImageUpload: {
    kind: "token bucket",
    rate: 30,
    period: HOUR,
    capacity: 10,
  },
  // Shared by createTournament, createTournamentWithPhases, and
  // createTestTournament — the test path also seeds dummy users, so it must
  // not be the cheap way around the limit.
  createTournament: {
    kind: "token bucket",
    rate: 60,
    period: HOUR,
    capacity: 20,
  },
  // Conventions are rarer than tournaments but each is a root for badge
  // sales and child events, so minting them gets its own tournament-sized
  // budget. Badge register/cancel and badge checkout deliberately share the
  // registerSelf/cancelRegistration/createCheckout buckets — the abuse case
  // (per-identity write churn) is identical, and one account churning both
  // surfaces should drain one budget, not two.
  createConvention: {
    kind: "token bucket",
    rate: 60,
    period: HOUR,
    capacity: 20,
  },
  // Each call inserts up to a tournament-capacity's worth of guest
  // participant and registration rows, so it gets its own budget on top of
  // createTournament's.
  seedTestPlayers: {
    kind: "token bucket",
    rate: 60,
    period: HOUR,
    capacity: 20,
  },
  // Each download scans the confirmed roster and writes an audit event.
  exportRoster: {
    kind: "token bucket",
    rate: 60,
    period: HOUR,
    capacity: 20,
  },
  // Organizer enrollment — enrollPlayer (by email), addGuest (by name), and
  // a convention's addGuestBadge (by name) share this bucket — can mint a
  // guest participant row per call (plus the
  // registration and its audit row), so unlike the rest of roster
  // management it is row growth and gets a budget — sized for an organizer
  // keying in a walk-up field by hand at the door, which is one player
  // every few seconds in a burst, not a script.
  enrollPlayer: {
    kind: "token bucket",
    rate: 600,
    period: HOUR,
    capacity: 120,
  },
  // Each call can mint a Stripe connected account (first time) and always
  // mints a single-use onboarding link. Sized for an owner fumbling through
  // onboarding a few times (expired links re-enter here), not for scripts
  // minting external accounts with our key.
  stripeOnboarding: {
    kind: "token bucket",
    rate: 24,
    period: DAY,
    capacity: 8,
  },
  // One Stripe account retrieve per call; cheap, but bounded so a script
  // cannot hammer the Stripe API under our key.
  refreshStripeStatus: {
    kind: "token bucket",
    rate: 60,
    period: HOUR,
    capacity: 20,
  },
  // One Stripe refunds list per call (payments/refunds.ts checkRefundStatus),
  // read under our key against the platform account's shared request
  // budget. Sized for an owner working through a payout card of stalled
  // refunds after an outage — dozens of rows, one check each — not for a
  // script listing refunds on our behalf.
  checkRefundStatus: {
    kind: "token bucket",
    rate: 120,
    period: HOUR,
    capacity: 40,
  },
  // One SDK lookup. A closed connection can trigger a second GET.
  checkChargeFee: {
    kind: "token bucket",
    rate: 120,
    period: HOUR,
    capacity: 40,
  },
  // One single-use Express Dashboard login link per call; same shape as the
  // status refresh — cheap, but minted under our key.
  stripeDashboardLink: {
    kind: "token bucket",
    rate: 60,
    period: HOUR,
    capacity: 20,
  },
  // Upload addresses for overlay images and fonts (broadcasts/looks.ts). A
  // design can take a dozen files in one sitting.
  broadcastUpload: {
    kind: "token bucket",
    rate: 60,
    period: HOUR,
    capacity: 40,
  },
  // Looking up a card's other printings (broadcasts/cards.ts). Only a lookup
  // that is not already saved counts.
  cardPrintings: {
    kind: "token bucket",
    rate: 240,
    period: HOUR,
    capacity: 30,
  },
  // The same lookups from everyone together. Scryfall allows two searches a
  // second and blocks us for 30 seconds past that.
  scryfallSearch: {
    kind: "token bucket",
    rate: 1,
    period: SECOND,
    capacity: 1,
  },
  // Each call files a registration/order row pair and mints a Stripe
  // Checkout Session. Sized like registerSelf — churn is the abuse case, and
  // every attempt creates external Stripe objects under our key.
  createCheckout: {
    kind: "token bucket",
    rate: 30,
    period: HOUR,
    capacity: 10,
  },
} satisfies Record<string, RateLimitConfig>;

export const rateLimiter = new RateLimiter(components.rateLimiter, limits);

export type RateLimitName = keyof typeof limits;

// Debits the calling identity once per operation (per entrant for CSV), throwing
// the component's RateLimited ConvexError when the bucket is empty. Keyed by
// tokenIdentifier rather than the users row so it works before the row exists
// (upsertMe) and never needs a database read. Single-seat callers place this first in the
// handler: unauthenticated calls fail here with the same "Not authenticated"
// they would get from the handler's own auth resolution.
export async function enforceRateLimit(
  ctx: MutationCtx,
  name: RateLimitName,
  count = 1,
) {
  const identity = await requireIdentity(ctx);
  await rateLimiter.limit(ctx, name, {
    count,
    key: identity.tokenIdentifier,
    throws: true,
  });
}

// Shared within one organization across senders and invitation kinds. Keep addresses
// out of component arguments and rate-limit errors.
export async function limitInvitationRecipient(
  ctx: MutationCtx,
  organizationId: Id<"organizations">,
  email: string,
) {
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify([organizationId, email])),
  );
  const key = btoa(String.fromCharCode(...new Uint8Array(hash)));
  await rateLimiter.limit(ctx, "invitationRecipient", { key, throws: true });
}
