import type { TournamentAccess } from "./tournaments";
import { csvPlayerName } from "./publicResults";
import type { RegistrationAnswers } from "../registrationValues";
import { fileAnswers, requireIntake } from "./registrationFields";
import { recordFact, renewCaptureEligibility } from "./outbox";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { AuditActorRole } from "./auditLog";
import {
  auditPlayerRef,
  auditPlayerRefForStamp,
  auditPlayerRefForUser,
  logAuditEvent,
} from "./auditLog";
import {
  closeOpenOrdersForRegistration,
  settleOrdersOnEntryExit,
} from "../payments/refunds";
import {
  participantBadgeCompsChildEvent,
  resolveChildEventAdmission,
} from "./conventions";
import { UserError, userError } from "./errors";
import {
  currentOffer,
  offerPayment,
  nextWaiting,
  queueBusy,
  requestPromotion,
  requireRevision,
  takeTicket,
} from "./waitlist";
import { acceptPersonal, requirePersonal } from "./personalInvitations";
import { inviteCodeGrantsAccess } from "./invites";
import {
  concedeUnfinishedMatchOnDrop,
  unfinishedMatchForDrop,
} from "./matchResults";
import {
  claimGuestEntryInTournament,
  createGuestParticipant,
  ensureParticipantForUser,
  guestHoldsLiveEntryInTournament,
  guestEntryInTournament,
  guestParticipantForEmail,
  isGuestParticipant,
  participantForUser,
  refreshAccountNames,
  requireParticipant,
} from "./participants";
import { currentMatchForPlayer } from "./playerView";
import { setRegistrationState } from "./participation";
import {
  ensurePostApprovalOrder,
  isPaidEvent,
  openOrderForRegistration,
  refundableOrdersOnExit,
  restorablePaidOrder,
} from "./payments";
import {
  type RegistrationNameStamp,
  cancelledFiling,
  participantRegistrations,
  adjustConfirmedRegistrationCount,
  registrationApproveEffect,
  holdsPaymentOffer,
  registrationCancelEffect,
  registrationDropEffect,
  organizerDropToken,
  registrationHasUsableName,
  registrationNameEffect,
  registrationOrganizerLabel,
  registrationReinstateEffect,
  registrationRejectEffect,
  registrationForParticipant,
  registrationForUser,
  registrationNameStamp,
  registrationWaitlistEffect,
  hasCapacityAvailable,
  requireCapacityAvailable,
  restampRegistrationRow,
  admissionOpen,
  requireNoDraft,
  rosterLifecycle,
} from "./registrations";
import { tiebreakRandom } from "./random";
import {
  claimEmail,
  ensureCurrentUser,
  userByTokenIdentifier,
  usersHoldingEmail,
} from "./users";
import { currentUserOrNull } from "./access";
import { requireTournament } from "./tournaments";
import { draftReturnRefusal } from "./draft";
import { normalizeEmail, presentText } from "../validators";

// The roster workflow module: the named verbs that change who is in the
// event. Entry Status and Participation Status are independent (see
// CONTEXT.md), so the verbs come in two groups — the admission verbs
// (cancelEntry/restoreEntry plus the organizer review verbs approveEntry,
// rejectEntry, and waitlistEntry) move the entry state and the seat counter
// with it, while dropPlayer/reinstatePlayer move a confirmed player's
// competitive state. Together they give every supported entry state its
// write side: confirmed and cancelled flow through register/cancel/restore,
// and the review states route through the organizer verbs (approve confirms
// pending/waitlisted/rejected rows, reject declines applications or removes
// and bars players, waitlist holds a pending application). Pending rows are
// filed by registerEntry when the tournament requires registration approval;
// every transition out of every state lives here and is spec-covered. The
// second way into a confirmed seat is the organizer's own enrollment —
// enrollPlayerByEmail and addGuest, which seat a player without the player
// registering (CONTEXT.md "Enrollment") — with continueAsGuest naming an
// enrolled entry that still awaits player details. Disqualification lives
// in model/adjudication.ts alongside its match consequence.
//
// Each verb owns its eligibility per actor, the registration write (through
// setRegistrationState, which keeps the standings copy in step — see
// model/participation.ts), the audit event, and — for a drop — the
// Concession, in one enforced order. Endpoints stay thin adapters: they
// resolve auth, rate limits, and endpoint-specific error messages, then pass
// the actor. The organizer roster actions route here on the same effect
// projections (registrationDropEffect, registrationReinstateEffect, and the
// review-action counterparts in model/registrations.ts) the client renders
// its buttons from, so what an action offers and what its verb does can
// never diverge.

export type RosterTransitionArgs = {
  filingVersion?: number;
  answers?: RegistrationAnswers;
  tournament: Doc<"tournaments">;
  registration: Doc<"tournamentRegistrations">;
  actor: Doc<"users">;
  actorRole: AuditActorRole;
};

// Load payment history for the selected entry only. Even an empty list
// is explicit so a roster token alone cannot authorize cancellation.
export async function organizerCancellationReview(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
  registration: Doc<"tournamentRegistrations">,
) {
  if (
    registrationDropEffect(rosterLifecycle(tournament), registration) !==
    "cancel"
  )
    return null;
  const orders = await refundableOrdersOnExit(ctx, registration, "organizer");
  const dropToken = await organizerDropToken(
    tournament,
    registration,
    undefined,
    orders.map((order) => order._id),
  );
  return dropToken ? { dropToken, refundCount: orders.length } : null;
}

// The roster and the unnamed-entry shortcut both require a fresh review.
// A no-show has its own reviewed adjudication and already recorded result.
export async function dropReviewedRegistration(
  ctx: MutationCtx,
  args: RosterTransitionArgs & {
    actorRole: "organizer";
    expectedDropToken: string;
  },
) {
  const { tournament, registration } = args;
  if (
    tournament.lifecycle !== "registration" &&
    tournament.lifecycle !== "in_progress"
  ) {
    throw userError("Tournament is no longer accepting roster changes");
  }
  const effect = registrationDropEffect(
    rosterLifecycle(tournament),
    registration,
  );
  if (!effect) {
    throw userError("Registration cannot be dropped in its current state");
  }
  const concession =
    effect === "drop"
      ? await unfinishedMatchForDrop(ctx, tournament, registration)
      : null;
  const token =
    effect === "cancel"
      ? (await organizerCancellationReview(ctx, tournament, registration))
          ?.dropToken
      : await organizerDropToken(
          tournament,
          registration,
          concession?.match._id,
        );
  if (args.expectedDropToken !== token) {
    throw userError(
      "The entry or pairing changed. Review the player before dropping.",
    );
  }
  if (effect === "cancel") {
    await cancelEntry(ctx, args);
  } else {
    await applyDrop(ctx, args, concession);
  }
}

// A player's exit from active play (see CONTEXT.md "Drop"): the seat is
// kept, the record freezes and keeps feeding former opponents' tiebreakers,
// and the player's own unfinished match in the open round is conceded. Who
// may drop differs by actor: a player drops themself only while active,
// while an organizer can also drop an eliminated player to record that they
// left — the elimination stamp survives (setRegistrationState keeps it, see
// its contract in model/participation.ts), so a later reinstate returns them
// to eliminated, never to active play.
export async function dropPlayer(
  ctx: MutationCtx,
  args: RosterTransitionArgs &
    (
      | { actorRole: "player"; expectedDropToken: string }
      | { actorRole: "organizer" }
    ),
) {
  const { tournament, registration, actorRole } = args;
  if (rosterLifecycle(tournament) !== "in_progress") {
    throw userError("Tournament is not in progress");
  }
  if (actorRole === "player") {
    if (
      registration.entryStatus !== "confirmed" ||
      registration.participationStatus !== "active"
    ) {
      throw userError("Active registration not found");
    }
    const review = await currentMatchForPlayer(ctx, tournament, registration);
    if (review.dropToken !== args.expectedDropToken) {
      throw userError(
        "Your event changed. Review your current status before dropping.",
      );
    }
  } else if (
    registrationDropEffect(rosterLifecycle(tournament), registration) !== "drop"
  ) {
    throw userError("Registration cannot be dropped in its current state");
  }
  const concession = await unfinishedMatchForDrop(
    ctx,
    tournament,
    registration,
  );
  await applyDrop(ctx, args, concession);
}

