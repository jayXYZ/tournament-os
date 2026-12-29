import type { FunctionReturnType } from "convex/server";

import type { api } from "@paper-pairings/backend/convex/_generated/api";
import {
  onDemandDay,
  onDemandRegistration,
} from "@paper-pairings/shared/event-start";

import type { ViewerAuthGate } from "./auth-readiness";
import type {
  PlayerRegistration,
  PlayerTournamentEvent,
} from "./player-access";

// What an event's registration surface offers the viewer: the one primary
// action, or the status that stands in for it (docs/plans/qr-join.md PR 3).
// It is the single decision behind both clients. The web's
// RegistrationPanel (tournament-public-page.tsx) renders it whole; the
// native join screen renders its projection, JoinAction (deriveJoinAction
// below). Table tests pin both. Server mutations stay the authority: this
// only decides which button is worth showing.
export type RegistrationAction =
  // Something the decision depends on is still loading.
  | { kind: "loading" }
  // The provider has a user Convex could not verify (ViewerAuthGate). Only a
  // verified identity can show the viewer their registration, so this stands
  // in for every lifecycle.
  | { kind: "unverified" }
  | { kind: "signIn" }
  | { kind: "signInToCheck" }
  | { kind: "personalInvitationRequired" }
  | { kind: "joinQueue"; waiting: boolean; payable: boolean; comped: boolean }
  | { kind: "claim" }
  | { kind: "inviteRequired" }
  // registerSelf takes a seat. `comped`: a paid event the viewer's
  // convention badge covers (ADR 0004), so no payment is asked for. That
  // includes a pending entry owing payment the badge started comping since;
  // `canWithdraw` then, since the viewer already holds that entry and
  // releasing it (cancelMyRegistration) is the other way out. False for a
  // viewer with no entry.
  | { kind: "register"; comped: boolean; canWithdraw: boolean }
  // registerSelf files an application for the Review Queue.
  | { kind: "requestToRegister"; comped: boolean }
  // createEntryCheckout: a paid event with no approval step.
  // A repeat cancellation by the deadline refunds only the entry cost.
  // getMyRefundFlag counts unsettled refunds too. False while loading.
  | { kind: "pay"; repeatDropFeesKept: boolean }
  // A pending entry with a payable order: an approved application
  // (`post_approval`) or the viewer's own unfinished checkout
  // (`registration`). Payment takes the seat. `blocked` says why the viewer
  // can't pay now, or null when they can (PaymentBlock). Once the viewer's
  // badge comps the event, the same entry reads as `register` instead.
  | {
      kind: "completePayment";
      purpose: EntryOrderPurpose;
      blocked: PaymentBlock;
    }
  // An application waiting on the organizer. `canWithdraw` while
  // registration is open (cancelMyRegistration).
  | { kind: "pendingReview"; canWithdraw: boolean }
  | { kind: "waitlisted"; canWithdraw: boolean }
  // A confirmed seat. `participation` is where the player stands since;
  // `next` is what the seat allows now. A missing status reads as active,
  // as the server's standings and tallies read it (model/participation.ts).
  // The server's cancel rule does not: registrationCancelEffect needs an
  // explicit "active" or "dropped", so on such a row the cancel offered
  // here would be refused. Unreachable today: every confirmation writes the
  // status.
  | { kind: "registered"; participation: Participation; next: SeatAction }
  | { kind: "rejected" }
  | { kind: "full" }
  | { kind: "closed" }
  // An on-demand event takes players only on its day (model/onDemand.ts
  // requireOnDemandOpen). `canWithdraw` when the viewer already holds a
  // pending entry that owes payment, after a move to a later day.
  | { kind: "opensLater"; opensAt: number; canWithdraw: boolean }
  // A badge-gated convention child event the viewer's badge doesn't admit.
  | { kind: "badgeBlocked"; reason: Exclude<BadgeGate, null> };

// Why a pending entry's payable order can't be paid now, or null when it
// can. One reason is reported, in this order:
// - "closed": registration closed, or an on-demand event's day ended, before
//   they paid, so nothing is left to do, withdrawal included.
// - "full": the event filled before they paid. Checkout refuses a payment
//   at capacity in either mode (payments/checkout.ts): the approval's own
//   check counted the seats as they stood then, and a payment that still
//   landed on a full event could only be refunded by the webhook
//   (payments/webhooks.ts isEntrySeatable) — so a full event seats no one,
//   paid or comped. registerSelf makes that same decision up front before
//   seating an entry the viewer's badge now comps, whatever the order. A
//   badge would not help, so this outranks the gate.
// - a badge gate reason: the badge stopped admitting the event after the
//   entry existed (a cancelled badge, a rescheduled event).
// The server still lets the viewer withdraw while registration is open.
export type PaymentBlock = "closed" | "full" | Exclude<BadgeGate, null> | null;

