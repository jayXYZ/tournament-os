import { describe, expect, it } from "vitest";

import { deriveJoinAction, deriveRegistrationAction } from "./join-action.ts";
import type {
  JoinAction,
  JoinActionInput,
  RegistrationAction,
  RegistrationActionInput,
  SeatAction,
} from "./join-action.ts";

type Setup = "free" | "approval" | "paid" | "paidApproval";

const tournaments: Record<Setup, JoinActionInput["tournament"]> = {
  free: {
    format: "standard",
    visibility: "public",
    lifecycle: "registration",
    entryFeeCents: undefined,
    registrationRequiresApproval: false,
  },
  approval: {
    format: "standard",
    visibility: "public",
    lifecycle: "registration",
    entryFeeCents: undefined,
    registrationRequiresApproval: true,
  },
  paid: {
    format: "standard",
    visibility: "public",
    lifecycle: "registration",
    entryFeeCents: 1500,
    registrationRequiresApproval: false,
  },
  paidApproval: {
    format: "standard",
    visibility: "public",
    lifecycle: "registration",
    entryFeeCents: 1500,
    registrationRequiresApproval: true,
  },
};

type Scenario = Partial<Omit<JoinActionInput, "tournament">> & {
  lifecycle?: JoinActionInput["tournament"]["lifecycle"];
};

// A signed-in viewer with no row, an open event with room, and no badge in
// play; each scenario overrides only what it is about.
function derive(setup: Setup, scenario: Scenario = {}): JoinAction {
  const { lifecycle, ...rest } = scenario;
  return deriveJoinAction({
    tournament: {
      ...tournaments[setup],
      lifecycle: lifecycle ?? tournaments[setup].lifecycle,
    },
    signedIn: true,
    registration: null,
    order: null,
    badgeGate: null,
    joinAccess: { invited: false, canClaim: false },
    badgeCompsThisEvent: false,
    spotsLeft: 10,
    suspended: false,
    ...rest,
  });
}

describe("viewer-specific admission", () => {
  const base = {
    tournament: { ...tournaments.paid, visibility: "private" as const },
    joinAccess: { invited: false, canClaim: false },
    registration: null,
    order: null,
    badgeGate: null,
    badgeCompsThisEvent: false,
    spotsLeft: 1,
    suspended: false,
  };
  function both(
    input: Omit<JoinActionInput, "signedIn">,
    kind: JoinAction["kind"],
  ) {
    expect(deriveJoinAction({ ...input, signedIn: true }).kind).toBe(kind);
    expect(
      deriveRegistrationAction({ ...input, viewer: "ready", refundFlag: null })
        .kind,
    ).toBe(kind);
  }
  it("requires a grant only for first admission", () => {
    both(base, "inviteRequired");
    both({ ...base, joinAccess: { invited: true, canClaim: false } }, "pay");
    both({ ...base, registration: row("cancelled") }, "pay");
  });
  it("ends outstanding reviews on cancelled standalone rosters only", () => {
    const tournament = {
      ...tournaments.approval,
      lifecycle: "cancelled",
    } as const;
    for (const status of ["pending", "waitlisted"] as const) {
      const registration = row(status);
      both(
        { ...base, tournament, registration },
        status === "pending" ? "pendingReview" : "waitlisted",
      );
      both(
        {
          ...base,
          tournament: { ...tournament, format: "registration only" },
          registration,
        },
        "closed",
      );
    }
  });
  it("claims before new-entry gates, only after resolving the viewer's row", () => {
    const claim = { ...base, joinAccess: { invited: false, canClaim: true } };
    both(claim, "claim");
    both({ ...claim, spotsLeft: 0 }, "claim");
    both({ ...claim, badgeGate: "missing" }, "claim");
    both(
      {
        ...claim,
        tournament: { ...base.tournament, lifecycle: "in_progress" },
      },
      "claim",
    );
    both({ ...claim, registration: undefined }, "loading");
    both({ ...claim, registration: row("cancelled") }, "pay");
    both({ ...claim, registration: row("rejected") }, "rejected");
    expect(deriveJoinAction({ ...claim, signedIn: false }).kind).toBe("signIn");
    expect(
      deriveRegistrationAction({
        ...claim,
        viewer: "unverified",
        refundFlag: null,
      }).kind,
    ).toBe("unverified");
  });
});

const row = (
  entryStatus: NonNullable<JoinActionInput["registration"]>["entryStatus"],
) => ({
  entryStatus,
});