async function applyDrop(
  ctx: MutationCtx,
  { tournament, registration, actor, actorRole }: RosterTransitionArgs,
  concession: Awaited<ReturnType<typeof unfinishedMatchForDrop>>,
) {
  await setRegistrationState(ctx, registration._id, {
    entryStatus: "confirmed",
    participationStatus: "dropped",
    updatedAt: Date.now(),
  });
  // The drop's audit event lands before the Concession applies its own, so
  // the log reads causally: player_dropped, then the match_conceded it
  // caused.
  await logAuditEvent(ctx, {
    tournamentId: tournament._id,
    actor,
    actorRole,
    event: {
      type: "player_dropped",
      voidedAttendance: registration.attendance?.kind,
      player: auditPlayerRef(registration),
    },
  });
  // A drop during the player's own unfinished match concedes it (see
  // CONTEXT.md "Concession"), recorded with the drop's actor.
  if (concession) {
    await concedeUnfinishedMatchOnDrop(ctx, {
      concession,
      registration,
      actor,
      actorRole,
    });
  }
}

// The way back from a drop. Reinstating undoes only the drop: a player who
// was already eliminated when they were dropped returns to eliminated, never
// to active play mid-bracket. Before play there is no bracket — a rewind
// back to registration deletes every round and clears the eliminations it
// preserved — so the restoration is always to active.
export async function reinstatePlayer(
  ctx: MutationCtx,
  { tournament, registration, actor, actorRole }: RosterTransitionArgs,
) {
  if (
    registrationReinstateEffect(rosterLifecycle(tournament), registration) !==
    "reinstate"
  ) {
    throw userError("Registration cannot be reinstated in its current state");
  }
  const now = Date.now();
  const eliminatedByRoundId =
    tournament.lifecycle === "in_progress"
      ? registration.eliminatedByRoundId
      : undefined;
  if (eliminatedByRoundId === undefined) {
    const refusal = await draftReturnRefusal(ctx, tournament, registration._id);
    if (refusal) throw userError(refusal);
  }
  await setRegistrationState(
    ctx,
    registration._id,
    eliminatedByRoundId !== undefined
      ? {
          entryStatus: "confirmed",
          participationStatus: "eliminated",
          eliminatedByRoundId,
          tournamentStartDate: tournament.startDate,
          updatedAt: now,
        }
      : {
          entryStatus: "confirmed",
          participationStatus: "active",
          tournamentStartDate: tournament.startDate,
          updatedAt: now,
        },
  );
  if (!eliminatedByRoundId) await renewCaptureEligibility(ctx, registration);
  await logAuditEvent(ctx, {
    tournamentId: tournament._id,
    actor,
    actorRole,
    event: {
      type: "player_reinstated",
      player: auditPlayerRef(registration),
    },
  });
}

// Cancels an entry before play. For a confirmed seat the entry is cancelled
// and the seat count drops, and — because a cancelled row is the standing
// invitation back into a private event (see registerSelf) — the player can
// later re-register into it; dropped rows are accepted too, since a drop
// preserved by a round-one rewind still holds the player's seat. A pending
// or waitlisted application withdraws the same way but never held a seat, so
// the counter stays put. The rule is the same for both actors (the organizer
// roster's drop button simply never routes non-confirmed rows here — its
// review actions decline them instead).
export async function cancelEntry(
  ctx: MutationCtx,
  { tournament, registration, actor, actorRole }: RosterTransitionArgs,
) {
  if (tournament.draftStarted) {
    throw userError(
      registration.entryStatus === "confirmed"
        ? "The draft has started. Drop from the event instead."
        : "The draft has started, so registration is closed.",
    );
  }
  if (tournament.lifecycle !== "registration") {
    throw userError("Tournament is not open for registration");
  }
  const cancelEffect = registrationCancelEffect(
    rosterLifecycle(tournament),
    registration,
  );
  if (cancelEffect === null) {
    throw userError("Active registration not found");
  }
  const now = Date.now();
  await setRegistrationState(ctx, registration._id, {
    entryStatus: "cancelled",
    cancellationFact: actorRole === "organizer" ? "removed" : "withdrawn",
    updatedAt: now,
  });
  await dropOrganizerNameFromAccountEntry(ctx, registration, now);
  if (cancelEffect === "release") {
    await adjustConfirmedRegistrationCount(ctx, tournament, -1, now);
    await requestPromotion(ctx, tournament);
  }
  await logAuditEvent(ctx, {
    tournamentId: tournament._id,
    actor,
    actorRole,
    event: {
      type: "registration_cancelled",
      voidedAttendance: registration.attendance?.kind,
      player: auditPlayerRef(registration),
    },
  });
  // Money follows the entry out: open orders close, and a paid one refunds
  // by whose decision this was (payments/refunds.ts).
  await settleOrdersOnEntryExit(ctx, {
    owner: { kind: "tournament", event: tournament },
    registration,
    actor,
    actorRole,
  });
}

// An organizer's name for an entry ("Continue as guest", organizerNamed)
// labels a Guest's entry for one event, and the Claim keeps it on the live
// entry it hands to an account (CONTEXT.md "Claim"). It ends with the
// entry: organizers name guests, not account holders, so once an account
// holder's entry is cancelled or rejected (cancelEntry, rejectEntry) or
// re-entered by the player (registerEntry, the checkout) the label is
// dropped and the account's own name takes over, which the sign-in
// re-stamp then keeps current. A Guest's cancelled entry keeps its name: it
// has no other, and the organizer who reinstates it should not have to
// name it again.
async function dropOrganizerNameFromAccountEntry(
  ctx: MutationCtx,
  registration: Doc<"tournamentRegistrations">,
  now: number,
): Promise<void> {
  if (!registration.organizerNamed) {
    return;
  }
  const participant = await ctx.db.get(
    "participants",
    registration.participantId,
  );
  const user =
    participant?.userId === undefined
      ? null
      : await ctx.db.get("users", participant.userId);
  if (!user) {
    return;
  }
  await restampRegistrationRow(
    ctx,
    registration,
    registrationNameStamp(user),
    now,
    { organizerNamed: undefined },
  );
}

// Whether re-admitting an entry skips the entry-fee order: an organizer
// enrolled it (the exemption persists on the row through Claims), or its
// holder is a guest with no account to pay from.
async function entrySettlesFeeOutsideApp(
  ctx: MutationCtx,
  registration: Doc<"tournamentRegistrations">,
): Promise<boolean> {
  return (
    registration.entryFeeExempt === true ||
    (await isGuestParticipant(ctx, registration.participantId))
  );
}