// What a confirmed seat allows next.
export type SeatAction =
  // Registration is open and the seat is active or dropped: releasing it is
  // the one self-service change (rejoining after a drop is an organizer
  // reinstatement). The server's cancel rule takes exactly those two
  // statuses (model/registrations.ts registrationDropEffect), so no other
  // seat is offered a cancel it would refuse.
  // `cancelOutcome`: what cancelling does with a paid order's money
  // (getMyEntryOrder); null on a free event, while the order loads, or when
  // there is nothing to refund.
  | { kind: "cancel"; cancelOutcome: CancelOutcome }
  // The event is running. The player controller admits every confirmed
  // seat, whatever its participation, so it stays the way to live
  // standings and match history.
  | { kind: "openPlayerView" }
  // Registration changes are over: the event finished or was cancelled.
  // An eliminated or disqualified seat outside play lands here too: both
  // only happen in play, and a round-one rewind that reopens registration
  // keeps them as they are.
  | { kind: "locked" };

// The one primary action the native join screen offers (docs/plans/qr-join.md
// PR 2a), or the status that stands in for it: RegistrationAction narrowed to
// what that screen needs. A pending entry it can't pay for reads as `full`
// or `badgeBlocked` (both still withdrawable) or `closed`; every confirmed
// seat reads as `registered`.
export type JoinAction =
  // Something the decision depends on is still loading.
  | { kind: "loading" }
  | { kind: "signIn" }
  | { kind: "signInToCheck" }
  | { kind: "personalInvitationRequired" }
  | { kind: "joinQueue"; waiting: boolean; payable: boolean; comped: boolean }
  | { kind: "claim" }
  | { kind: "inviteRequired" }
  // registerSelf takes a seat. `comped`: a paid event the viewer's
  // convention badge covers (ADR 0004), so no payment is asked for;
  // `canWithdraw` when the viewer already holds the pending entry this
  // seats (RegistrationAction).
  | { kind: "register"; comped: boolean; canWithdraw: boolean }
  // registerSelf files an application for the Review Queue.
  | { kind: "requestToRegister"; comped: boolean }
  // createEntryCheckout: a paid event with no approval step.
  | { kind: "pay" }
  // A pending entry with a payable order: an approved application
  // (`post_approval`) or the viewer's own unfinished checkout
  // (`registration`). Payment takes the seat.
  | { kind: "completePayment"; purpose: EntryOrderPurpose }
  // An application waiting on the organizer. `canWithdraw` while
  // registration is open (cancelMyRegistration).
  | { kind: "pendingReview"; canWithdraw: boolean }
  | { kind: "waitlisted"; canWithdraw: boolean }
  // A confirmed seat, whatever the player's participation since.
  | { kind: "registered" }
  | { kind: "rejected" }
  // `canWithdraw` when the viewer already holds a pending entry the full
  // event now stops them from paying for (PaymentBlock "full").
  | { kind: "full"; canWithdraw: boolean }
  | { kind: "closed" }
  // An on-demand event takes players only on its day (model/onDemand.ts
  // requireOnDemandOpen). `canWithdraw` when the viewer already holds a
  // pending entry that owes payment, after a move to a later day.
  | { kind: "opensLater"; opensAt: number; canWithdraw: boolean }
  // A badge-gated convention child event the viewer's badge doesn't admit.
  // `canWithdraw` when the viewer already holds a pending entry (an approved
  // application or unfinished checkout) that the gate now stops them from
  // paying for: a cancelled badge or a rescheduled event does this. The
  // server still lets them withdraw, so the screen keeps offering it.
  | {
      kind: "badgeBlocked";
      reason: Exclude<BadgeGate, null>;
      canWithdraw: boolean;
    };

type EntryOrder = NonNullable<
  FunctionReturnType<typeof api.payments.queries.getMyEntryOrder>
>;
type EntryOrderPurpose = EntryOrder["purpose"];
type CancelOutcome = EntryOrder["cancelOutcome"];
type Participation = NonNullable<PlayerRegistration["participationStatus"]>;

// Why a badge-gated child event refuses the viewer's self-serve entry
// (model/conventions.ts resolveChildEventAdmission): no confirmed badge, or
// a pass that does not admit the event's day. Null when nothing stands in
// the way. getPublicTournament computes it server-side, so it holds even
// when the viewer may not see the parent convention (and the page shows no
// convention summary).
export type BadgeGate = PlayerTournamentEvent["badgeGate"];

