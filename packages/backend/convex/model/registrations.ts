import { requestOnDemandClose, requestOnDemandStart } from "./onDemand";
import type {
  IndexRangeBuilder,
  OrderedQuery,
  PaginationOptions,
} from "convex/server";

import type { DataModel, Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { RegistrationFilter } from "../validators";
import { userError } from "./errors";
import {
  type RegistrationNameStamp,
  nameStampIsStale,
  registrationHasUsableName,
  restampRegistrationRow,
} from "./nameStamps";
import { ORGANIZER_LIST_PAGE_SIZE } from "./pagination";
import { participantForUser } from "./participants";

// Hard ceiling on players (and therefore matches) per tournament. Bounds every
// per-tournament `.take(...)` so list and standings queries stay well under
// Convex's 4,096 index-ranges-read-per-transaction limit. Raising this requires
// re-checking that the read queries denormalize joins (see playerName fields)
// rather than reading through per row.
export const MAX_TOURNAMENT_PLAYERS = 2048;

// Every withdrawal has a new fact version, even for a staff seat that
// never held a payment order. This is a comparison value, not a grant.
export async function cancelledFiling(
  registration: Doc<"tournamentRegistrations"> | null,
) {
  if (registration?.entryStatus !== "cancelled") return undefined;
  // A matching Guest may still belong to an unmerged participant.
  // Its registration ID must not be exposed by the Claim preview.
  const bytes = new TextEncoder().encode(
    JSON.stringify([registration._id, registration.factVersion ?? 0]),
  );
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return btoa(String.fromCharCode(...new Uint8Array(digest)));
}

// Registration and badge rows one re-stamp rewrites when an account's name
// changes (syncRegistrationNameStamps), per table, over the participant's
// rows. Far above any real player's history; a history past
// the bound keeps its old labels on rows beyond it.
const NAME_RESTAMP_BOUND = 1024;
// Every entry status, those that hold or await a seat first.
const NAME_RESTAMP_ORDER = [
  "confirmed",
  "pending",
  "waitlisted",
  "rejected",
  "cancelled",
] as const;

// Write budget per transaction when re-syncing the denormalized
// tournamentStartDate after a reschedule, matching DELETE_BATCH_SIZE in
// model/deletion.ts. Registration churn on a large event can exceed this, so
// callers reschedule until every row matches.
export const START_DATE_SYNC_BATCH_SIZE = 512;

// Patches up to START_DATE_SYNC_BATCH_SIZE registrations whose denormalized
// tournamentStartDate is stale. "Stale" is expressed as the two
// by_tournamentId_and_tournamentStartDate half-ranges on either side of the
// target (an index range cannot say !=), so a batch reads only stale rows —
// cancelled churn included — never the already-synced remainder, and a full
// chain costs reads linear in the tournament's rows. Returns true once both
// ranges are empty; false means rows may remain and the caller should run
// another batch (e.g. by rescheduling itself via ctx.scheduler.runAfter).
// Staleness is recomputed against the startDate the caller read in this
// transaction, so a reschedule landing mid-chain simply makes previously
// synced rows stale again and every chain converges on the latest value.
export async function syncRegistrationStartDatesBatch(
  ctx: MutationCtx,
  tournamentId: Id<"tournaments">,
  startDate: number,
): Promise<boolean> {
  const now = Date.now();
  const stale = await ctx.db
    .query("tournamentRegistrations")
    .withIndex("by_tournamentId_and_tournamentStartDate", (q) =>
      q.eq("tournamentId", tournamentId).lt("tournamentStartDate", startDate),
    )
    .take(START_DATE_SYNC_BATCH_SIZE);
  if (stale.length < START_DATE_SYNC_BATCH_SIZE) {
    stale.push(
      ...(await ctx.db
        .query("tournamentRegistrations")
        .withIndex("by_tournamentId_and_tournamentStartDate", (q) =>
          q
            .eq("tournamentId", tournamentId)
            .gt("tournamentStartDate", startDate),
        )
        .take(START_DATE_SYNC_BATCH_SIZE - stale.length)),
    );
  }
  for (const registration of stale) {
    await ctx.db.patch("tournamentRegistrations", registration._id, {
      tournamentStartDate: startDate,
      updatedAt: now,
    });
  }
  // A full page cannot prove the ranges are drained; the next batch observes
  // them empty and reports done.
  return stale.length < START_DATE_SYNC_BATCH_SIZE;
}

// The name stamps and the readiness rule live in model/nameStamps.ts (the
// participant module's Claim needs them without importing this module);
// re-exported here so the registration module stays their public home.
export {
  type RegistrationNameStamp,
  playersAwaitingDetailsReason,
  registrationHasUsableName,
  organizerPlayerName,
  registrationKnownNames,
  registrationNameStamp,
  registrationOrganizerLabel,
  restampRegistrationRow,
  unnamedRegistrations,
} from "./nameStamps";

// Rewrites the name stamps on every row an account holds after its name
// changed (upsertUser, the only writer of users.name): its
// tournament registrations and convention badges in every entry status,
// through restampRegistrationRow. Rows whose stamps already match are
// skipped, so an unchanged sign-in writes nothing. Live entries come first,
// newest events before older ones. Past the bound, rejected and cancelled
// rows keep a stale name until staff bring them back (refreshAccountNames).
export async function syncRegistrationNameStamps(
  ctx: MutationCtx,
  userId: Id<"users">,
  stamp: RegistrationNameStamp,
  now: number,
): Promise<void> {
  const participant = await participantForUser(ctx, userId);
  if (!participant) {
    return;
  }

  let registrationsLeft = NAME_RESTAMP_BOUND;
  let badgesLeft = NAME_RESTAMP_BOUND;
  for (const entryStatus of NAME_RESTAMP_ORDER) {
    const registrations = await ctx.db
      .query("tournamentRegistrations")
      .withIndex(
        "by_participantId_and_entryStatus_and_tournamentStartDate",
        (q) =>
          q.eq("participantId", participant._id).eq("entryStatus", entryStatus),
      )
      .order("desc")
      .take(registrationsLeft);
    registrationsLeft -= registrations.length;
    for (const registration of registrations) {
      await restampRegistrationRow(ctx, registration, stamp, now);
    }

    const badges = await ctx.db
      .query("conventionRegistrations")
      .withIndex("by_participantId_and_entryStatus", (q) =>
        q.eq("participantId", participant._id).eq("entryStatus", entryStatus),
      )
      .order("desc")
      .take(badgesLeft);
    badgesLeft -= badges.length;
    for (const badge of badges) {
      if (nameStampIsStale(badge, stamp)) {
        await ctx.db.patch("conventionRegistrations", badge._id, {
          ...stamp,
          updatedAt: now,
        });
      }
    }
  }
}

// Seating order for player meetings: alphabetical (case-insensitive,
// locale-aware) by the name shared with seatmates, tie-broken
// by registration createdAt so players with identical names still seat
// deterministically (the same tie-break pairing and standings use).
export function comparePlayersAlphabetically(
  a: { playerName: string; createdAt: number },
  b: { playerName: string; createdAt: number },
) {
  const byName = a.playerName.localeCompare(b.playerName, undefined, {
    sensitivity: "base",
  });
  return byName !== 0 ? byName : a.createdAt - b.createdAt;
}

export async function requireRegistration(
  ctx: QueryCtx,
  registrationId: Id<"tournamentRegistrations">,
) {
  const registration = await ctx.db.get(
    "tournamentRegistrations",
    registrationId,
  );
  if (!registration) {
    throw new Error("Registration not found");
  }
  return registration;
}

export async function registrationForParticipant(
  ctx: QueryCtx,
  tournamentId: Id<"tournaments">,
  participantId: Id<"participants">,
) {
  return await ctx.db
    .query("tournamentRegistrations")
    .withIndex("by_tournamentId_and_participantId", (q) =>
      q.eq("tournamentId", tournamentId).eq("participantId", participantId),
    )
    .unique();
}

// The account holder's registration for a tournament, resolved through their
// participant identity (registrations belong to participants, not users —
// see ADR 0002). Null when the user has no participant yet: every
// registration points at one, so none can exist.
export async function registrationForUser(
  ctx: QueryCtx,
  tournamentId: Id<"tournaments">,
  userId: Id<"users">,
) {
  const participant = await participantForUser(ctx, userId);
  if (!participant) {
    return null;
  }
  return await registrationForParticipant(ctx, tournamentId, participant._id);
}

// What the organizer "Continue as guest" action would do to a registration
// right now, or null when the action is unavailable: give an entry still
// awaiting player details its name for this event (model/roster.ts
// continueAsGuest). Offered on any such row while the event is still
// running — a cancelled entry can be named before it is restored — and never
// on an entry that already has a usable name: this is not a rename.
// continueAsGuest enforces this rule and organizer roster rows report it,
// so the client renders the action without re-deriving the rule.
export function registrationNameEffect(
  lifecycle: Doc<"tournaments">["lifecycle"],
  registration: Doc<"tournamentRegistrations">,
): "name" | null {
  if (registrationHasUsableName(registration)) {
    return null;
  }
  return lifecycle === "upcoming" || lifecycle === "in_progress"
    ? "name"
    : null;
}

// What the organizer "drop player" action would do to a registration right
// now, or null when the action is unavailable. Before play the action cancels
// the entry (freeing the seat), so it also covers dropped rows a round-one
// rewind preserved; in play, active and eliminated players can still
// drop, while dropped and disqualified ones cannot drop again.
// dropRegistration enforces this rule and organizer roster rows report it, so
// the client renders the action without re-deriving the rule.
export function registrationDropEffect(
  lifecycle: Doc<"tournaments">["lifecycle"],
  registration: Doc<"tournamentRegistrations">,
): "cancel" | "drop" | null {
  if (registration.entryStatus !== "confirmed") {
    return null;
  }
  if (lifecycle === "upcoming") {
    return registration.participationStatus === "active" ||
      registration.participationStatus === "dropped"
      ? "cancel"
      : null;
  }
  if (lifecycle !== "in_progress") {
    return null;
  }
  return registration.participationStatus === "dropped" ||
    registration.participationStatus === "disqualified"
    ? null
    : "drop";
}

// Compare the organizer's review with the write transaction. An entry can
// be claimed or re-entered under the same id. A replacement held match can
// carry the same warning. Keep names, emails and order ids out of the token.
export async function organizerDropToken(
  tournament: Doc<"tournaments">,
  registration: Doc<"tournamentRegistrations">,
  concessionMatchId?: Id<"tournamentMatches">,
  refundOrderIds?: Id<"paymentOrders">[],
) {
  const effect = registrationDropEffect(tournament.lifecycle, registration);
  if (!effect) return null;
  const bytes = new TextEncoder().encode(
    JSON.stringify([
      registration._id,
      registration.participantId,
      registration.updatedAt,
      registration.factVersion,
      registration.admissionRevision,
      registration.playerName,
      registration.organizerLabel,
      registration.participationStatus,
      // A draft seated since the review may have given the player a new seat.
      tournament.draftsSeated,
      effect,
      effect === "cancel" ? tournament.entryFeeCents : null,
      effect === "cancel" ? registration.paymentStatus : null,
      effect === "cancel" ? registration.seatOrderId : null,
      concessionMatchId,
      refundOrderIds,
    ]),
  );
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return btoa(String.fromCharCode(...new Uint8Array(digest)));
}

// What the organizer "disqualify" action would do to a registration right
// now, or null when the action is unavailable. A disqualification exists
// only while the tournament is live (CONTEXT.md "Disqualification (DQ)"),
// and reaches any confirmed entrant not already disqualified: penalties are
// still issued to a player who dropped or was eliminated first.
// applyAdjudication enforces this rule and organizer roster rows report it.
export function registrationDisqualifyEffect(
  lifecycle: Doc<"tournaments">["lifecycle"],
  registration: Doc<"tournamentRegistrations">,
): "disqualify" | null {
  return lifecycle === "in_progress" &&
    registration.entryStatus === "confirmed" &&
    registration.participationStatus !== "disqualified"
    ? "disqualify"
    : null;
}

// What the organizer "reinstate" action would do to a registration right
// now, or null when the action is unavailable — registrationDropEffect's
// counterpart. Before play a cancelled entry is restored to a confirmed seat
// (retaking one, so capacity applies — see restoreEntry in model/roster.ts);
// a dropped participant is reinstated to play in either live lifecycle,
// because undoing the start preserves drops into the upcoming event and both
// need the way back. The roster verbs enforce this rule
// and reinstateRegistration routes on it.
export function registrationReinstateEffect(
  lifecycle: Doc<"tournaments">["lifecycle"],
  registration: Doc<"tournamentRegistrations">,
): "restore" | "reinstate" | null {
  if (lifecycle === "upcoming" && registration.entryStatus === "cancelled") {
    return "restore";
  }
  if (
    (lifecycle === "upcoming" || lifecycle === "in_progress") &&
    registration.entryStatus === "confirmed" &&
    registration.participationStatus === "dropped"
  ) {
    return "reinstate";
  }
  return null;
}

// Repeated drops keep the admission and can share a timestamp. The
// registration stream advances on each competitive status transition.
export function reinstatementReview(
  lifecycle: Doc<"tournaments">["lifecycle"],
  registration: Doc<"tournamentRegistrations">,
  refusal: string | null = null,
): {
  canReinstate: boolean;
  reinstateVersion?: number;
  reinstateRefusal?: string;
} {
  if (refusal) return { canReinstate: false, reinstateRefusal: refusal };
  return registrationReinstateEffect(lifecycle, registration) === "reinstate"
    ? { canReinstate: true, reinstateVersion: registration.factVersion ?? 0 }
    : { canReinstate: false };
}

// What cancelling would do to a registration right now, or null when the
// action is unavailable: release a confirmed seat (the entry is cancelled,
// the seat count drops, and — because a cancelled row is the standing
// invitation back into a private event, see registerSelf — the player can
// later re-register), or withdraw a pending/waitlisted application, which
// never held a seat. cancelEntry routes on this; the organizer roster's drop
// button keeps offering only registrationDropEffect's confirmed-row
// "cancel", so the withdraw arm is the player's own way out of the review
// flow.
export function registrationCancelEffect(
  lifecycle: Doc<"tournaments">["lifecycle"],
  registration: Doc<"tournamentRegistrations">,
): "release" | "withdraw" | null {
  if (lifecycle !== "upcoming") {
    return null;
  }
  if (
    registration.entryStatus === "pending" ||
    registration.entryStatus === "waitlisted"
  ) {
    return "withdraw";
  }
  return registrationDropEffect(lifecycle, registration) === "cancel"
    ? "release"
    : null;
}

// What the organizer "approve" action would do to a registration right now,
// named by the state it would lift the entry out of, or null when the action
// is unavailable: confirm a pending application, promote a waitlisted one
// (approval doubles as manual waitlist promotion), or reverse a rejection —
// the deliberate way back that registerSelf refuses to be. Every arm lands
// in the same confirmed seat, so the previous state is the whole decision —
// it is what the approval's audit event records. Admission decisions exist
// only while the event is upcoming, even with registration closed: once play
// starts the way in is late entry and the way out is a drop. approveEntry
// enforces this rule; approval takes a seat, so capacity applies there.
export function registrationApproveEffect(
  lifecycle: Doc<"tournaments">["lifecycle"],
  registration: Doc<"tournamentRegistrations">,
): "pending" | "waitlisted" | "rejected" | null {
  if (lifecycle !== "upcoming") {
    return null;
  }
  return registration.entryStatus === "pending" ||
    registration.entryStatus === "waitlisted" ||
    registration.entryStatus === "rejected"
    ? registration.entryStatus
    : null;
}

// What the organizer "reject" action would do to a registration right now,
// or null when the action is unavailable. Three arms, because what a
// rejection takes away differs by where the entry stands: "decline" turns
// down a pending or waitlisted application; "remove" ejects a confirmed
// player and releases their seat; "bar" closes the door on a cancelled row,
// which would otherwise act as a standing invitation back into a private
// event (see registerSelf). Every arm ends in the same place — entryStatus
// "rejected", which registerSelf refuses to re-enter — so rejection is the
// one entry decision that sticks until an organizer approves the row again.
// rejectEntry enforces this rule.
export function registrationRejectEffect(
  lifecycle: Doc<"tournaments">["lifecycle"],
  registration: Doc<"tournamentRegistrations">,
): "decline" | "remove" | "bar" | null {
  if (lifecycle !== "upcoming") {
    return null;
  }
  switch (registration.entryStatus) {
    case "pending":
    case "waitlisted":
      return "decline";
    case "confirmed":
      // Only an active player can be removed by rejection. A rejection's
      // sanctioned reversal (approveEntry) re-admits to active play, so a
      // row carrying a competitive record — a drop preserved by a round-one
      // rewind — would have that record silently flattened by a
      // reject-then-approve round trip. The arm refuses instead: the ways to
      // act on a dropped row stay reinstate (undo the drop) and cancel
      // (release the held seat), and rejecting the row once cancelled still
      // bars re-entry.
      return registration.participationStatus === "active" ? "remove" : null;
    case "cancelled":
      return "bar";
    case "rejected":
      return null;
  }
}

// What the organizer "waitlist" action would do to a registration right now,
// or null when the action is unavailable: hold a pending application on the
// waitlist instead of deciding it. Only pending rows — a confirmed seat is
// never bumped back to the waitlist, and the ways off it are approval,
// rejection, or the player's own withdrawal. waitlistEntry enforces this
// rule.
export function registrationWaitlistEffect(
  lifecycle: Doc<"tournaments">["lifecycle"],
  registration: Doc<"tournamentRegistrations">,
): "waitlist" | null {
  return lifecycle === "upcoming" && registration.entryStatus === "pending"
    ? "waitlist"
    : null;
}

// The entry-review actions available on a registration row right now, as the
// organizer roster ships them to the client: the same projections the verbs
// enforce, with the approve arm additionally composed with the capacity rule
// approveEntry applies — approval takes a seat, so a full event offers no
// approve action (rejecting and waitlisting take no seat and stay
// available). One bundle, so a roster row can never offer an action its verb
// would refuse.
export function entryReviewActions(
  tournament: Doc<"tournaments">,
  registration: Doc<"tournamentRegistrations">,
  // queueBusy and canQueue in model/waitlist.ts.
  busy = false,
  queues = false,
) {
  const lifecycle = tournament.lifecycle;
  const approveEffect = registrationApproveEffect(lifecycle, registration);
  return {
    approveEffect:
      approveEffect !== null &&
      hasCapacityAvailable(tournament) &&
      !busy &&
      !registration.waitlistTicket
        ? approveEffect
        : null,
    rejectEffect: registrationRejectEffect(lifecycle, registration),
    waitlistEffect:
      tournament.automaticWaitlist && (!queues || !registration.awaitingReview)
        ? null
        : registrationWaitlistEffect(lifecycle, registration),
  };
}

// The tournament's historical field: every confirmed entrant, including
// players who later dropped, were eliminated, or were disqualified. Cancelled,
// rejected, pending, and waitlisted rows are excluded at the index boundary,
// so registration churn cannot exceed the standings capacity assumption.
export async function participantRegistrations(
  ctx: QueryCtx,
  tournamentId: Id<"tournaments">,
) {
  return await ctx.db
    .query("tournamentRegistrations")
    .withIndex("by_tournamentId_and_entryStatus_and_participationStatus", (q) =>
      q.eq("tournamentId", tournamentId).eq("entryStatus", "confirmed"),
    )
    .take(MAX_TOURNAMENT_PLAYERS);
}

export async function activeRegistrations(
  ctx: QueryCtx,
  tournamentId: Id<"tournaments">,
) {
  return await ctx.db
    .query("tournamentRegistrations")
    .withIndex("by_tournamentId_and_entryStatus_and_participationStatus", (q) =>
      q
        .eq("tournamentId", tournamentId)
        .eq("entryStatus", "confirmed")
        .eq("participationStatus", "active"),
    )
    .take(MAX_TOURNAMENT_PLAYERS);
}

// Whether staff have checked in or included any active player.
export async function hasAttendanceDecision(
  ctx: QueryCtx,
  tournamentId: Id<"tournaments">,
) {
  const decided = await ctx.db
    .query("tournamentRegistrations")
    .withIndex(
      "by_tournamentId_and_participationStatus_and_attendance_kind",
      (q) =>
        q
          .eq("tournamentId", tournamentId)
          .eq("participationStatus", "active")
          .gt("attendance.kind", undefined),
    )
    .first();
  return decided !== null;
}

// Every confirmed entrant who has dropped. Read from the index range rather
// than by joining registrations to a round's standings: the dropped field is
// normally a small fraction of the roster, while standings carry a row per
// participant.
export async function droppedRegistrations(
  ctx: QueryCtx,
  tournamentId: Id<"tournaments">,
) {
  return await ctx.db
    .query("tournamentRegistrations")
    .withIndex("by_tournamentId_and_entryStatus_and_participationStatus", (q) =>
      q
        .eq("tournamentId", tournamentId)
        .eq("entryStatus", "confirmed")
        .eq("participationStatus", "dropped"),
    )
    .take(MAX_TOURNAMENT_PLAYERS);
}

export async function disqualifiedRegistrations(
  ctx: QueryCtx,
  tournamentId: Id<"tournaments">,
) {
  return await ctx.db
    .query("tournamentRegistrations")
    .withIndex("by_tournamentId_and_entryStatus_and_participationStatus", (q) =>
      q
        .eq("tournamentId", tournamentId)
        .eq("entryStatus", "confirmed")
        .eq("participationStatus", "disqualified"),
    )
    .take(MAX_TOURNAMENT_PLAYERS);
}

// Private round views need the account label and current participation
// status. Use one bounded index range instead of one lookup per seat.
export async function organizerRoundEntries(
  ctx: QueryCtx,
  tournamentId: Id<"tournaments">,
) {
  const field = await participantRegistrations(ctx, tournamentId);
  return new Map(field.map((entry) => [entry._id, entry]));
}

// A participation status only exists on confirmed entries, so filtering to
// one pins entryStatus too (see registrationFilterValidator).
type ParticipationFilter = NonNullable<
  Doc<"tournamentRegistrations">["participationStatus"]
>;

function isParticipationFilter(
  filter: RegistrationFilter,
): filter is ParticipationFilter {
  switch (filter) {
    case "active":
    case "dropped":
    case "eliminated":
    case "disqualified":
      return true;
    case "awaiting_check_in":
    case "awaiting_review":
    case "waitlisted":
    case "confirmed":
    case "cancelled":
    case "rejected":
      return false;
  }
}

// The index range one Registrations tab filter stands for (see
// registrationFilterValidator): an entry status is a plain prefix of
// by_tournamentId_and_entryStatus_and_awaitingReview; the review queue is
// the pending rows that carry the flag. Both the list and the count read
// this, so "pending review" means the same rows everywhere. A participation
// status is a prefix of the other roster index instead
// (participationFilterRange).
function registrationFilterRange(
  q: IndexRangeBuilder<
    Doc<"tournamentRegistrations">,
    ["tournamentId", "entryStatus", "awaitingReview", "_creationTime"]
  >,
  tournamentId: Id<"tournaments">,
  filter: Exclude<
    RegistrationFilter,
    ParticipationFilter | "awaiting_check_in"
  >,
) {
  const scoped = q.eq("tournamentId", tournamentId);
  return filter === "awaiting_review"
    ? scoped.eq("entryStatus", "pending").eq("awaitingReview", true)
    : scoped.eq("entryStatus", filter);
}

// The index range a participation-status filter stands for: the confirmed
// entries in that competitive state, a prefix of
// by_tournamentId_and_entryStatus_and_participationStatus.
function participationFilterRange(
  q: IndexRangeBuilder<
    Doc<"tournamentRegistrations">,
    ["tournamentId", "entryStatus", "participationStatus", "_creationTime"]
  >,
  tournamentId: Id<"tournaments">,
  filter: ParticipationFilter,
) {
  return q
    .eq("tournamentId", tournamentId)
    .eq("entryStatus", "confirmed")
    .eq("participationStatus", filter);
}

// One page of a tournament's registration history, newest first — or, under
// a filter, only that slice of it: one entry status, one participation
// status of the confirmed entries, or the review queue (the applications
// awaiting a decision). The filter picks the index. Every walk is a plain
// index-equality prefix, so without a payment filter every row read is a
// row returned, and every walk reads newest-first: the unfiltered walk
// orders on the startDate column, constant per tournament (reschedule syncs
// excepted, transiently) and so effectively on _creationTime; the filtered
// walks pin every column before the appended _creationTime and so order on
// it directly (the awaitingReview column is set only on the review queue,
// so a status prefix never regroups — a filtered confirmed list is not
// regrouped by participation status).
// No maximumRowsRead on the plain walks: a cap would buy no headroom — it
// would just equal numItems and trip on every full page (rowsRead reaches
// the cap on the same doc that fills the page), flagging a healthy page as
// SplitRequired/SplitRecommended and making usePaginatedQuery split and
// re-issue it instead of settling.
// The payment filter is the one post-index narrowing, and so the one walk
// that reads rows it does not return. paymentStatus has no index: one per
// walk above would double the roster's indexes, and an index range could
// not take the chip's OR of statuses under one cursor anyway. So it is a
// `.filter` over the status walk — run before the page is cut, so a page
// still holds numItems matching rows rather than whatever survived of an
// unfiltered page — and that walk alone carries maximumRowsRead
// (PAYMENT_FILTER_ROWS_PER_PAGE): a page that reads that many rows is cut
// short as SplitRequired, usePaginatedQuery splits it and pages on from its
// continueCursor, and a rare status on a large history costs a bounded read
// set per page (and per page subscription) instead of a scan to the first
// numItems matches or to the end of the history.
export async function paginateRegistrationHistory(
  ctx: QueryCtx,
  tournamentId: Id<"tournaments">,
  filter: RegistrationFilter | undefined,
  paginationOpts: PaginationOptions,
  payment?: ReadonlyArray<PaymentOrderStatus>,
  automaticWaitlist = false,
) {
  const walk =
    automaticWaitlist && filter === "waitlisted"
      ? ctx.db
          .query("tournamentRegistrations")
          .withIndex("by_tournamentId_and_waitlistTicket", (q) =>
            q.eq("tournamentId", tournamentId).gt("waitlistTicket", 0),
          )
          .order("asc")
      : registrationHistoryWalk(ctx, tournamentId, filter);
  if (payment === undefined || payment.length === 0) {
    return await walk.paginate(paginationOpts);
  }
  return await walk
    // Bounded by maximumRowsRead below, and one page may combine statuses
    // that no single index range covers.
    // eslint-disable-next-line @convex-dev/no-filter-in-query
    .filter((q) =>
      q.or(...payment.map((status) => q.eq(q.field("paymentStatus"), status))),
    )
    // Spread, not rebuilt: the client's native fields (endCursor on a split
    // half, id) ride through untouched.
    .paginate({
      ...paginationOpts,
      maximumRowsRead: PAYMENT_FILTER_ROWS_PER_PAGE,
    });
}

// Rows a payment-filtered history page may read before it is cut short
// (paginate's maximumRowsRead; see paginateRegistrationHistory): ten full
// pages' worth, so a page settles whenever at least one row in ten carries
// the status, and a rarer one is paged through in windows of this many
// rows. Well clear of the page size, which is the one value a cap must not
// be: at numItems it would trip on the very row that fills the page.
export const PAYMENT_FILTER_ROWS_PER_PAGE = 10 * ORGANIZER_LIST_PAGE_SIZE;

function registrationHistoryWalk(
  ctx: QueryCtx,
  tournamentId: Id<"tournaments">,
  filter: RegistrationFilter | undefined,
): RegistrationWalk {
  if (filter === undefined) {
    return ctx.db
      .query("tournamentRegistrations")
      .withIndex("by_tournamentId_and_tournamentStartDate", (q) =>
        q.eq("tournamentId", tournamentId),
      )
      .order("desc");
  }
  if (filter === "awaiting_check_in") {
    return ctx.db
      .query("tournamentRegistrations")
      .withIndex(
        "by_tournamentId_and_participationStatus_and_attendance_kind",
        (q) =>
          q
            .eq("tournamentId", tournamentId)
            .eq("participationStatus", "active")
            .eq("attendance.kind", undefined),
      )
      .order("desc");
  }
  if (isParticipationFilter(filter)) {
    return ctx.db
      .query("tournamentRegistrations")
      .withIndex(
        "by_tournamentId_and_entryStatus_and_participationStatus",
        (q) => participationFilterRange(q, tournamentId, filter),
      )
      .order("desc");
  }
  return ctx.db
    .query("tournamentRegistrations")
    .withIndex("by_tournamentId_and_entryStatus_and_awaitingReview", (q) =>
      registrationFilterRange(q, tournamentId, filter),
    )
    .order("desc");
}

type RegistrationWalk = OrderedQuery<DataModel["tournamentRegistrations"]>;
type PaymentOrderStatus = Doc<"paymentOrders">["status"];

// The pending-review count is a badge, not a ledger: past this many it reads
// "99+", so the count reads at most one row beyond it. Pending rows are not
// bounded by capacity (approval takes the seat), so an unbounded count could
// otherwise grow with a busy event's application churn.
export const PENDING_REVIEW_COUNT_CAP = 99;

// How many applications await the organizer's decision — the review queue
// (CONTEXT.md "Review Queue"), the same rows the Registrations tab's
// "Pending review" filter lists. Entry decisions exist only while
// the event is upcoming (registrationApproveEffect and its siblings all
// return null elsewhere), so outside that lifecycle the count is zero
// whatever the rows say: a tournament that starts with undecided
// applications still lists them under the filter, but the badge never
// advertises work the organizer cannot act on. `capped` means at least
// cap + 1 rows exist and the caller should show the cap with an overflow
// mark rather than an exact number.
export async function pendingReviewCount(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
): Promise<{ count: number; capped: boolean }> {
  if (!admissionOpen(tournament)) {
    return { count: 0, capped: false };
  }
  const rows = await ctx.db
    .query("tournamentRegistrations")
    .withIndex("by_tournamentId_and_entryStatus_and_awaitingReview", (q) =>
      registrationFilterRange(q, tournament._id, "awaiting_review"),
    )
    .take(PENDING_REVIEW_COUNT_CAP + 1);
  const capped = rows.length > PENDING_REVIEW_COUNT_CAP;
  return {
    count: capped ? PENDING_REVIEW_COUNT_CAP : rows.length,
    capped,
  };
}

export function registrationSearchTag(search: string) {
  return search
    .trim()
    .match(/^#\s*([a-z0-9]{8})$/i)?.[1]
    .toLowerCase();
}

// Name search across the full registration history. The search index
// prefix-matches the last term, which suits name-as-you-type, and results
// are relevance-ordered and bounded to one page — the caller never has to
// page older records in to find a player. Rows without a denormalized
// playerName (legacy data) are absent from the index and cannot match. The
// optional filters narrow the search to the same rows they narrow
// paginateRegistrationHistory to, so a filter and a search box compose —
// and every one of them is a filter field of the index, never a `.filter`
// after it: a search reads at most 1024 ranked rows out of the index, and a
// post-filter would see only those, reporting a matching player ranked past
// them as absent. The index takes one equality per field, so the payment
// chip's OR of statuses is one search per status, merged by rank below.
export async function searchRegistrationHistory(
  ctx: QueryCtx,
  tournamentId: Id<"tournaments">,
  search: string,
  filter: RegistrationFilter | undefined,
  payment?: ReadonlyArray<PaymentOrderStatus>,
) {
  // The roster's short registration tag also distinguishes duplicate names.
  // Only confirmed seats have tags. This walk is bounded by event capacity.
  const tag = registrationSearchTag(search);
  if (tag) {
    const field = await participantRegistrations(ctx, tournamentId);
    return field
      .filter(
        (row) =>
          row._id.slice(0, 8).toLowerCase() === tag &&
          (!filter ||
            filter === "confirmed" ||
            filter === row.participationStatus ||
            (filter === "awaiting_check_in" &&
              row.participationStatus === "active" &&
              !row.attendance)) &&
          (!payment?.length ||
            (row.paymentStatus && payment.includes(row.paymentStatus))),
      )
      .slice(0, ORGANIZER_LIST_PAGE_SIZE);
  }
  const matches = (paymentStatus: PaymentOrderStatus | undefined) =>
    ctx.db
      .query("tournamentRegistrations")
      .withSearchIndex("search_organizerLabel", (q) => {
        const scoped = q
          .search("organizerLabel", search)
          .eq("tournamentId", tournamentId);
        const byPayment =
          paymentStatus === undefined
            ? scoped
            : scoped.eq("paymentStatus", paymentStatus);
        if (filter === undefined) {
          return byPayment;
        }
        if (filter === "awaiting_check_in") {
          return byPayment
            .eq("entryStatus", "confirmed")
            .eq("participationStatus", "active")
            .eq("attendance.kind", undefined);
        }
        if (isParticipationFilter(filter)) {
          return byPayment
            .eq("entryStatus", "confirmed")
            .eq("participationStatus", filter);
        }
        return filter === "awaiting_review"
          ? byPayment.eq("entryStatus", "pending").eq("awaitingReview", true)
          : byPayment.eq("entryStatus", filter);
      })
      .take(ORGANIZER_LIST_PAGE_SIZE);
  if (payment === undefined || payment.length === 0) {
    return await matches(undefined);
  }
  return interleaveByRank(
    await Promise.all(payment.map((status) => matches(status))),
    ORGANIZER_LIST_PAGE_SIZE,
  );
}

// One page of best matches out of several relevance-ordered lists (one per
// payment status): round-robin by rank, so a status with a full page of
// matches cannot push another status's only match off the page, and each
// status's rows keep their own relevance order. The lists are disjoint — a
// row carries one payment status — so nothing repeats.
function interleaveByRank<T>(
  lists: ReadonlyArray<ReadonlyArray<T>>,
  limit: number,
): Array<T> {
  const merged: Array<T> = [];
  const deepest = Math.max(0, ...lists.map((list) => list.length));
  for (let rank = 0; rank < deepest && merged.length < limit; rank += 1) {
    for (const list of lists) {
      const row = list[rank];
      if (row !== undefined && merged.length < limit) {
        merged.push(row);
      }
    }
  }
  return merged;
}

// Structural over tournaments and conventions — both carry the same
// capacity/counter pair (see the conventions table comment in schema.ts).
export function hasCapacityAvailable(event: {
  confirmedRegistrationCount: number;
  playerCapacity: number;
}) {
  return event.confirmedRegistrationCount < event.playerCapacity;
}

type AdmissionEvent = {
  lifecycle: Doc<"tournaments">["lifecycle"] | Doc<"conventions">["lifecycle"];
  registration?: Doc<"tournaments">["registration"];
  registrationClosesAt?: number;
  suspended?: true;
};

// Whether anyone can still be given a seat: staff can add and approve players,
// and an entry already awaiting payment can be paid for. Players entering by
// themselves need registrationOpen. Structural over tournaments and
// conventions, whose live run is their "registration" lifecycle.
export function admissionOpen(event: AdmissionEvent) {
  return (
    (event.lifecycle === "upcoming" || event.lifecycle === "registration") &&
    !event.suspended
  );
}

// Whether players can enter by themselves. An organizer can close a tournament
// while it is still upcoming (CONTEXT.md "Registration"). A convention has no
// such choice.
export function registrationOpen(event: AdmissionEvent) {
  return (
    admissionOpen(event) &&
    (event.lifecycle === "registration" || event.registration === "open")
  );
}

export function closingPassed({
  registrationClosesAt: closesAt,
}: Pick<AdmissionEvent, "registrationClosesAt">) {
  return closesAt !== undefined && closesAt <= Date.now();
}

// registrationOpen for mutations that let a player in. The job that closes
// registration can run late, and nobody enters by themselves after the time
// players were shown. Queries read the stored state alone.
export function takingEntries(event: AdmissionEvent) {
  return registrationOpen(event) && !closingPassed(event);
}

export function requireCapacityAvailable(tournament: Doc<"tournaments">) {
  if (!hasCapacityAvailable(tournament)) {
    throw userError("Tournament is at capacity");
  }
}

// Structural like hasCapacityAvailable above: tournaments and conventions
// keep the same clamped seat counter, so one writer adjusts both.
export async function adjustConfirmedRegistrationCount(
  ctx: MutationCtx,
  event: Doc<"tournaments"> | Doc<"conventions">,
  delta: number,
  now = Date.now(),
) {
  if (delta === 0) {
    return;
  }
  const confirmedRegistrationCount = Math.max(
    0,
    event.confirmedRegistrationCount + delta,
  );
  const patch = { confirmedRegistrationCount, updatedAt: now };
  const tournamentId = ctx.db.normalizeId("tournaments", event._id);
  if (tournamentId) {
    await ctx.db.patch("tournaments", tournamentId, patch);
  } else {
    await ctx.db.patch("conventions", event._id as Id<"conventions">, patch);
  }
  if ("onDemand" in event)
    await (delta > 0 ? requestOnDemandStart : requestOnDemandClose)(ctx, {
      ...event,
      confirmedRegistrationCount,
    });
}