// Restores a cancelled entry to a confirmed, active seat. Capacity applies:
// the cancellation released the seat, so retaking it competes with every
// registration since. On a paid event a seat moves only with its money: an
// entry whose payment left (or is leaving) with the cancellation re-enters
// "pending" alongside a payable order — approveEntry's payment arm — and
// the Checkout webhook seats it when the new payment lands. Only an entry
// whose order is still paid and unrefunded (a cancel past the refund
// window) reseats directly.
export async function restoreEntry(
  ctx: MutationCtx,
  {
    tournament,
    registration,
    actor,
    actorRole,
    answers,
    filingVersion,
  }: RosterTransitionArgs,
) {
  if (
    registrationReinstateEffect(rosterLifecycle(tournament), registration) !==
    "restore"
  ) {
    throw userError("Registration cannot be reinstated in its current state");
  }
  requireCapacityAvailable(tournament);
  if (
    tournament.registrationFields &&
    filingVersion !== (registration.factVersion ?? 0)
  )
    throw userError("Entry changed. Review the cancellation before restoring.");
  await fileAnswers(ctx, tournament, registration._id, "staff", answers);
  const now = Date.now();
  registration = await refreshAccountNames(ctx, registration, now);
  if (await queueBusy(ctx, tournament))
    throw userError("Wait for automatic promotion before restoring an entry.");
  const paidOrder = isPaidEvent(tournament)
    ? await restorablePaidOrder(ctx, registration._id)
    : null;
  // A pass that comps this event reseats the entry free (ADR 0004), audited
  // as a comped entry; an entry whose own paid order still stands is a paid
  // reseat, not a comp.
  const compedByBadge =
    isPaidEvent(tournament) &&
    !paidOrder &&
    (await participantBadgeCompsChildEvent(
      ctx,
      tournament,
      registration.participantId,
    ));
  // An enrolled entry (entryFeeExempt) reseats through the free arm like a
  // comped one: the organizer who enrolled it settles any fee outside the
  // app, and that holds after the Claim hands the entry to an account. A
  // guest has no account to pay from (createEntryOrder refuses one), so any
  // guest's entry — a test player's included — takes the free arm too.
  const payable =
    isPaidEvent(tournament) &&
    !paidOrder &&
    !compedByBadge &&
    !(await entrySettlesFeeOutsideApp(ctx, registration));
  if (payable) {
    await setRegistrationState(ctx, registration._id, {
      entryStatus: "pending",
      awaitingReview: false,
      updatedAt: now,
    });
    const order = await ensurePostApprovalOrder(ctx, {
      tournament,
      registration,
    });
    await logAuditEvent(ctx, {
      tournamentId: tournament._id,
      actor,
      actorRole,
      event: {
        type: "player_reinstated",
        player: auditPlayerRef(registration),
      },
    });
    await logAuditEvent(ctx, {
      tournamentId: tournament._id,
      actor,
      actorRole,
      event: {
        type: "payment_requested",
        player: auditPlayerRef(registration),
        totalCents: order.amountBreakdown.totalCents,
      },
    });
    return;
  }
  await setRegistrationState(ctx, registration._id, {
    entryStatus: "confirmed",
    participationStatus: "active",
    seatOrderId: paidOrder?._id,
    tournamentStartDate: tournament.startDate,
    updatedAt: now,
  });
  await adjustConfirmedRegistrationCount(ctx, tournament, 1, now);
  await logAuditEvent(ctx, {
    tournamentId: tournament._id,
    actor,
    actorRole,
    event: {
      type: "player_reinstated",
      player: auditPlayerRef(registration),
      compedByBadge: compedByBadge || undefined,
    },
  });
}

// The organizer admits an entry: a pending application is confirmed, a
// waitlisted one is promoted, a rejected one has its rejection reversed —
// the sanctioned way back registerSelf's guard defers to. The approval takes
// a seat, so capacity applies exactly as it does to registerSelf and
// restoreEntry.
export async function approveEntry(
  ctx: MutationCtx,
  {
    tournament,
    registration,
    actor,
    actorRole,
    answers,
    filingVersion,
  }: RosterTransitionArgs,
) {
  if (actorRole !== "organizer") {
    throw new Error("Only an organizer can approve a registration");
  }
  const approveEffect = registrationApproveEffect(
    rosterLifecycle(tournament),
    registration,
  );
  if (approveEffect === null) {
    throw userError("Registration cannot be approved in its current state");
  }
  if (
    tournament.automaticWaitlist &&
    (registration.entryStatus === "waitlisted" ||
      (!holdsPaymentOffer(registration) && (await queueBusy(ctx, tournament))))
  )
    throw userError(
      "Automatic waitlist priority applies. Use the waitlist for reviewed applications.",
    );
  requireCapacityAvailable(tournament);
  if (approveEffect === "rejected") {
    // A pending approval never sends an intake object. Reversing rejection
    // must be deliberate even when both fields can be left blank.
    if (
      tournament.registrationFields &&
      (answers === undefined ||
        filingVersion !== (registration.factVersion ?? 0))
    )
      throw userError("Entry changed. Review the rejection before approving.");
    await fileAnswers(ctx, tournament, registration._id, "staff", answers);
  } else {
    if (answers || filingVersion !== undefined)
      throw userError("Entry changed. Review the current application.");
    requireIntake(tournament, registration);
  }
  const now = Date.now();
  if (approveEffect === "rejected")
    registration = await refreshAccountNames(ctx, registration, now);
  // On a paid event, approval requests payment instead of seating: the entry
  // (re)enters "pending" — no seat, no participation status — alongside a
  // payable order, and the Checkout webhook confirms the seat when the
  // payment lands (payments/webhooks.ts). Capacity was only a courtesy check
  // here; it is re-checked when the payment arrives. A participant whose
  // convention pass comps this event (ADR 0004) skips payment and seats
  // through the free arm below, audited as a comped entry.
  const compedByBadge =
    isPaidEvent(tournament) &&
    (await participantBadgeCompsChildEvent(
      ctx,
      tournament,
      registration.participantId,
    ));
  // An enrolled entry, or any guest's, seats through the free arm like a
  // comped one — the fee, if any, is the organizer's to settle at the door
  // (entrySettlesFeeOutsideApp).
  const payable =
    isPaidEvent(tournament) &&
    !compedByBadge &&
    !(await entrySettlesFeeOutsideApp(ctx, registration));
  // An approved entry can still be pending payment. Retrying that
  // decision cannot create another approval or duplicate an open order.
  const awaitingPayment =
    registration.entryStatus === "pending" && !registration.awaitingReview;
  if (awaitingPayment) {
    const order = await openOrderForRegistration(ctx, registration._id);
    if (tournament.automaticWaitlist && !currentOffer(tournament, order, now))
      throw userError("This payment offer expired.");
    if (payable && order) return;
  }
  if (!awaitingPayment)
    await recordFact(ctx, tournament._id, {
      kind: "approved",
      registrationId: registration._id,
    });
  if (payable) {
    // The decision is made, so the row leaves the review queue even though
    // its entry status stays "pending" for the payment — the same write
    // whether the row was an undecided application or a waitlisted/rejected
    // row re-entering "pending".
    await setRegistrationState(ctx, registration._id, {
      entryStatus: "pending",
      awaitingReview: false,
      updatedAt: now,
    });
    const order = await ensurePostApprovalOrder(ctx, {
      tournament,
      registration,
    });
    await logAuditEvent(ctx, {
      tournamentId: tournament._id,
      actor,
      actorRole,
      event: {
        type: "registration_approved",
        player: auditPlayerRef(registration),
        previousEntryStatus: approveEffect,
      },
    });
    await logAuditEvent(ctx, {
      tournamentId: tournament._id,
      actor,
      actorRole,
      event: {
        type: "payment_requested",
        player: auditPlayerRef(registration),
        totalCents: order.amountBreakdown.totalCents,
      },
    });
    return;
  }
  await setRegistrationState(ctx, registration._id, {
    entryStatus: "confirmed",
    participationStatus: "active",
    tournamentStartDate: tournament.startDate,
    updatedAt: now,
  });
  // A newly comped approval supersedes the pending checkout. Retire its
  // offer in this transaction so the seat and offer never count twice.
  if (awaitingPayment)
    await closeOpenOrdersForRegistration(ctx, registration._id);
  await adjustConfirmedRegistrationCount(ctx, tournament, 1, now);
  await logAuditEvent(ctx, {
    tournamentId: tournament._id,
    actor,
    actorRole,
    event: {
      type: "registration_approved",
      player: auditPlayerRef(registration),
      previousEntryStatus: approveEffect,
      compedByBadge: compedByBadge || undefined,
    },
  });
}