export type RegistrationActionInput = {
  tournament: Pick<
    PlayerTournamentEvent["tournament"],
    | "format"
    | "visibility"
    | "lifecycle"
    | "entryFeeCents"
    | "registrationRequiresApproval"
    | "inviteOnly"
    | "automaticWaitlist"
    | "queueBusy"
    | "onDemand"
  >;
  // The client's clock, rounded down so an on-demand event never offers
  // registration before the server takes it.
  now: number;
  viewer: ViewerAuthGate;
  personalInvitation?: string;
  // The server checks for an existing Guest seat and a private-event
  // invitation independently. Staff page access alone grants neither.
  joinAccess: PlayerTournamentEvent["joinAccess"];
  // The viewer's row from getMyRegistration: undefined while it loads,
  // null when there is none. Ignored unless the viewer is ready.
  registration:
    | Pick<PlayerRegistration, "entryStatus" | "participationStatus">
    | null
    | undefined;
  // getMyEntryOrder: undefined while it loads. Its status and purpose decide
  // a pending entry on a paid event; its cancel outcome only annotates a
  // confirmed seat's cancel, and reads as null when absent.
  order:
    | (Pick<EntryOrder, "status" | "purpose"> &
        Partial<Pick<EntryOrder, "cancelOutcome">>)
    | null
    | undefined;
  // getMyRefundFlag: undefined while it loads.
  refundFlag: { repeatDropFeesKept: boolean } | null | undefined;
  // getPublicTournament's badgeGate.
  badgeGate: BadgeGate;
  // getPublicTournament's convention.myBadgeCompsThisEvent, false when it
  // has no convention summary.
  badgeCompsThisEvent: boolean;
  spotsLeft: number;
};

export function deriveRegistrationAction(
  input: RegistrationActionInput,
): RegistrationAction {
  // Pending covers the provider loading and Convex validating the token:
  // never offer sign-in or a data-derived state before the gate settles.
  if (input.viewer === "pending") {
    return { kind: "loading" };
  }
  if (input.viewer === "unverified") {
    return { kind: "unverified" };
  }
  return deriveForViewer(input, input.viewer === "ready");
}

export type JoinActionInput = Omit<
  RegistrationActionInput,
  "viewer" | "registration" | "order" | "refundFlag"
> & {
  // The join screen is mounted behind the access ladder, which settles the
  // auth gate first, so only signed in or out reaches it.
  signedIn: boolean;
  // The viewer's row from getMyRegistration: undefined while it loads,
  // null when there is none. Ignored when signed out.
  registration: Pick<PlayerRegistration, "entryStatus"> | null | undefined;
  // getMyEntryOrder: undefined while it loads. Consulted only for a pending
  // entry on a paid event, the one case where it decides anything.
  order: Pick<EntryOrder, "status" | "purpose"> | null | undefined;
};

export function deriveJoinAction({
  signedIn,
  ...input
}: JoinActionInput): JoinAction {
  // The native join screen reads the repeat cancellation flag separately.
  const action = deriveForViewer({ ...input, refundFlag: undefined }, signedIn);
  switch (action.kind) {
    case "registered":
      return { kind: "registered" };
    case "pay":
      return { kind: "pay" };
    case "completePayment":
      switch (action.blocked) {
        case null:
          return { kind: "completePayment", purpose: action.purpose };
        case "closed":
          return { kind: "closed" };
        case "full":
          return { kind: "full", canWithdraw: true };
        default:
          return {
            kind: "badgeBlocked",
            reason: action.blocked,
            canWithdraw: true,
          };
      }
    case "full":
      return { kind: "full", canWithdraw: false };
    case "badgeBlocked":
      return {
        kind: "badgeBlocked",
        reason: action.reason,
        canWithdraw: false,
      };
    default:
      return action;
  }
}