// One row per state the join screen can land in, with the expected action
// for each event setup. Pinned against the web's RegistrationPanel branches.
const matrix: Array<[string, Scenario, Record<Setup, JoinAction>]> = [
  [
    "signed out while registration is open",
    { signedIn: false, registration: undefined, order: undefined },
    {
      free: { kind: "signIn" },
      approval: { kind: "signIn" },
      paid: { kind: "signIn" },
      paidApproval: { kind: "signIn" },
    },
  ],
  [
    "signed out after registration closed",
    { signedIn: false, lifecycle: "in_progress" },
    {
      free: { kind: "closed" },
      approval: { kind: "closed" },
      paid: { kind: "closed" },
      paidApproval: { kind: "closed" },
    },
  ],
  [
    "the registration row still loading",
    { registration: undefined },
    {
      free: { kind: "loading" },
      approval: { kind: "loading" },
      paid: { kind: "loading" },
      paidApproval: { kind: "loading" },
    },
  ],
  [
    "no registration row",
    {},
    {
      free: { kind: "register", comped: false, canWithdraw: false },
      approval: { kind: "requestToRegister", comped: false },
      paid: { kind: "pay" },
      paidApproval: { kind: "requestToRegister", comped: false },
    },
  ],
  [
    "a cancelled row re-registers like a fresh one",
    { registration: row("cancelled") },
    {
      free: { kind: "register", comped: false, canWithdraw: false },
      approval: { kind: "requestToRegister", comped: false },
      paid: { kind: "pay" },
      paidApproval: { kind: "requestToRegister", comped: false },
    },
  ],
  [
    "a confirmed seat",
    { registration: row("confirmed") },
    {
      free: { kind: "registered" },
      approval: { kind: "registered" },
      paid: { kind: "registered" },
      paidApproval: { kind: "registered" },
    },
  ],
  [
    "a confirmed seat after registration closed",
    { registration: row("confirmed"), lifecycle: "in_progress" },
    {
      free: { kind: "registered" },
      approval: { kind: "registered" },
      paid: { kind: "registered" },
      paidApproval: { kind: "registered" },
    },
  ],
  [
    "a pending row with no order",
    { registration: row("pending"), order: null },
    {
      free: { kind: "pendingReview", canWithdraw: true },
      approval: { kind: "pendingReview", canWithdraw: true },
      paid: { kind: "pendingReview", canWithdraw: true },
      paidApproval: { kind: "pendingReview", canWithdraw: true },
    },
  ],
  [
    "a pending row while the order loads",
    { registration: row("pending"), order: undefined },
    {
      // Free events never consult the order.
      free: { kind: "pendingReview", canWithdraw: true },
      approval: { kind: "pendingReview", canWithdraw: true },
      paid: { kind: "loading" },
      paidApproval: { kind: "loading" },
    },
  ],
  [
    "a pending row after registration closed",
    { registration: row("pending"), lifecycle: "in_progress" },
    {
      free: { kind: "pendingReview", canWithdraw: false },
      approval: { kind: "pendingReview", canWithdraw: false },
      paid: { kind: "pendingReview", canWithdraw: false },
      paidApproval: { kind: "pendingReview", canWithdraw: false },
    },
  ],
  [
    "a waitlisted row",
    { registration: row("waitlisted") },
    {
      free: { kind: "waitlisted", canWithdraw: true },
      approval: { kind: "waitlisted", canWithdraw: true },
      paid: { kind: "waitlisted", canWithdraw: true },
      paidApproval: { kind: "waitlisted", canWithdraw: true },
    },
  ],
  [
    "a waitlisted row after registration closed",
    { registration: row("waitlisted"), lifecycle: "in_progress" },
    {
      free: { kind: "waitlisted", canWithdraw: false },
      approval: { kind: "waitlisted", canWithdraw: false },
      paid: { kind: "waitlisted", canWithdraw: false },
      paidApproval: { kind: "waitlisted", canWithdraw: false },
    },
  ],
  [
    "a rejected row",
    { registration: row("rejected") },
    {
      free: { kind: "rejected" },
      approval: { kind: "rejected" },
      paid: { kind: "rejected" },
      paidApproval: { kind: "rejected" },
    },
  ],
  [
    "a rejected row on a full event",
    { registration: row("rejected"), spotsLeft: 0 },
    {
      free: { kind: "rejected" },
      approval: { kind: "rejected" },
      paid: { kind: "rejected" },
      paidApproval: { kind: "rejected" },
    },
  ],
  [
    // registerSelf refuses applications at capacity too.
    "a full event",
    { spotsLeft: 0 },
    {
      free: { kind: "full", canWithdraw: false },
      approval: { kind: "full", canWithdraw: false },
      paid: { kind: "full", canWithdraw: false },
      paidApproval: { kind: "full", canWithdraw: false },
    },
  ],
  [
    "registration closed",
    { lifecycle: "in_progress" },
    {
      free: { kind: "closed" },
      approval: { kind: "closed" },
      paid: { kind: "closed" },
      paidApproval: { kind: "closed" },
    },
  ],
  [
    "a completed event",
    { lifecycle: "completed" },
    {
      free: { kind: "closed" },
      approval: { kind: "closed" },
      paid: { kind: "closed" },
      paidApproval: { kind: "closed" },
    },
  ],
  [
    "a badge-gated event without a badge",
    { badgeGate: "missing" },
    {
      free: { kind: "badgeBlocked", reason: "missing", canWithdraw: false },
      approval: { kind: "badgeBlocked", reason: "missing", canWithdraw: false },
      paid: { kind: "badgeBlocked", reason: "missing", canWithdraw: false },
      paidApproval: {
        kind: "badgeBlocked",
        reason: "missing",
        canWithdraw: false,
      },
    },
  ],
  [
    "a badge-gated event with a wrong-day badge",
    { badgeGate: "wrong_day" },
    {
      free: { kind: "badgeBlocked", reason: "wrong_day", canWithdraw: false },
      approval: {
        kind: "badgeBlocked",
        reason: "wrong_day",
        canWithdraw: false,
      },
      paid: { kind: "badgeBlocked", reason: "wrong_day", canWithdraw: false },
      paidApproval: {
        kind: "badgeBlocked",
        reason: "wrong_day",
        canWithdraw: false,
      },
    },
  ],
  [
    // ADR 0004: a comped viewer is never sent to Checkout.
    "a convention badge that comps this event",
    { badgeCompsThisEvent: true },
    {
      // Nothing to comp on a free event.
      free: { kind: "register", comped: false, canWithdraw: false },
      approval: { kind: "requestToRegister", comped: false },
      paid: { kind: "register", comped: true, canWithdraw: false },
      paidApproval: { kind: "requestToRegister", comped: true },
    },
  ],
  [
    "a comped viewer on a full event",
    { badgeCompsThisEvent: true, spotsLeft: 0 },
    {
      free: { kind: "full", canWithdraw: false },
      approval: { kind: "full", canWithdraw: false },
      paid: { kind: "full", canWithdraw: false },
      paidApproval: { kind: "full", canWithdraw: false },
    },
  ],
];