// The organizer rejects an entry: an application is declined, a confirmed
// player is removed (their seat released), or a cancelled row is barred from
// acting as a standing invitation back into the event (see
// registrationRejectEffect for the three arms). Whatever the arm, the row
// lands in "rejected" — which registerSelf refuses to re-enter — so the
// decision holds until approveEntry reverses it.
export async function rejectEntry(
  ctx: MutationCtx,
  { tournament, registration, actor, actorRole }: RosterTransitionArgs,
) {
  if (actorRole !== "organizer") {
    throw new Error("Only an organizer can reject a registration");
  }
  const rejectEffect = registrationRejectEffect(
    rosterLifecycle(tournament),
    registration,
  );
  // The entryStatus clause restates a refusal the effect already makes (a
  // rejected row has no reject arm) so previousEntryStatus carries the
  // narrow type the audit event admits.
  const { entryStatus: previousEntryStatus } = registration;
  if (rejectEffect === null || previousEntryStatus === "rejected") {
    throw userError("Registration cannot be rejected in its current state");
  }
  const now = Date.now();
  await setRegistrationState(ctx, registration._id, {
    entryStatus: "rejected",
    updatedAt: now,
  });
  await dropOrganizerNameFromAccountEntry(ctx, registration, now);
  if (rejectEffect === "remove") {
    await adjustConfirmedRegistrationCount(ctx, tournament, -1, now);
    await requestPromotion(ctx, tournament);
  }
  await logAuditEvent(ctx, {
    tournamentId: tournament._id,
    actor,
    actorRole,
    event: {
      type: "registration_rejected",
      voidedAttendance: registration.attendance?.kind,
      player: auditPlayerRef(registration),
      previousEntryStatus,
    },
  });
  // An organizer decision always makes the player whole: open orders close
  // and a paid one refunds in full, the organizer absorbing the fee
  // (payments/refunds.ts) — and it never flags the player.
  await settleOrdersOnEntryExit(ctx, {
    owner: { kind: "tournament", event: tournament },
    registration,
    actor,
    actorRole,
  });
}

// The organizer holds a pending application on the waitlist instead of
// deciding it. No seat is taken or released; the ways off the waitlist are
// approveEntry, rejectEntry, or the player's own withdrawal through
// cancelEntry.
export async function waitlistEntry(
  ctx: MutationCtx,
  { tournament, registration, actor, actorRole }: RosterTransitionArgs,
) {
  if (actorRole !== "organizer") {
    throw new Error("Only an organizer can waitlist a registration");
  }
  if (
    registrationWaitlistEffect(rosterLifecycle(tournament), registration) !==
    "waitlist"
  ) {
    throw userError("Registration cannot be waitlisted in its current state");
  }
  if (
    tournament.automaticWaitlist &&
    (!registration.awaitingReview || !(await queueBusy(ctx, tournament)))
  )
    throw userError(
      "Only reviewed applications at capacity can join the automatic waitlist.",
    );
  await setRegistrationState(ctx, registration._id, {
    entryStatus: "waitlisted",
    waitlistTicket: tournament.automaticWaitlist
      ? await takeTicket(ctx, tournament)
      : undefined,
    updatedAt: Date.now(),
  });
  await logAuditEvent(ctx, {
    tournamentId: tournament._id,
    actor,
    actorRole,
    event: {
      type: "registration_waitlisted",
      player: auditPlayerRef(registration),
    },
  });
  // A waitlisted entry must not stay payable: an open checkout completing
  // would only bounce off the webhook's seat check and auto-refund with the
  // processing fee eaten. The hold closes the order; a later approval mints
  // a fresh one (ensurePostApprovalOrder).
  await closeOpenOrdersForRegistration(ctx, registration._id);
}

// What finding an existing registration row means for a new registerSelf
// attempt (registerEntry), per entry status: the error that blocks it, or null for
// "cancelled" — the one state whose released seat the re-registration path
// reuses. The review-flow states (pending/waitlisted/rejected) each get
// their own honest message rather than a blanket "Already registered": a
// pending or waitlisted row is a live application a second submission would
// duplicate, and a rejected row records an organizer decision that silently
// re-registering would overturn with one click — the way back from a
// rejection is approveEntry (the organizer reversal above), never this
// verb quietly stamping the entry confirmed.
function existingEntryBlocksRegistration(
  entryStatus: Doc<"tournamentRegistrations">["entryStatus"],
): string | null {
  switch (entryStatus) {
    case "confirmed":
      return "Already registered";
    case "pending":
      return "Your registration is pending review";
    case "waitlisted":
      return "You are on the waitlist for this event";
    case "rejected":
      return "Your registration was declined";
    case "cancelled":
      return null;
    default:
      // A new entry status must decide what registerSelf does with it: the
      // `satisfies never` fails the build until this switch handles it, and
      // this throw catches a rogue runtime value.
      throw new Error(
        `Unhandled registration entry status: ${entryStatus satisfies never}`,
      );
  }
}

// Only for an event the viewer can already open. Use the token's current
// address (including the Claim's missing-flag policy), never a cached email.
// Any account row, even a cancellation, precludes a targeted hand-over.
export async function guestJoinAccess(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
  viewer: Doc<"users"> | null,
): Promise<{ canClaim: boolean; cancelledGuestFiling?: string }> {
  const none = { canClaim: false };
  if (tournament.pendingCleanup) return none;
  const identity = await ctx.auth.getUserIdentity();
  const email = claimEmail(identity);
  if (!identity || !email) return none;
  const match = await guestEntryInTournament(ctx, email, tournament._id);
  if (!match) return none;
  const { registration } = match;
  const cancelled =
    registration.entryStatus === "cancelled" &&
    (isPaidEvent(tournament) || !!tournament.registrationFields);
  if (registration.entryStatus !== "confirmed" && !cancelled) return none;
  const account =
    viewer ?? (await userByTokenIdentifier(ctx, identity.tokenIdentifier));
  if (
    account
      ? await registrationForUser(ctx, tournament._id, account._id)
      : !presentText(identity.name)
  )
    return none;
  // A cancelled Guest can move to the viewer during registration or checkout. A
  // collision in another event may prevent the sign-in Claim indefinitely.
  if (cancelled)
    return {
      canClaim: false,
      cancelledGuestFiling: await cancelledFiling(registration),
    };
  return { canClaim: true };
}

// Compare a submission with the entry the account could actually see.
// Both sign-in and targeted Claim can move a cancelled Guest row within
// this transaction. Its revision was never available to the caller.
export async function admissionContext(
  ctx: MutationCtx,
  tournamentId: Id<"tournaments">,
) {
  const tournament = await requireTournament(ctx, tournamentId);
  // Even with both switches off, a previous personal invitation may
  // have versioned this entry. Ordinary re-entry must honor it too.
  const viewer = await currentUserOrNull(ctx);
  const beforeClaim = viewer
    ? await registrationForUser(ctx, tournamentId, viewer._id)
    : null;
  const user = await ensureCurrentUser(ctx);
  return { tournament, user, beforeClaim };
}