// The decision once the auth gate has settled signed in or out.
function deriveForViewer(
  {
    tournament,
    now,
    joinAccess,
    registration,
    order,
    refundFlag,
    badgeGate,
    badgeCompsThisEvent,
    spotsLeft,
    personalInvitation,
  }: Omit<RegistrationActionInput, "viewer">,
  signedIn: boolean,
): Exclude<RegistrationAction, { kind: "unverified" }> {
  const open = tournament.lifecycle === "registration";
  const day = onDemandDay(tournament);
  const window = onDemandRegistration(tournament, now);
  const standalone = tournament.format === "registration only";
  const isPaid = (tournament.entryFeeCents ?? 0) > 0;

  if (!signedIn) {
    // A closed roster still allows a participant to check or Claim a seat.
    if (standalone && tournament.lifecycle === "completed")
      return { kind: "signInToCheck" };
    if (!open || window === "over") return { kind: "closed" };
    return day && window === "early"
      ? { kind: "opensLater", opensAt: day.opensAt, canWithdraw: false }
      : { kind: "signIn" };
  }
  if (registration === undefined) {
    return { kind: "loading" };
  }

  const entryStatus = registration?.entryStatus;
  // Cancellation ends review immediately. A manual waitlist row can remain
  // on file, and scheduled ticket retirement may not have run yet.
  if (
    standalone &&
    tournament.lifecycle === "cancelled" &&
    (entryStatus === "pending" || entryStatus === "waitlisted")
  )
    return { kind: "closed" };
  switch (entryStatus) {
    case "confirmed": {
      const participation = registration?.participationStatus ?? "active";
      return {
        kind: "registered",
        participation,
        next:
          tournament.lifecycle === "in_progress"
            ? { kind: "openPlayerView" }
            : open &&
                (participation === "active" || participation === "dropped")
              ? { kind: "cancel", cancelOutcome: order?.cancelOutcome ?? null }
              : { kind: "locked" },
      };
    }
    case "pending": {
      // Both an application under review and an approved entry that owes
      // payment are "pending"; only the order tells them apart. While it
      // loads, say nothing, so an approved player never sees "pending
      // approval" flash before "Complete payment".
      if (!isPaid) {
        return { kind: "pendingReview", canWithdraw: open };
      }
      if (order === undefined) {
        return { kind: "loading" };
      }
      if (
        order?.status === "requires_payment" ||
        order?.status === "awaiting_payment"
      ) {
        // A pass that started comping the event after the entry came to
        // owe payment: Checkout refuses a comped viewer, and registerSelf
        // seats the entry free and closes the order (model/roster.ts
        // registerEntry), checking capacity like any seat it takes.
        const comped = badgeCompsThisEvent;
        if (open && day && window === "early") {
          return {
            kind: "opensLater",
            opensAt: day.opensAt,
            canWithdraw: true,
          };
        }
        // A full event seats no one (PaymentBlock): Checkout and
        // registerSelf both refuse at capacity, whatever the mode.
        const blocked: PaymentBlock =
          !open || window === "over"
            ? "closed"
            : spotsLeft === 0
              ? "full"
              : badgeGate;
        if (comped && blocked === null) {
          return { kind: "register", comped: true, canWithdraw: true };
        }
        return { kind: "completePayment", purpose: order.purpose, blocked };
      }
      // No payable order. getMyEntryOrder returns the registration's
      // newest order, whatever attempt it belonged to, so a terminal one
      // here can sit under a live application: a player who paid,
      // cancelled for a refund, and re-applied holds a pending application
      // under a `refunded` order (paymentsRefunds.convex.spec.ts). The
      // sweep that withdraws a pending entry behind the order it closes
      // (payments/refunds.ts closeOpenOrdersSweep) covers only the current
      // payment attempt, and runs only when the event starts or is
      // cancelled (the convention sweep closes badge orders, not entries).
      return { kind: "pendingReview", canWithdraw: open };
    }
    case "waitlisted":
      return { kind: "waitlisted", canWithdraw: open };
    case "rejected":
      // An organizer decision; the way back is organizer approval.
      return { kind: "rejected" };
    case "cancelled":
    case undefined:
      // No live entry: a cancelled row re-registers like a fresh one.
      break;
    default:
      throw new Error(
        `Unhandled registration entry status: ${entryStatus satisfies never}`,
      );
  }

  // A Claim links a seat the organizer already admitted. No account
  // row may be overwritten, even a cancelled one.
  if (registration === null && joinAccess.canClaim) return { kind: "claim" };
  if (!open || window === "over") {
    return { kind: "closed" };
  }
  if (day && window === "early") {
    return { kind: "opensLater", opensAt: day.opensAt, canWithdraw: false };
  }
  if (tournament.inviteOnly && !personalInvitation)
    return { kind: "personalInvitationRequired" };
  if (
    registration === null &&
    tournament.visibility === "private" &&
    !joinAccess.invited
  ) {
    return { kind: "inviteRequired" };
  }
  if (spotsLeft === 0 && !tournament.automaticWaitlist) return { kind: "full" };
  if (badgeGate !== null) {
    return { kind: "badgeBlocked", reason: badgeGate };
  }
  // A comped viewer never gets Checkout: the server refuses a comped
  // checkout and files the comp through registerSelf.
  const comped = isPaid && badgeCompsThisEvent;
  if (tournament.registrationRequiresApproval) {
    return { kind: "requestToRegister", comped };
  }
  if (tournament.automaticWaitlist)
    return {
      kind: "joinQueue",
      waiting: spotsLeft === 0 || !!tournament.queueBusy,
      payable: isPaid && !comped,
      comped,
    };
  if (isPaid && !comped) {
    return {
      kind: "pay",
      repeatDropFeesKept: refundFlag?.repeatDropFeesKept ?? false,
    };
  }
  return { kind: "register", comped, canWithdraw: false };
}