describe("deriveJoinAction", () => {
  for (const [name, scenario, expected] of matrix) {
    describe(name, () => {
      for (const setup of Object.keys(expected) as Setup[]) {
        it(setup, () => {
          expect(derive(setup, scenario)).toEqual(expected[setup]);
        });
      }
    });
  }

  // A pending entry on a paid event: the order is what separates an
  // application under review from an entry that owes payment.
  describe("a pending entry on a paid event", () => {
    const paidSetups: Setup[] = ["paid", "paidApproval"];

    it.each(paidSetups)(
      "%s: an approved application with a payable order completes payment",
      (setup) => {
        expect(
          derive(setup, {
            registration: row("pending"),
            order: { status: "requires_payment", purpose: "post_approval" },
          }),
        ).toEqual({ kind: "completePayment", purpose: "post_approval" });
      },
    );

    it.each(paidSetups)(
      "%s: an unfinished direct checkout completes payment",
      (setup) => {
        expect(
          derive(setup, {
            registration: row("pending"),
            order: { status: "awaiting_payment", purpose: "registration" },
          }),
        ).toEqual({ kind: "completePayment", purpose: "registration" });
      },
    );

    it.each(paidSetups)(
      "%s: an order that can no longer be paid leaves the entry pending review",
      (setup) => {
        expect(
          derive(setup, {
            registration: row("pending"),
            order: { status: "expired", purpose: "registration" },
          }),
        ).toEqual({ kind: "pendingReview", canWithdraw: true });
      },
    );

    // The badge can stop admitting the event after the entry exists (a
    // cancelled badge, a rescheduled event). The gate blocks payment, but
    // the entry is still the viewer's to withdraw, as on the web.
    it.each(paidSetups)(
      "%s: a payable order behind the badge gate is blocked but can be withdrawn",
      (setup) => {
        expect(
          derive(setup, {
            registration: row("pending"),
            order: { status: "requires_payment", purpose: "post_approval" },
            badgeGate: "wrong_day",
          }),
        ).toEqual({
          kind: "badgeBlocked",
          reason: "wrong_day",
          canWithdraw: true,
        });
        expect(
          derive(setup, {
            registration: row("pending"),
            order: { status: "awaiting_payment", purpose: "registration" },
            badgeGate: "missing",
          }),
        ).toEqual({
          kind: "badgeBlocked",
          reason: "missing",
          canWithdraw: true,
        });
      },
    );

    // Checkout refuses a payment at capacity in either mode, whichever
    // order the entry carries; the entry is still theirs to withdraw.
    it.each(paidSetups)(
      "%s: a payable order on a full event is full but can be withdrawn",
      (setup) => {
        expect(
          derive(setup, {
            registration: row("pending"),
            order: { status: "awaiting_payment", purpose: "registration" },
            spotsLeft: 0,
            suspended: false,
          }),
        ).toEqual({ kind: "full", canWithdraw: true });
        expect(
          derive(setup, {
            registration: row("pending"),
            order: { status: "requires_payment", purpose: "post_approval" },
            spotsLeft: 0,
            suspended: false,
          }),
        ).toEqual({ kind: "full", canWithdraw: true });
      },
    );

    // A badge that comps the event cannot seat the entry past capacity
    // either (registerSelf's comp arm checks it), so the comped viewer with
    // a payable order on a full event is left Withdraw, not Register.
    it.each(paidSetups)(
      "%s: a comped viewer's payable order on a full event is full but can be withdrawn",
      (setup) => {
        expect(
          derive(setup, {
            registration: row("pending"),
            order: { status: "awaiting_payment", purpose: "registration" },
            badgeCompsThisEvent: true,
            spotsLeft: 0,
            suspended: false,
          }),
        ).toEqual({ kind: "full", canWithdraw: true });
      },
    );

    it.each(paidSetups)(
      "%s: a payable order after registration closed has nothing left to do",
      (setup) => {
        expect(
          derive(setup, {
            registration: row("pending"),
            order: { status: "requires_payment", purpose: "post_approval" },
            lifecycle: "in_progress",
          }),
        ).toEqual({ kind: "closed" });
      },
    );
  });
});