// The entry a player's own admission into an event starts from, shared by
// the self-registration (registerEntry) and the entry checkout
// (payments/checkout.ts beginEntryCheckout): the row the account holds,
// else the one a Guest carrying the account's email holds in the event,
// taken over now (claimGuestEntryInTournament).
//
// A whole-Guest Claim can leave this entry behind because of a collision
// elsewhere or a long history. Both forms mark the confirmed seat on the
// row itself so a separate sign-in winning the race makes no difference.
export async function heldOrClaimedEntry(
  ctx: MutationCtx,
  args: {
    tournament: Doc<"tournaments">;
    user: Doc<"users">;
    now: number;
  },
): Promise<Doc<"tournamentRegistrations"> | null> {
  // Registration and checkout can both return a claimed seat before the
  // normal lifecycle check. Never confirm a seat being removed by cleanup.
  if (args.tournament.pendingCleanup) {
    throw userError("Tournament is not open for registration");
  }
  const tournamentId = args.tournament._id;
  const held = await registrationForUser(ctx, tournamentId, args.user._id);
  if (held !== null) {
    // A cancelled row is the one both callers re-enter, and the one place a
    // Guest under the account's email can hold a live entry beside it: the
    // Claim cannot merge that guest while the account holds a row here
    // (guestHoldsLiveEntryInTournament). Re-entering would seat the same
    // person twice, so the re-entry waits on the organizer, who can cancel
    // either entry.
    if (
      held.entryStatus === "cancelled" &&
      (await guestHoldsLiveEntryInTournament(ctx, {
        email: args.user.email,
        tournamentId,
      }))
    ) {
      throw userError(
        "The organizer has already entered you in this event under your email — ask them to sort out your entry",
      );
    }
    return held;
  }
  return await claimGuestEntryInTournament(ctx, {
    user: args.user,
    tournamentId,
    now: args.now,
  });
}

// Claim can move an unseen cancelled Guest onto the account in this
// transaction. The public preview supplies an opaque comparison for that
// case. A held entry uses its ordinary admission revision.
export async function requireReviewedAdmission(
  tournament: Doc<"tournaments">,
  beforeClaim: Doc<"tournamentRegistrations"> | null,
  existing: Doc<"tournamentRegistrations"> | null,
  expectedRevision?: string,
  expectedCancelledFiling?: string,
) {
  requireRevision(beforeClaim, expectedRevision);
  if (
    tournament.registrationFields &&
    !beforeClaim &&
    (await cancelledFiling(existing)) !== expectedCancelledFiling
  )
    throw userError(
      "Registration changed. Review your current entry and try again.",
    );
}

// Standalone rosters reuse a row after withdrawal, even without a queue.
// Bind each later decision to the admission that was actually reviewed.
function initialAdmissionRevision(
  tournament: Doc<"tournaments">,
  invited = false,
) {
  return tournament.format === "registration only" ||
    tournament.automaticWaitlist ||
    tournament.inviteOnly ||
    invited
    ? crypto.randomUUID()
    : undefined;
}

// A signed-in player's own entry into the event (the registerSelf endpoint):
// a confirmed seat, or — under organizer approval — a pending application
// for the Review Queue. Owns the entry gates (lifecycle, the private-event
// grants, the badge gate, the paid-event checkout redirect, capacity), the
// registration write, the seat counter, and the audit event. Starts from
// the row the player holds or the Claim hands them here (heldOrClaimedEntry):
// a claimed seat is returned as their registration, even on a retry.
export async function registerEntry(
  ctx: MutationCtx,
  {
    tournament,
    user,
    beforeClaim,
    inviteCode,
    personalInvitation,
    expectedRevision,
    expectedCancelledFiling,
    answers,
    claimOnly,
  }: {
    tournament: Doc<"tournaments">;
    user: Doc<"users">;
    beforeClaim: Doc<"tournamentRegistrations"> | null;
    inviteCode?: string;
    personalInvitation?: string;
    expectedRevision?: string;
    expectedCancelledFiling?: string;
    answers?: RegistrationAnswers;
    claimOnly?: boolean;
  },
): Promise<Id<"tournamentRegistrations">> {
  const now = Date.now();
  // Claim relies on the account and its existing seat. A stale invitation
  // cannot authorize or prevent Claim, and Claim never accepts an invitation.
  const invitation =
    !claimOnly && personalInvitation !== undefined
      ? await requirePersonal(ctx, tournament, personalInvitation)
      : undefined;
  const existing = await heldOrClaimedEntry(ctx, {
    tournament,
    user,
    now,
  });
  if (existing?.claimedGuestSeat && existing.entryStatus === "confirmed") {
    return existing._id;
  }
  // A stale Claim button must never file a new entry or revive a cancellation.
  if (claimOnly) throw userError("This seat is no longer available to claim.");
  await requireReviewedAdmission(
    tournament,
    beforeClaim,
    existing,
    expectedRevision,
    expectedCancelledFiling,
  );
  if (
    tournament.inviteOnly &&
    !invitation &&
    (!existing || existing.entryStatus === "cancelled")
  )
    throw userError("Use your personal invitation to register.");
  // New players need a shared code or a verified personal invitation
  // for a private event. A cancelled entry still grants re-entry. The
  // ordinary entry decisions, badge and payment rules apply to all three.
  if (
    !admissionOpen(tournament) ||
    (tournament.visibility === "private" &&
      existing === null &&
      personalInvitation === undefined &&
      !(await inviteCodeGrantsAccess(ctx, tournament, inviteCode)))
  ) {
    throw userError("Tournament is not open for registration");
  }
  // A badge-gated child event admits self-registration only with a
  // confirmed convention badge (model/conventions.ts). Organizer verbs
  // (approve, guest enroll) bypass the gate by never routing here.
  const childAdmission = await resolveChildEventAdmission(
    ctx,
    tournament,
    user._id,
  );
  const currentOrder =
    existing?.entryStatus === "pending" && isPaidEvent(tournament)
      ? await openOrderForRegistration(ctx, existing._id)
      : null;
  if (
    currentOrder &&
    tournament.automaticWaitlist &&
    !currentOffer(tournament, currentOrder, now)
  )
    throw userError("This payment offer expired.");
  // A pass can start comping the event after the entry came to owe payment
  // (ADR 0004): the organizer adds the event to the player's ticket type
  // between an approval, or the player's own unfinished checkout, and the
  // payment. Checkout refuses a comped player, so this is their way in: the
  // entry is seated free, as approval seats a comped applicant, and the
  // order nobody will pay closes.
  if (
    existing?.entryStatus === "pending" &&
    isPaidEvent(tournament) &&
    childAdmission.compedByBadge &&
    currentOrder
  ) {
    requireIntake(tournament, existing);
    return await seatCompedEntryOwingPayment(ctx, {
      tournament,
      user,
      registration: existing,
      now,
    });
  }
  // Without the automatic waitlist, direct paid entry uses the Checkout action
  // (payments/checkout.ts), which files the pending row itself; the seat
  // is only ever taken by the payment webhook. Approval-mode paid events
  // still file their free application here — payment is requested at
  // approval. A player whose convention pass comps this event (ADR 0004)
  // registers free right here: no order is ever created for them, and the
  // audit row records the comp.
  const compedByBadge =
    isPaidEvent(tournament) &&
    !tournament.registrationRequiresApproval &&
    childAdmission.compedByBadge;
  const payable =
    isPaidEvent(tournament) &&
    !tournament.registrationRequiresApproval &&
    !compedByBadge;
  if (payable && !tournament.automaticWaitlist) {
    throw userError(
      "This event charges an entry fee — register through the payment checkout",
    );
  }

  if (existing) {
    const blockedBecause = existingEntryBlocksRegistration(
      existing.entryStatus,
    );
    if (blockedBecause !== null) {
      throw userError(blockedBecause);
    }
  }

  // Approval never disappears at capacity. Only an organizer can place
  // an application on the automatic queue, authorizing later admission.
  if (!tournament.automaticWaitlist) requireCapacityAvailable(tournament);
  const requiresApproval = tournament.registrationRequiresApproval;
  const waiting = !requiresApproval && (await queueBusy(ctx, tournament));
  await acceptPersonal(ctx, invitation, user._id);
  const admission = waiting
    ? {
        entryStatus: "waitlisted" as const,
        waitlistTicket: await takeTicket(ctx, tournament),
      }
    : requiresApproval || payable
      ? { entryStatus: "pending" as const, awaitingReview: requiresApproval }
      : {
          entryStatus: "confirmed" as const,
          participationStatus: "active" as const,
        };
  const nameStamp = registrationNameStamp(user);
  const participant = await ensureParticipantForUser(ctx, user._id);
  const registrationId =
    existing?._id ??
    (await ctx.db.insert("tournamentRegistrations", {
      tournamentId: tournament._id,
      participantId: participant._id,
      tournamentStartDate: tournament.startDate,
      ...admission,
      ...nameStamp,
      awaitingReview: requiresApproval ? true : undefined,
      admissionRevision: initialAdmissionRevision(tournament, !!invitation),
      createdAt: now,
      tiebreakRandom: tiebreakRandom(tournament.seed, String(user.publicCode)),
      updatedAt: now,
    }));
  if (existing) {
    await setRegistrationState(ctx, existing._id, {
      ...admission,
      ...nameStamp,
      ...(invitation && !existing.admissionRevision
        ? { admissionRevision: crypto.randomUUID() }
        : {}),
      // A player's own re-entry is under the event's ordinary terms and
      // under the player's own name: an earlier enrollment's fee exemption
      // does not carry over, and neither does the name an organizer gave
      // the entry (dropOrganizerNameFromAccountEntry) — the account's name
      // is stamped above, and the sign-in re-stamp keeps it current.
      entryFeeExempt: undefined,
      organizerNamed: undefined,
      tournamentStartDate: tournament.startDate,
      updatedAt: now,
    });
  }
  await fileAnswers(ctx, tournament, registrationId, "player", answers);
  if (!existing && (waiting || !payable))
    await recordFact(ctx, tournament._id, {
      kind: waiting ? "waitlisted" : requiresApproval ? "applied" : "confirmed",
      registrationId,
    });
  if (!waiting && payable) {
    await offerPayment(
      ctx,
      tournament,
      (await ctx.db.get("tournamentRegistrations", registrationId))!,
    );
    return registrationId;
  }
  if (!requiresApproval && !waiting) {
    await adjustConfirmedRegistrationCount(ctx, tournament, 1, now);
  }
  // The registrant is the player: labelled from the stamp the row was just
  // written with, without reading the row back.
  const player = auditPlayerRefForUser(registrationId, user);
  await logAuditEvent(ctx, {
    tournamentId: tournament._id,
    actor: user,
    actorRole: "player",
    event: waiting
      ? { type: "registration_waitlisted", player }
      : requiresApproval
        ? { type: "registration_requested", player }
        : {
            type: "player_registered",
            player,
            compedByBadge: compedByBadge || undefined,
          },
  });
  return registrationId;
}