// The web RegistrationPanel's whole decision. deriveJoinAction above is its
// projection, so the rows here cover what the projection drops: the auth
// gate's unverified state, a confirmed seat's participation and next step,
// why a payable entry can't be paid, and the repeat-drop refund flag. The
// web's characterization rows (tournament-public-page.test.tsx) pin the
// rendering of each.
describe("deriveRegistrationAction", () => {
  type RegistrationScenario = Partial<
    Omit<RegistrationActionInput, "tournament">
  > & {
    lifecycle?: RegistrationActionInput["tournament"]["lifecycle"];
  };

  // A verified viewer with no row, an open event with room, no badge in
  // play, and no earlier refund; each scenario overrides only what it is
  // about.
  function deriveFull(
    setup: Setup,
    scenario: RegistrationScenario = {},
  ): RegistrationAction {
    const { lifecycle, ...rest } = scenario;
    return deriveRegistrationAction({
      tournament: {
        ...tournaments[setup],
        lifecycle: lifecycle ?? tournaments[setup].lifecycle,
      },
      viewer: "ready",
      registration: null,
      order: null,
      refundFlag: { repeatDropFeesKept: false },
      badgeGate: null,
      joinAccess: { invited: false, canClaim: false },
      badgeCompsThisEvent: false,
      spotsLeft: 10,
      suspended: false,
      ...rest,
    });
  }

  const everySetup = (action: RegistrationAction) => ({
    free: action,
    approval: action,
    paid: action,
    paidApproval: action,
  });

  const registrationMatrix: Array<
    [string, RegistrationScenario, Record<Setup, RegistrationAction>]
  > = [
    [
      "the auth gate still settling",
      { viewer: "pending", registration: undefined, order: undefined },
      everySetup({ kind: "loading" }),
    ],
    [
      "the auth gate still settling after registration closed",
      { viewer: "pending", lifecycle: "completed" },
      everySetup({ kind: "loading" }),
    ],
    [
      "an unverified viewer",
      { viewer: "unverified", registration: undefined, order: undefined },
      everySetup({ kind: "unverified" }),
    ],
    [
      // Only a verified identity can show the viewer their registration.
      "an unverified viewer after registration closed",
      { viewer: "unverified", lifecycle: "in_progress" },
      everySetup({ kind: "unverified" }),
    ],
    [
      "signed out while registration is open",
      { viewer: "signedOut", registration: undefined, order: undefined },
      everySetup({ kind: "signIn" }),
    ],
    [
      "signed out on a full event",
      { viewer: "signedOut", spotsLeft: 0 },
      everySetup({ kind: "signIn" }),
    ],
    [
      "signed out on a badge-gated event",
      { viewer: "signedOut", badgeGate: "missing" },
      everySetup({ kind: "signIn" }),
    ],
    [
      "signed out after registration closed",
      { viewer: "signedOut", lifecycle: "in_progress" },
      everySetup({ kind: "closed" }),
    ],
    [
      "the registration row still loading",
      { registration: undefined },
      everySetup({ kind: "loading" }),
    ],
    [
      "no registration row",
      {},
      {
        free: { kind: "register", comped: false, canWithdraw: false },
        approval: { kind: "requestToRegister", comped: false },
        paid: { kind: "pay", repeatDropFeesKept: false },
        paidApproval: { kind: "requestToRegister", comped: false },
      },
    ],
    [
      "a cancelled row re-registers like a fresh one",
      { registration: row("cancelled") },
      {
        free: { kind: "register", comped: false, canWithdraw: false },
        approval: { kind: "requestToRegister", comped: false },
        paid: { kind: "pay", repeatDropFeesKept: false },
        paidApproval: { kind: "requestToRegister", comped: false },
      },
    ],
    [
      // Checkout warns before payment that a cancel would keep the fees.
      // Approval mode files a free application, so the warning waits for
      // the payment step.
      "an earlier full refund for this event",
      { refundFlag: { repeatDropFeesKept: true } },
      {
        free: { kind: "register", comped: false, canWithdraw: false },
        approval: { kind: "requestToRegister", comped: false },
        paid: { kind: "pay", repeatDropFeesKept: true },
        paidApproval: { kind: "requestToRegister", comped: false },
      },
    ],
    [
      "the refund flag still loading",
      { refundFlag: undefined },
      {
        free: { kind: "register", comped: false, canWithdraw: false },
        approval: { kind: "requestToRegister", comped: false },
        paid: { kind: "pay", repeatDropFeesKept: false },
        paidApproval: { kind: "requestToRegister", comped: false },
      },
    ],
    [
      "a convention badge that comps this event",
      { badgeCompsThisEvent: true, refundFlag: { repeatDropFeesKept: true } },
      {
        free: { kind: "register", comped: false, canWithdraw: false },
        approval: { kind: "requestToRegister", comped: false },
        paid: { kind: "register", comped: true, canWithdraw: false },
        paidApproval: { kind: "requestToRegister", comped: true },
      },
    ],
    [
      "a pending row with no order",
      { registration: row("pending"), order: null },
      everySetup({ kind: "pendingReview", canWithdraw: true }),
    ],
    [
      "a pending row while the order loads",
      { registration: row("pending"), order: undefined },
      {
        free: { kind: "pendingReview", canWithdraw: true },
        approval: { kind: "pendingReview", canWithdraw: true },
        paid: { kind: "loading" },
        paidApproval: { kind: "loading" },
      },
    ],
    [
      "a pending row after registration closed",
      { registration: row("pending"), lifecycle: "in_progress" },
      everySetup({ kind: "pendingReview", canWithdraw: false }),
    ],
    [
      "a waitlisted row",
      { registration: row("waitlisted") },
      everySetup({ kind: "waitlisted", canWithdraw: true }),
    ],
    [
      "a waitlisted row after registration closed",
      { registration: row("waitlisted"), lifecycle: "in_progress" },
      everySetup({ kind: "waitlisted", canWithdraw: false }),
    ],
    [
      // Only a pending entry ever owes payment.
      "a waitlisted row with a payable order",
      {
        registration: row("waitlisted"),
        order: { status: "requires_payment", purpose: "post_approval" },
      },
      everySetup({ kind: "waitlisted", canWithdraw: true }),
    ],
    [
      "a rejected row",
      { registration: row("rejected") },
      everySetup({ kind: "rejected" }),
    ],
    [
      "a full event",
      { spotsLeft: 0, badgeGate: "missing", badgeCompsThisEvent: true },
      everySetup({ kind: "full" }),
    ],
    [
      "registration closed",
      { lifecycle: "in_progress" },
      everySetup({ kind: "closed" }),
    ],
    [
      "a cancelled event",
      { lifecycle: "cancelled" },
      everySetup({ kind: "closed" }),
    ],
    [
      "a badge-gated event without a badge",
      { badgeGate: "missing" },
      everySetup({ kind: "badgeBlocked", reason: "missing" }),
    ],
    [
      "a badge-gated event with a wrong-day badge",
      { badgeGate: "wrong_day" },
      everySetup({ kind: "badgeBlocked", reason: "wrong_day" }),
    ],
  ];

  for (const [name, scenario, expected] of registrationMatrix) {
    describe(name, () => {
      for (const setup of Object.keys(expected) as Setup[]) {
        it(setup, () => {
          expect(deriveFull(setup, scenario)).toEqual(expected[setup]);
        });
      }
    });
  }

  // A confirmed seat by participation × lifecycle. Every setup derives the
  // same, so the free event stands in for them.
  describe("a confirmed seat", () => {
    const cancel: SeatAction = { kind: "cancel", cancelOutcome: null };
    const playerView: SeatAction = { kind: "openPlayerView" };
    const locked: SeatAction = { kind: "locked" };
    const participations = [
      "active",
      "dropped",
      "disqualified",
      "eliminated",
    ] as const;
    const nextByLifecycle: Record<
      (typeof participations)[number],
      Record<
        "registration" | "in_progress" | "completed" | "cancelled",
        SeatAction
      >
    > = {
      active: {
        registration: cancel,
        in_progress: playerView,
        completed: locked,
        cancelled: locked,
      },
      dropped: {
        registration: cancel,
        in_progress: playerView,
        completed: locked,
        cancelled: locked,
      },
      // The server's cancel rule (registrationDropEffect) takes only an
      // active or dropped seat, so a disqualified one gets no cancel offer
      // it would refuse.
      disqualified: {
        registration: locked,
        in_progress: playerView,
        completed: locked,
        cancelled: locked,
      },
      // Elimination only happens in play, so there is no cancel offer.
      eliminated: {
        registration: locked,
        in_progress: playerView,
        completed: locked,
        cancelled: locked,
      },
    };

    for (const participation of participations) {
      for (const [lifecycle, next] of Object.entries(
        nextByLifecycle[participation],
      ) as Array<[RegistrationScenario["lifecycle"] & string, SeatAction]>) {
        it.each(Object.keys(tournaments) as Setup[])(
          `${participation} × ${lifecycle}: %s`,
          (setup) => {
            expect(
              deriveFull(setup, {
                registration: {
                  entryStatus: "confirmed",
                  participationStatus: participation,
                },
                lifecycle,
              }),
            ).toEqual({ kind: "registered", participation, next });
          },
        );
      }
    }

    // As the server's standings and tallies read it (model/participation.ts).
    // Its cancel rule needs an explicit status, so the server would refuse
    // this cancel; every confirmation writes the status, so no stored row
    // reaches it.
    it("a missing participation status reads as active", () => {
      expect(deriveFull("free", { registration: row("confirmed") })).toEqual({
        kind: "registered",
        participation: "active",
        next: cancel,
      });
    });

    // A seat outranks every admission check: full, gated, or comped.
    it("holds on a full, badge-gated event", () => {
      expect(
        deriveFull("paid", {
          registration: row("confirmed"),
          spotsLeft: 0,
          badgeGate: "missing",
        }),
      ).toEqual({ kind: "registered", participation: "active", next: cancel });
    });

    it.each(["full_refund", "entry_only_refund", "no_refund", null] as const)(
      "carries the order's cancel outcome: %s",
      (cancelOutcome) => {
        expect(
          deriveFull("paid", {
            registration: {
              entryStatus: "confirmed",
              participationStatus: "dropped",
            },
            order: { status: "paid", purpose: "registration", cancelOutcome },
          }),
        ).toEqual({
          kind: "registered",
          participation: "dropped",
          next: { kind: "cancel", cancelOutcome },
        });
      },
    );

    // The cancel button doesn't wait for the order; its note just isn't
    // there yet.
    it("offers cancel while the order loads", () => {
      expect(
        deriveFull("paid", {
          registration: row("confirmed"),
          order: undefined,
        }),
      ).toEqual({ kind: "registered", participation: "active", next: cancel });
    });
  });

  // A pending entry on a paid event: why a payable one can't be paid.
  describe("a pending entry with a payable order", () => {
    const paidSetups: Setup[] = ["paid", "paidApproval"];
    const orders = [
      { status: "requires_payment", purpose: "post_approval" },
      { status: "awaiting_payment", purpose: "post_approval" },
      { status: "awaiting_payment", purpose: "registration" },
      { status: "requires_payment", purpose: "registration" },
    ] as const;

    for (const order of orders) {
      describe(`${order.status} (${order.purpose})`, () => {
        it.each(paidSetups)("%s: can be paid", (setup) => {
          expect(
            deriveFull(setup, { registration: row("pending"), order }),
          ).toEqual({
            kind: "completePayment",
            purpose: order.purpose,
            blocked: null,
          });
        });

        it.each(paidSetups)(
          "%s: registration closed before payment",
          (setup) => {
            expect(
              deriveFull(setup, {
                registration: row("pending"),
                order,
                lifecycle: "in_progress",
              }),
            ).toEqual({
              kind: "completePayment",
              purpose: order.purpose,
              blocked: "closed",
            });
          },
        );

        it.each(paidSetups)("%s: behind the badge gate", (setup) => {
          expect(
            deriveFull(setup, {
              registration: row("pending"),
              order,
              badgeGate: "wrong_day",
            }),
          ).toEqual({
            kind: "completePayment",
            purpose: order.purpose,
            blocked: "wrong_day",
          });
          expect(
            deriveFull(setup, {
              registration: row("pending"),
              order,
              badgeGate: "missing",
            }),
          ).toEqual({
            kind: "completePayment",
            purpose: order.purpose,
            blocked: "missing",
          });
        });

        // Closed outranks the gate: there is nothing left to do either way.
        it.each(paidSetups)(
          "%s: behind the badge gate after registration closed",
          (setup) => {
            expect(
              deriveFull(setup, {
                registration: row("pending"),
                order,
                badgeGate: "missing",
                lifecycle: "completed",
              }),
            ).toEqual({
              kind: "completePayment",
              purpose: order.purpose,
              blocked: "closed",
            });
          },
        );

        // Checkout refuses a payment at capacity in either mode
        // (payments/checkout.ts), so both orders block as full under both
        // setups.
        it.each(paidSetups)("%s: on a full event", (setup) => {
          expect(
            deriveFull(setup, {
              registration: row("pending"),
              order,
              spotsLeft: 0,
              suspended: false,
            }),
          ).toEqual({
            kind: "completePayment",
            purpose: order.purpose,
            blocked: "full",
          });
        });

        // Closed outranks full, and full outranks the badge gate: a badge
        // would not help on a full event.
        it.each(paidSetups)(
          "%s: on a full event behind the badge gate",
          (setup) => {
            expect(
              deriveFull(setup, {
                registration: row("pending"),
                order,
                spotsLeft: 0,
                badgeGate: "missing",
              }),
            ).toEqual({
              kind: "completePayment",
              purpose: order.purpose,
              blocked: "full",
            });
            expect(
              deriveFull(setup, {
                registration: row("pending"),
                order,
                spotsLeft: 0,
                lifecycle: "in_progress",
              }),
            ).toEqual({
              kind: "completePayment",
              purpose: order.purpose,
              blocked: "closed",
            });
          },
        );
      });
    }

    // A pass that started comping the event after the entry came to owe
    // payment: Checkout refuses a comped viewer, and registerSelf seats the
    // entry free and closes the order (model/roster.ts registerEntry).
    describe("once the viewer's badge comps the event", () => {
      for (const order of orders) {
        it.each(paidSetups)(
          `%s: ${order.status} (${order.purpose}) registers free`,
          (setup) => {
            expect(
              deriveFull(setup, {
                registration: row("pending"),
                order,
                badgeCompsThisEvent: true,
              }),
            ).toEqual({ kind: "register", comped: true, canWithdraw: true });
          },
        );

        // registerSelf checks capacity before seating the comped entry,
        // whatever the order's purpose.
        it.each(paidSetups)(
          `%s: ${order.status} (${order.purpose}) on a full event`,
          (setup) => {
            expect(
              deriveFull(setup, {
                registration: row("pending"),
                order,
                badgeCompsThisEvent: true,
                spotsLeft: 0,
                suspended: false,
              }),
            ).toEqual({
              kind: "completePayment",
              purpose: order.purpose,
              blocked: "full",
            });
          },
        );

        it.each(paidSetups)(
          `%s: ${order.status} (${order.purpose}) after registration closed`,
          (setup) => {
            expect(
              deriveFull(setup, {
                registration: row("pending"),
                order,
                badgeCompsThisEvent: true,
                lifecycle: "in_progress",
              }),
            ).toEqual({
              kind: "completePayment",
              purpose: order.purpose,
              blocked: "closed",
            });
          },
        );

        // A pass that comps the event but not its day: the gate refuses
        // first (model/conventions.ts resolveChildEventAdmission).
        it.each(paidSetups)(
          `%s: ${order.status} (${order.purpose}) behind the badge gate`,
          (setup) => {
            expect(
              deriveFull(setup, {
                registration: row("pending"),
                order,
                badgeCompsThisEvent: true,
                badgeGate: "wrong_day",
              }),
            ).toEqual({
              kind: "completePayment",
              purpose: order.purpose,
              blocked: "wrong_day",
            });
          },
        );
      }

      // An application still under review has no order: the comp waits for
      // the organizer's decision, which seats it free (approveEntry).
      it.each(paidSetups)("%s: an application under review", (setup) => {
        expect(
          deriveFull(setup, {
            registration: row("pending"),
            order: null,
            badgeCompsThisEvent: true,
          }),
        ).toEqual({ kind: "pendingReview", canWithdraw: true });
      });
    });

    // No payable order: the newest order belongs to an earlier attempt. A
    // live application under a refunded order is one real case
    // (paymentsRefunds.convex.spec.ts); every such row reads as pending
    // review.
    it.each(
      paidSetups.flatMap((setup) =>
        (["expired", "canceled", "paid", "refunded"] as const).map(
          (status) => [setup, status] as const,
        ),
      ),
    )("%s: a %s order leaves the entry pending review", (setup, status) => {
      expect(
        deriveFull(setup, {
          registration: row("pending"),
          order: { status, purpose: "registration" },
        }),
      ).toEqual({ kind: "pendingReview", canWithdraw: true });
      expect(
        deriveFull(setup, {
          registration: row("pending"),
          order: { status, purpose: "registration" },
          lifecycle: "in_progress",
        }),
      ).toEqual({ kind: "pendingReview", canWithdraw: false });
    });
  });
});

it("web and native agree on shared-link restrictions, review, badge gates and automatic queues", () => {
  const input: JoinActionInput = {
    tournament: { ...tournaments.paid, automaticWaitlist: true },
    joinAccess: { invited: false, canClaim: false },
    signedIn: true,
    registration: null,
    order: null,
    badgeGate: null,
    badgeCompsThisEvent: false,
    spotsLeft: 0,
    suspended: false,
  };
  const privateEvent = {
    ...input,
    tournament: {
      ...input.tournament,
      visibility: "private" as const,
      inviteOnly: true,
    },
    joinAccess: { invited: true, canClaim: false },
  };
  for (const [overrides, kind] of [
    [{ signedIn: false }, "signIn"],
    [{}, "personalInvitationRequired"],
    [{ personalInvitation: "reference" }, "joinQueue"],
    [{ joinAccess: { invited: false, canClaim: true } }, "claim"],
  ] as const) {
    const args = { ...privateEvent, ...overrides };
    expect(deriveJoinAction(args).kind).toBe(kind);
    expect(
      deriveRegistrationAction({
        ...args,
        viewer: args.signedIn ? "ready" : "signedOut",
        refundFlag: null,
      }).kind,
    ).toBe(kind);
  }
  for (const [changes, kind] of [
    [{ inviteOnly: true }, "personalInvitationRequired"],
    [{ registrationRequiresApproval: true }, "requestToRegister"],
    [{}, "joinQueue"],
    [{ automaticWaitlist: false }, "full"],
  ] as const) {
    const args = { ...input, tournament: { ...input.tournament, ...changes } };
    expect(deriveJoinAction(args).kind).toBe(kind);
    expect(
      deriveRegistrationAction({ ...args, viewer: "ready", refundFlag: null })
        .kind,
    ).toBe(kind);
  }
  expect(deriveJoinAction({ ...input, badgeGate: "missing" }).kind).toBe(
    "badgeBlocked",
  );
  expect(
    deriveJoinAction({
      ...input,
      spotsLeft: 2,
      tournament: { ...input.tournament, queueBusy: true },
    }),
  ).toMatchObject({ kind: "joinQueue", waiting: true, payable: true });
  expect(
    deriveJoinAction({
      ...input,
      tournament: { ...input.tournament, inviteOnly: true },
      registration: row("pending"),
      order: { purpose: "registration", status: "requires_payment" },
      spotsLeft: 1,
      suspended: false,
    }).kind,
  ).toBe("completePayment");
});