// registerEntry's comp arm for a pending entry with a payable order (see
// there). Capacity is checked as for any seat taken here — the decision the
// Checkout webhook makes when a payment lands (isEntrySeatable), made before
// anything is paid; a payment that still lands on the closed order is a
// late success and refunds (payments/webhooks.ts), never seating the entry
// twice. The audit line is the comped registration's, as on a fresh comped
// entry.
async function seatCompedEntryOwingPayment(
  ctx: MutationCtx,
  {
    tournament,
    user,
    registration,
    now,
  }: {
    tournament: Doc<"tournaments">;
    user: Doc<"users">;
    registration: Doc<"tournamentRegistrations">;
    now: number;
  },
): Promise<Id<"tournamentRegistrations">> {
  requireCapacityAvailable(tournament);
  await setRegistrationState(ctx, registration._id, {
    entryStatus: "confirmed",
    participationStatus: "active",
    ...registrationNameStamp(user),
    tournamentStartDate: tournament.startDate,
    updatedAt: now,
  });
  await closeOpenOrdersForRegistration(ctx, registration._id);
  await adjustConfirmedRegistrationCount(ctx, tournament, 1, now);
  await logAuditEvent(ctx, {
    tournamentId: tournament._id,
    actor: user,
    actorRole: "player",
    event: {
      type: "player_registered",
      player: auditPlayerRefForUser(registration._id, user),
      compedByBadge: true,
    },
  });
  return registration._id;
}

// Longest organizer-typed player name: the stamp is copied onto every
// standings row, match player, and seat the entry appears in.
export const MAX_ENROLLMENT_NAME_LENGTH = 80;
// The longest address SMTP delivers (RFC 5321's path limit); the enrollment
// email is stored on the guest, indexed as the organizer label, and
// journaled, so it is bounded like a name.
export const MAX_ENROLLMENT_EMAIL_LENGTH = 254;

// The name an organizer types for an entry ("Add guest", "Continue as
// guest"): trimmed, present, and within the stamp's length — it is the
// player-safe stamp every player-facing row will carry.
export function requireEnrollmentName(raw: string): string {
  const displayName = presentText(raw);
  if (displayName === undefined) {
    throw userError("Enter the player's name");
  }
  if (displayName.length > MAX_ENROLLMENT_NAME_LENGTH) {
    throw userError(
      `Player name must be ${MAX_ENROLLMENT_NAME_LENGTH} characters or fewer`,
    );
  }
  return displayName;
}

// What finding an existing row for the enrolled identity means for an
// organizer enrollment, per entry status: the refusal, written for the
// organizer and naming the roster action that admits the player instead, or
// null for "cancelled" — the one state whose released seat is simply
// retaken, exactly as registerEntry re-enters a cancelled row. The review
// states are refused rather than silently confirmed so every review
// decision still goes through its own verb and audit event: approveEntry
// is the one way a pending, waitlisted, or rejected row becomes a seat. The
// refusals never name the player: an email enrollment that collides with a
// row already on the roster says only that, so the enrollment form is not
// a way to learn whose email an entry is.
function existingEntryBlocksEnrollment(
  registration: Doc<"tournamentRegistrations">,
): string | null {
  const { entryStatus } = registration;
  switch (entryStatus) {
    case "confirmed":
      return "This player is already registered";
    case "pending":
      // Pending for review, or pending its payment (schema awaitingReview):
      // approval decides the first; the second seats itself when the
      // checkout completes, and no roster verb hurries it along.
      return registration.awaitingReview
        ? "This player already has a pending registration — approve it from their row instead"
        : "This player is completing a payment for this event — their entry is seated when it goes through";
    case "waitlisted":
      return registration.waitlistTicket
        ? "This player is on the automatic waitlist."
        : "This player is on the waitlist — approve their registration to seat them";
    case "rejected":
      return "This player's registration was declined — approve it from their row to re-admit them";
    case "cancelled":
      return null;
    default:
      throw new Error(
        `Unhandled registration entry status: ${entryStatus satisfies never}`,
      );
  }
}

export class EnrollmentConflict extends UserError {}

// The row an enrollment lands on: the identity's cancelled row in this
// tournament, to be re-entered with its seat retaken, or null for a fresh
// insert. Every other entry status refuses (existingEntryBlocksEnrollment).
async function enrollmentRowFor(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
  participantId: Id<"participants">,
): Promise<Doc<"tournamentRegistrations"> | null> {
  const existing = await registrationForParticipant(
    ctx,
    tournament._id,
    participantId,
  );
  if (existing) {
    if (tournament.lifecycle === "in_progress") {
      // The review queue no longer accepts decisions during play.
      if (existing.participationStatus === "dropped") {
        throw new EnrollmentConflict(
          "This player dropped. Reinstate their registration instead.",
        );
      }
      if (
        existing.entryStatus === "pending" ||
        existing.entryStatus === "waitlisted" ||
        existing.entryStatus === "rejected"
      ) {
        throw new EnrollmentConflict(
          `A ${existing.entryStatus} registration cannot be admitted during play.`,
        );
      }
    }
    const blockedBecause = existingEntryBlocksEnrollment(existing);
    if (blockedBecause !== null) {
      throw new EnrollmentConflict(blockedBecause);
    }
  }
  return existing;
}