it("offers only withdrawal while the organizer is suspended", () => {
  const order = {
    purpose: "registration",
    status: "awaiting_payment",
  } as const;
  expect(derive("free", { suspended: true })).toEqual({ kind: "closed" });
  expect(
    derive("paid", { suspended: true, registration: row("cancelled") }),
  ).toEqual({ kind: "closed" });
  expect(
    derive("paid", { suspended: true, registration: row("pending"), order }),
  ).toEqual({ kind: "suspended", canWithdraw: true });
  expect(
    derive("free", { suspended: true, registration: row("waitlisted") }),
  ).toEqual({ kind: "waitlisted", canWithdraw: true });
});

describe("a seated first draft", () => {
  const drafted = (
    registration: RegistrationActionInput["registration"],
    lifecycle: "registration" | "completed" | "cancelled" = "registration",
  ) =>
    deriveRegistrationAction({
      tournament: {
        ...tournaments.free,
        format: "draft",
        draftStarted: true,
        lifecycle,
      },
      viewer: "ready",
      refundFlag: null,
      registration,
      order: null,
      badgeGate: null,
      joinAccess: { invited: false, canClaim: false },
      badgeCompsThisEvent: false,
      spotsLeft: 10,
      suspended: false,
    });

  it("closes registration and sends its players to their seats", () => {
    expect(drafted(null).kind).toBe("closed");
    expect(drafted(row("confirmed"))).toMatchObject({
      kind: "registered",
      next: { kind: "openPlayerView" },
    });
  });

  it.each(["completed", "cancelled"] as const)(
    "offers no seats once the event is %s",
    (lifecycle) => {
      expect(drafted(row("confirmed"), lifecycle)).toMatchObject({
        kind: "registered",
        next: { kind: "locked" },
      });
    },
  );
});