// The gates every organizer enrollment keeps (CONTEXT.md "Enrollment"):
// registration must be open, and the seat it takes must exist. Checked
// before any identity is resolved or minted.
async function requireEnrollmentOpen(
  ctx: MutationCtx,
  tournament: Doc<"tournaments">,
) {
  if (tournament.lifecycle !== "registration") {
    throw userError("Tournament is not open for registration");
  }
  requireNoDraft(tournament, "adding a player");
  requireCapacityAvailable(tournament);
  if (tournament.automaticWaitlist && (await nextWaiting(ctx, tournament)))
    throw userError("Players are waiting. Allow the queue to advance first.");
}

// The shared seat-taking tail of both enrollments: the admission write, the
// seat counter, and the audit event. The enrollment is the admission
// decision, so the row is confirmed and active whatever the event's approval
// mode, and the fee exemption rides on the row (schema entryFeeExempt) so a
// later reinstatement or re-approval keeps the enrollment's payment
// treatment whoever then holds the entry. Ordinary re-entry retains an existing
// stamp. Late entry always applies the reviewed name: the account's own when
// there is one, otherwise the name staff typed.
export async function seatEnrolledEntry(
  ctx: MutationCtx,
  args: {
    tournament: Doc<"tournaments">;
    actor: Doc<"users">;
    participant: Doc<"participants">;
    existing: Doc<"tournamentRegistrations"> | null;
    nameStamp: RegistrationNameStamp;
    organizerNamed: true | undefined;
    // Keyed on the identity's stable handle — an account's publicCode, as
    // registerEntry keys it, or the guest's participant id — so the
    // tiebreaker is reproducible across reseeds (model/random.ts).
    tiebreakKey: string;
    answers?: RegistrationAnswers;
    by: "email" | "name";
    late?: {
      reason: string;
      missed: NonNullable<Doc<"tournamentRegistrations">["lateEntry"]>;
    };
  },
): Promise<Id<"tournamentRegistrations">> {
  const { tournament, actor, participant, nameStamp } = args;
  const now = Date.now();
  const existing =
    args.existing && !args.late
      ? await refreshAccountNames(ctx, args.existing, now)
      : args.existing;
  const admission = {
    entryStatus: "confirmed" as const,
    participationStatus: "active" as const,
    entryFeeExempt: true as const,
  };
  let registrationId: Id<"tournamentRegistrations">;
  if (existing) {
    registrationId = existing._id;
    await setRegistrationState(ctx, existing._id, {
      ...admission,
      ...(args.late
        ? { ...nameStamp, organizerNamed: args.organizerNamed }
        : {}),
      tournamentStartDate: tournament.startDate,
      updatedAt: now,
    });
  } else {
    registrationId = await ctx.db.insert("tournamentRegistrations", {
      tournamentId: tournament._id,
      participantId: participant._id,
      tournamentStartDate: tournament.startDate,
      ...admission,
      ...nameStamp,
      organizerNamed: args.organizerNamed,
      admissionRevision: initialAdmissionRevision(tournament),
      createdAt: now,
      tiebreakRandom: tiebreakRandom(tournament.seed, args.tiebreakKey),
      updatedAt: now,
    });
  }
  if (!existing)
    await recordFact(ctx, tournament._id, {
      kind: "confirmed",
      registrationId,
    });
  await fileAnswers(ctx, tournament, registrationId, "staff", args.answers);
  if (args.late) {
    await ctx.db.patch("tournamentRegistrations", registrationId, {
      lateEntry: args.late.missed,
    });
    await recordFact(ctx, tournament._id, {
      kind: "late_entry",
      registrationId,
    });
  }
  await adjustConfirmedRegistrationCount(ctx, tournament, 1, now);
  const player =
    existing && !args.late
      ? auditPlayerRef(existing)
      : auditPlayerRefForStamp(registrationId, nameStamp);
  await logAuditEvent(ctx, {
    tournamentId: tournament._id,
    actor,
    actorRole: "organizer",
    event: args.late
      ? {
          type: "player_admitted_late",
          player,
          by: args.by,
          reason: args.late.reason,
          missed: {
            roundIds: args.late.missed.roundIds,
            gameLossesPerRound: args.late.missed.gameLossesPerRound,
          },
        }
      : { type: "player_enrolled", player, by: args.by },
  });
  return registrationId;
}

// A replay marker, never a source of identity or permission to claim.
export async function enrollmentEmailKey(
  tournamentId: Id<"tournaments">,
  email: string,
) {
  const bytes = new TextEncoder().encode(
    JSON.stringify([tournamentId, normalizeEmail(email)]),
  );
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return btoa(String.fromCharCode(...new Uint8Array(digest)));
}

export async function priorRosterEnrollment(
  ctx: QueryCtx,
  tournamentId: Id<"tournaments">,
  emailKey: string,
) {
  return ctx.db
    .query("rosterEnrollmentEmails")
    .withIndex("by_tournamentId_and_emailKey", (q) =>
      q.eq("tournamentId", tournamentId).eq("emailKey", emailKey),
    )
    .unique();
}

export function requiresEmailReview(tournament: Doc<"tournaments">) {
  return (
    tournament.format === "registration only" || !!tournament.registrationFields
  );
}

// Only cancelled rows can offer this review. Never return the
// contact address or distinguish an account from an email-enrolled guest.
export async function canReenrollByEmail(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
  registration: Doc<"tournamentRegistrations">,
  queueBlocked: boolean,
) {
  if (
    !requiresEmailReview(tournament) ||
    !admissionOpen(tournament) ||
    registration.entryStatus !== "cancelled" ||
    queueBlocked ||
    !hasCapacityAvailable(tournament)
  )
    return false;
  const participant = await ctx.db.get(
    "participants",
    registration.participantId,
  );
  if (!participant?.userId) return !!participant?.contactEmail;
  const account = await ctx.db.get("users", participant.userId);
  return (
    !!account?.email &&
    (await usersHoldingEmail(ctx, account.email)).length === 1
  );
}

// "Enroll player": an organizer seats a player by email alone (CONTEXT.md
// "Enrollment"). The entry is confirmed and takes its seat at once, but it
// has no name yet — it awaits player details (CONTEXT.md "Awaiting Player
// Details") until the player signs in with a usable name or the organizer
// names them (continueAsGuest) — and play cannot start while it has none.
//
// The entry is seated on the Guest keyed by the email — the one already
// carrying it (guestParticipantForEmail), so a regular enrolled across
// several events stays one Participant with one history and one Claim, or
// a new one — whether or not an account holds the email. An account holder
// is deliberately not linked here: linking at enrollment would tell the
// organizer, through the entry's name and avatar, that the address has an
// account, so every email enrollment starts in the same state and the Claim
// links the account the next time its holder uses the app. The one place
// the account is consulted is registration uniqueness: if the account
// already holds a row in this event, that row is what the enrollment acts
// on (re-entering a cancelled one, refusing every other status), exactly as
// the Guest's own row would be — two entries for one person in one event is
// what neither this verb nor the Claim will create. That is also the one
// way enrolling tells the organizer an address has an account: only for an
// entrant already on this roster, whose cancelled row re-enters under its
// name (CONTEXT.md "Awaiting Player Details"). An address two cached
// accounts still share has no certain owner (userByEmail): no account row
// is re-entered, and a live row of either holder refuses the enrollment.
//
// Like the other organizer verbs it bypasses the invite and badge gates by
// never routing through registerEntry; capacity and the registration
// lifecycle still apply.
export async function enrollPlayerByEmail(
  ctx: MutationCtx,
  {
    tournament,
    actor,
    answers,
    email: rawEmail,
    expectedRevision,
  }: {
    tournament: Doc<"tournaments">;
    actor: Doc<"users">;
    answers?: RegistrationAnswers;
    email: string;
    expectedRevision?: string;
  },
): Promise<Id<"tournamentRegistrations">> {
  const email = requireEnrollmentEmail(rawEmail);
  await requireEnrollmentOpen(ctx, tournament);
  const target = await resolveEnrollmentEmail(ctx, tournament, email);
  // An old first-enrollment form must never restore a later withdrawal.
  // The reviewed row must also still belong to this address.
  let emailKey: string | undefined;
  if (requiresEmailReview(tournament)) {
    if (target.existing?.admissionRevision !== expectedRevision)
      throw userError(
        target.existing && expectedRevision === undefined
          ? "This email has a cancelled entry. Open it and choose Re-enroll by email."
          : "The registration changed or this email does not match the reviewed entry. Check the current address or ask the player to register directly.",
      );
    // After Claim the Guest may be gone. An address change must not turn
    // the old form into a fresh enrollment for a different mailbox holder.
    const key = await enrollmentEmailKey(tournament._id, email);
    const prior = await priorRosterEnrollment(ctx, tournament._id, key);
    if (prior && prior.registrationId !== target.existing?._id)
      throw userError(
        "This email was previously used on this roster. Review the existing registration or ask the player to register directly.",
      );
    // A generic form can outlive any number of address changes. Remember
    // every distinct staff-enrolled address, including reviewed re-entries.
    if (!prior) emailKey = key;
  }
  const participant =
    target.participant ??
    (await requireParticipant(
      ctx,
      await createGuestParticipant(ctx, { contactEmail: email }),
    ));
  const registrationId = await seatEnrolledEntry(ctx, {
    tournament,
    actor,
    answers,
    participant,
    existing: target.existing,
    nameStamp: registrationNameStamp({ email }),
    organizerNamed: undefined,
    tiebreakKey: String(participant._id),
    by: "email",
  });
  if (emailKey)
    await ctx.db.insert("rosterEnrollmentEmails", {
      tournamentId: tournament._id,
      registrationId,
      emailKey,
    });
  return registrationId;
}

export function requireEnrollmentEmail(rawEmail: string) {
  const presentEmail = presentText(rawEmail);
  if (presentEmail === undefined) {
    throw userError("Enter the player's email address");
  }
  const email = normalizeEmail(presentEmail);
  if (!email.includes("@") || email.length > MAX_ENROLLMENT_EMAIL_LENGTH) {
    throw userError("Enter a valid email address");
  }
  return email;
}

// Read-only so a late preview can use the same collision checks without
// minting a Guest. Check both identities before reusing a cancelled row.
export async function resolveEnrollmentEmail(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
  email: string,
) {
  const guest = await guestParticipantForEmail(ctx, email);
  const existing = guest
    ? await enrollmentRowFor(ctx, tournament, guest._id)
    : null;
  const holders = await usersHoldingEmail(ctx, email);
  for (const holder of holders) {
    const participant = await participantForUser(ctx, holder._id);
    if (!participant) continue;
    const row = await enrollmentRowFor(ctx, tournament, participant._id);
    // Ambiguous cached addresses cannot safely revive an account seat.
    if (row && holders.length === 1) return { participant, existing: row };
  }
  return { participant: guest, existing };
}

// "Add guest": an organizer seats a player by name alone (CONTEXT.md
// "Enrollment"). A fresh Guest every time — without an email there is
// nothing to deduplicate on and nothing to claim — confirmed, seated, and
// ready to play: the typed name is the entry's name for this event
// (organizerNamed) and the guest's display name.
export async function addGuest(
  ctx: MutationCtx,
  {
    tournament,
    actor,
    answers,
    displayName: rawDisplayName,
  }: {
    tournament: Doc<"tournaments">;
    actor: Doc<"users">;
    answers?: RegistrationAnswers;
    displayName: string;
  },
): Promise<Id<"tournamentRegistrations">> {
  const displayName = requireEnrollmentName(rawDisplayName);
  await requireEnrollmentOpen(ctx, tournament);
  const participant = await requireParticipant(
    ctx,
    await createGuestParticipant(ctx, { displayName }),
  );
  return await seatEnrolledEntry(ctx, {
    tournament,
    actor,
    answers,
    participant,
    existing: null,
    nameStamp: registrationNameStamp({ name: displayName }),
    organizerNamed: true,
    tiebreakKey: String(participant._id),
    by: "name",
  });
}

// "Continue as guest": an organizer names an entry still awaiting player
// details, for this event (CONTEXT.md "Awaiting Player Details"). The name
// goes on the registration — the same row, seat, history, and fee
// treatment — as the event's label for the entrant (organizerNamed), so
// the sign-in re-stamp and the Claim leave it alone and no other event's
// entry for the same person is renamed. The participant is untouched: a
// guest keeps its contact email for a later Claim, an account stays linked.
// Only an entry without a usable name can be named here (registrationName-
// Effect): this is not a general rename.
export async function continueAsGuest(
  ctx: MutationCtx,
  {
    tournament,
    registration,
    actor,
    displayName: rawDisplayName,
  }: {
    tournament: Doc<"tournaments">;
    registration: Doc<"tournamentRegistrations">;
    actor: Doc<"users">;
    displayName: string;
  },
): Promise<void> {
  const displayName = requireEnrollmentName(rawDisplayName);
  if (registrationNameEffect(tournament.lifecycle, registration) !== "name") {
    throw userError(
      registrationHasUsableName(registration)
        ? "This player already has a name"
        : "Tournament is no longer accepting roster changes",
    );
  }
  const now = Date.now();
  const nameStamp = registrationNameStamp({ name: displayName });
  await restampRegistrationRow(ctx, registration, nameStamp, now, {
    organizerNamed: true,
  });
  await logAuditEvent(ctx, {
    tournamentId: tournament._id,
    actor,
    actorRole: "organizer",
    event: {
      type: "player_named",
      player: auditPlayerRefForStamp(registration._id, nameStamp),
      previousLabel: registrationOrganizerLabel(registration) ?? null,
    },
  });
}

// A fresh membership check and the audit write share the roster snapshot.
// Never fall back to organizerLabel (it may be an enrollment email).
export async function exportRoster(
  ctx: MutationCtx,
  { tournament, user }: TournamentAccess,
) {
  if (
    tournament.format !== "registration only" ||
    (tournament.lifecycle !== "registration" &&
      tournament.lifecycle !== "completed")
  )
    throw userError(
      "Export requires an open or closed registration-only event.",
    );
  const entries = await participantRegistrations(ctx, tournament._id);
  const rows = entries.map((entry, index) => {
    // Strip directional overrides and invisible separators, preserving
    // joiners used in names and emoji. Format-only cells have no name.
    const display = csvPlayerName(entry)
      ?.replace(/[\p{Bidi_Control}\u00ad\u200b\u2060\ufeff]/gu, "")
      .replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, " ")
      .trim();
    const name =
      display && /[^\p{Cf}\s]/u.test(display) ? display : "Name withheld";
    // Only a letter or number can lead an unprefixed cell. This also
    // neutralizes invisible prefixes and full-width formula characters.
    const safe = /^[\p{L}\p{N}]/u.test(name) ? name : "'" + name;
    return `${index + 1},"${safe.replaceAll('"', '""')}"`;
  });
  await logAuditEvent(ctx, {
    tournamentId: tournament._id,
    actor: user,
    actorRole: "organizer",
    event: { type: "roster_exported", count: rows.length },
  });
  return ["Row,Display name", ...rows, ""].join("\r\n");
}
