/// <reference types="vite/client" />

import type { TestConvex } from "convex-test";
import { afterEach, expect, test, vi } from "vitest";

import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { UserError } from "./model/errors";
import schema from "./schema";
import {
  approveOrganization,
  organizerIdentity,
  rejection,
  playerIdentity,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

const { lifecycle } = api.tournaments;
const conventions = api.conventions.lifecycle;
const AWAITING = /awaiting review.*private/;

type Test = TestConvex<typeof schema>;

async function setup(name = "Main Street Games") {
  const t = createConvexTest();
  const owner = t.withIdentity(organizerIdentity);
  const { organizationId } = await owner.mutation(
    api.organizations.createOrganizerOrganization,
    { name },
  );
  return { t, owner, organizationId };
}

async function expectRefusal(call: Promise<unknown>, message: RegExp) {
  const error = await rejection(call);
  expect(error).toBeInstanceOf(UserError);
  expect((error as UserError).data).toMatch(message);
}

async function pending(t: Test) {
  return await t.query(internal.organizationReviews.listPending, {});
}

async function reject(t: Test, reason: string) {
  const [{ organizationId, requestedAt }] = await pending(t);
  await t.mutation(internal.organizationReviews.reject, {
    organizationId,
    requestedAt,
    reviewer: "Operator",
    reason,
  });
}

function tournament(organizationId: Id<"organizations">) {
  return {
    organizationId,
    name: "Friday Night",
    startDate: Date.now() + 3_600_000,
    playerCapacity: 8,
    format: "standard" as const,
    phases: [
      { phaseOrder: 1, phaseRoundMode: "fixed" as const, phaseTotalRounds: 3 },
    ],
  };
}

function convention(organizationId: Id<"organizations">) {
  const startDate = Date.now() + 86_400_000;
  return {
    organizationId,
    name: "Winter Con",
    startDate,
    endDate: startDate + 86_400_000,
    playerCapacity: 100,
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test("an unreviewed organization can publish a tournament only privately", async () => {
  const { t, owner, organizationId } = await setup();
  const tournamentId = await owner.mutation(
    lifecycle.createTournamentWithPhases,
    tournament(organizationId),
  );
  const event = { tournamentId };

  for (const visibility of ["public", "unlisted"] as const) {
    await owner.mutation(lifecycle.updateTournamentVisibility, {
      ...event,
      visibility,
    });
    await expectRefusal(
      owner.mutation(lifecycle.publishTournament, event),
      AWAITING,
    );
    expect(
      (await owner.query(api.tournaments.rounds.getPairingsBoard, event))
        .nextStep,
    ).toMatchObject({
      kind: "publishTournament",
      ready: false,
      reason: expect.stringMatching(AWAITING),
    });
  }

  await owner.mutation(lifecycle.updateTournamentVisibility, {
    ...event,
    visibility: "private",
  });
  await owner.mutation(lifecycle.publishTournament, event);

  // Publishing privately must not be a way around the check.
  for (const visibility of ["public", "unlisted"] as const)
    await expectRefusal(
      owner.mutation(lifecycle.updateTournamentVisibility, {
        ...event,
        visibility,
      }),
      AWAITING,
    );

  await approveOrganization(t, organizationId);
  await owner.mutation(lifecycle.updateTournamentVisibility, {
    ...event,
    visibility: "public",
  });
  const page = await t.query(lifecycle.listPublic, {
    now: Date.now(),
    view: "upcoming",
    paginationOpts: { numItems: 10, cursor: null },
  });
  expect(page.page.map((row) => row.organizationName)).toEqual([
    "Main Street Games",
  ]);
});

test("conventions follow the same publishing rule", async () => {
  const { t, owner, organizationId } = await setup();
  const conventionId = await owner.mutation(
    conventions.createConvention,
    convention(organizationId),
  );
  await expectRefusal(
    owner.mutation(conventions.publishConvention, { conventionId }),
    AWAITING,
  );
  await owner.mutation(conventions.updateConventionVisibility, {
    conventionId,
    visibility: "private",
  });
  await owner.mutation(conventions.publishConvention, { conventionId });
  await expectRefusal(
    owner.mutation(conventions.updateConventionVisibility, {
      conventionId,
      visibility: "unlisted",
    }),
    AWAITING,
  );
  await approveOrganization(t, organizationId);
  await owner.mutation(conventions.updateConventionVisibility, {
    conventionId,
    visibility: "unlisted",
  });
});

test("cancelling an unpublished draft does not reveal it", async () => {
  const { t, owner, organizationId } = await setup();
  const cancelled = async () => {
    const tournamentId = await owner.mutation(
      lifecycle.createTournamentWithPhases,
      tournament(organizationId),
    );
    const conventionId = await owner.mutation(
      conventions.createConvention,
      convention(organizationId),
    );
    const inviteCode = await owner.mutation(
      api.tournaments.invites.createInviteLink,
      { tournamentId },
    );
    await owner.mutation(lifecycle.cancelTournament, { tournamentId });
    await owner.mutation(conventions.cancelConvention, { conventionId });
    return await t.run(async (ctx) => ({
      inviteCode,
      tournament: (await ctx.db.get("tournaments", tournamentId))!.publicCode,
      convention: (await ctx.db.get("conventions", conventionId))!.publicCode,
    }));
  };
  const visible = async (codes: Awaited<ReturnType<typeof cancelled>>) => [
    (await t.query(lifecycle.getPublicTournament, {
      publicCode: codes.tournament,
      inviteCode: codes.inviteCode,
    })) !== null,
    (await t.query(conventions.getPublicConvention, {
      publicCode: codes.convention,
    })) !== null,
  ];
  const codes = await cancelled();
  const row = await t.run((ctx) =>
    ctx.db
      .query("tournaments")
      .withIndex("by_publicCode", (q) => q.eq("publicCode", codes.tournament))
      .unique(),
  );
  for (const create of ["createInviteLink", "regenerateInviteLink"] as const)
    await expectRefusal(
      owner.mutation(api.tournaments.invites[create], {
        tournamentId: row!._id,
      }),
      /cancelled/,
    );
  expect(await visible(codes)).toEqual([false, false]);
  await approveOrganization(t, organizationId);
  expect(await visible(codes)).toEqual([false, false]);
  // An approved organization's cancelled events stay readable, as before.
  expect(await visible(await cancelled())).toEqual([true, true]);
});

test("an auto-started test event is not visible to strangers before approval", async () => {
  const { t, owner, organizationId } = await setup();
  const start = async () => {
    const tournamentId = await owner.mutation(
      api.tournaments.testing.createTestTournament,
      { organizationId, autoStart: true },
    );
    const { publicCode } = (await t.run((ctx) =>
      ctx.db.get("tournaments", tournamentId),
    ))!;
    return await t.query(lifecycle.getPublicTournament, { publicCode });
  };
  expect(await start()).toBeNull();
  await approveOrganization(t, organizationId);
  expect(await start()).toMatchObject({ organizerReviewed: true });
});

test("a rejected organization cannot start a test event", async () => {
  // Rewinding a started event would open registration without publishing.
  const { t, owner, organizationId } = await setup();
  await reject(t, "Not allowed.");
  const create = (autoStart: boolean) =>
    owner.mutation(api.tournaments.testing.createTestTournament, {
      organizationId,
      autoStart,
    });
  await expectRefusal(create(true), /name was not approved/);
  await create(false);
});

test("a request withdrawn and replaced in the same millisecond is a new one", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const { t, owner, organizationId } = await setup();
  const rename = (name: string) =>
    owner.mutation(api.organizations.updateProfile, { organizationId, name });
  const requests = [...(await pending(t))];
  await rename("Main Street Cards");
  requests.push(...(await pending(t)));
  await approveOrganization(t, organizationId);
  for (const name of ["Second", "Main Street Cards", "Third"]) {
    await rename(name);
    requests.push(...(await pending(t)));
  }
  expect(requests.map((request) => request.name)).toEqual([
    "Main Street Games",
    "Main Street Cards",
    "Second",
    "Third",
  ]);
  expect(new Set(requests.map((request) => request.requestedAt)).size).toBe(4);
});

test("invitations and Stripe onboarding wait for approval", async () => {
  vi.useFakeTimers();
  vi.stubEnv("INVITATION_MAIL_MODE", "capture");
  vi.stubEnv("WEB_APP_ORIGIN", "https://app.example.test");
  const { t, owner, organizationId } = await setup();
  const tournamentId = await owner.mutation(
    lifecycle.createTournamentWithPhases,
    tournament(organizationId),
  );
  await owner.mutation(lifecycle.updateTournamentVisibility, {
    tournamentId,
    visibility: "private",
  });
  await owner.mutation(lifecycle.publishTournament, { tournamentId });
  const invitePlayer = () =>
    owner.mutation(api.personalInvitations.send, {
      tournamentId,
      email: "player@example.test",
    });
  const invite = () =>
    owner.mutation(api.organizations.inviteMember, {
      organizationId,
      email: "staff@example.test",
      role: "staff",
    });
  const onboard = () =>
    owner.mutation(internal.payments.connect.beginStripeOnboarding, {
      organizationId,
      country: "us",
    });
  await expectRefusal(invite(), /approved before you can send invitations/);
  const canSend = () =>
    owner.query(api.personalInvitations.canSend, { tournamentId });
  expect(await canSend()).toBe(false);
  await expectRefusal(
    invitePlayer(),
    /approved before you can send invitations/,
  );
  await expectRefusal(onboard(), /approved before you can connect Stripe/);
  await approveOrganization(t, organizationId);
  await invite();
  expect(await canSend()).toBe(true);
  await invitePlayer();
  await onboard();
});

test("players see an unreviewed label, and never a rejected name", async () => {
  const { t, owner, organizationId } = await setup();
  const tournamentId = await owner.mutation(
    lifecycle.createTournamentWithPhases,
    tournament(organizationId),
  );
  await owner.mutation(lifecycle.updateTournamentVisibility, {
    tournamentId,
    visibility: "private",
  });
  await owner.mutation(lifecycle.publishTournament, { tournamentId });
  const inviteCode = await owner.mutation(
    api.tournaments.invites.createInviteLink,
    { tournamentId },
  );
  const { publicCode } = (await t.run((ctx) =>
    ctx.db.get("tournaments", tournamentId),
  ))!;
  const player = t.withIdentity(playerIdentity(1));
  await player.mutation(api.tournaments.registrations.registerSelf, {
    tournamentId,
    inviteCode,
  });
  // The event page and the player's own event list must agree.
  const view = async () => {
    const { page } = await player.query(
      api.tournaments.registrations.listMyTournaments,
      { paginationOpts: { numItems: 10, cursor: null } },
    );
    const event = (await t.query(lifecycle.getPublicTournament, {
      publicCode,
      inviteCode,
    }))!;
    const { organizationName, organizerReviewed } = event;
    expect(page).toMatchObject([{ organizationName, organizerReviewed }]);
    return { organizationName, organizerReviewed };
  };
  expect(await view()).toEqual({
    organizationName: "Main Street Games",
    organizerReviewed: false,
  });

  await reject(t, "This name belongs to another store.");
  expect(await view()).toMatchObject({
    organizationName: null,
    organizerReviewed: false,
  });

  // The organizer can ask again, for example after proving the name is
  // theirs. The operator sees what was rejected before.
  await owner.mutation(api.organizations.updateProfile, {
    organizationId,
    name: "Main Street Games",
  });
  expect(await pending(t)).toMatchObject([
    {
      name: "Main Street Games",
      lastRejection: {
        name: "Main Street Games",
        reason: "This name belongs to another store.",
      },
    },
  ]);
  expect(await view()).toMatchObject({ organizationName: null });

  // A new name stays hidden too, and private publishing stays closed.
  await owner.mutation(api.organizations.updateProfile, {
    organizationId,
    name: "Side Street Games",
  });
  expect(await view()).toMatchObject({ organizationName: null });
  const next = await owner.mutation(lifecycle.createTournamentWithPhases, {
    ...tournament(organizationId),
    name: "Second",
  });
  await owner.mutation(lifecycle.updateTournamentVisibility, {
    tournamentId: next,
    visibility: "private",
  });
  await expectRefusal(
    owner.mutation(lifecycle.publishTournament, { tournamentId: next }),
    /name must be approved/,
  );

  await approveOrganization(t, organizationId);
  expect(await view()).toMatchObject({
    organizationName: "Side Street Games",
    organizerReviewed: true,
  });
});

test("a rename of an approved organization waits for its own approval", async () => {
  const { t, owner, organizationId } = await setup();
  const rename = (name: string) =>
    owner.mutation(api.organizations.updateProfile, { organizationId, name });
  const read = async () =>
    (await owner.query(api.organizations.getById, { organizationId }))
      .organization;
  await approveOrganization(t, organizationId);

  await rename("Wizards of the Coast");
  expect(await read()).toMatchObject({
    name: "Main Street Games",
    slug: "main-street-games",
    pendingName: "Wizards of the Coast",
    reviewStatus: "approved",
  });
  expect(await pending(t)).toMatchObject([
    { name: "Wizards of the Coast", approvedName: "Main Street Games" },
  ]);

  await reject(t, "You do not represent this company.");
  const rejected = await read();
  expect(rejected).toMatchObject({
    name: "Main Street Games",
    reviewStatus: "approved",
    reviewNote: "You do not represent this company.",
  });
  expect(rejected.pendingName).toBeUndefined();

  // Saving the approved name dismisses the rejection.
  await rename("Main Street Games");
  expect((await read()).reviewNote).toBeUndefined();

  // It also withdraws a request.
  await rename("Main Street Cards");
  await rename("Main Street Games");
  expect(await pending(t)).toEqual([]);

  await rename("Main Street Cards");
  await approveOrganization(t, organizationId);
  expect(await read()).toMatchObject({
    name: "Main Street Cards",
    slug: "main-street-cards",
  });

  expect(
    await t.run((ctx) =>
      ctx.db
        .query("organizationReviews")
        .withIndex("by_organizationId", (q) =>
          q.eq("organizationId", organizationId),
        )
        .take(10),
    ),
  ).toMatchObject([
    { name: "Main Street Games", decision: "approved", reviewer: "Operator" },
    {
      name: "Wizards of the Coast",
      decision: "rejected",
      reason: "You do not represent this company.",
    },
    { name: "Main Street Cards", decision: "approved" },
  ]);
});

test("a decision cannot land on a name changed after the operator read it", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-01-01T12:00:00Z"));
  const { t, owner, organizationId } = await setup();
  const [request] = await pending(t);
  vi.setSystemTime(new Date("2027-01-01T12:01:00Z"));
  await owner.mutation(api.organizations.updateProfile, {
    organizationId,
    name: "Something Else",
  });
  const args = {
    organizationId,
    requestedAt: request.requestedAt,
    reviewer: "Operator",
  };
  await expect(
    t.mutation(internal.organizationReviews.approve, args),
  ).rejects.toThrow("This request has changed");

  const [current] = await pending(t);
  await expect(
    t.mutation(internal.organizationReviews.reject, {
      ...args,
      requestedAt: current.requestedAt,
      reason: " ",
    }),
  ).rejects.toThrow("Enter a reason");
  await expect(
    t.mutation(internal.organizationReviews.approve, {
      ...args,
      requestedAt: current.requestedAt,
      reviewer: " ",
    }),
  ).rejects.toThrow("reviewer");
  expect(await pending(t)).toHaveLength(1);
});

test("archiving removes the organization from the review queue", async () => {
  const { t, owner, organizationId } = await setup();
  await owner.mutation(api.organizations.archiveOrganization, {
    organizationId,
    confirmationName: "Main Street Games",
  });
  expect(await pending(t)).toEqual([]);
});

test("a new name emails the operator, quoted and without copying it into arguments", async () => {
  vi.useFakeTimers();
  vi.stubEnv("ORGANIZATION_REVIEW_EMAIL", "operator@example.test");
  vi.stubEnv("RESEND_API_KEY", "test-key");
  vi.stubEnv("INVITATION_MAIL_FROM", "Events <events@example.test>");
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 409 }))
    .mockResolvedValue(Response.json({ id: "email" }));
  vi.stubGlobal("fetch", send);

  const { t, organizationId } = await setup(
    "Shop\nOrganization created by: nobody",
  );
  await t.finishAllScheduledFunctions(vi.runAllTimers);

  expect(send).toHaveBeenCalledTimes(2);
  const [first, second] = send.mock.calls.map(([, init]) => init!);
  expect(new Headers(first.headers).get("Idempotency-Key")).toBe(
    new Headers(second.headers).get("Idempotency-Key"),
  );
  const body = JSON.parse(String(second.body)) as {
    to: string[];
    text: string;
  };
  expect(body.to).toEqual(["operator@example.test"]);
  expect(body.text).toContain('"Shop\\nOrganization created by: nobody"');
  expect(body.text).toContain(
    `Organization created by: ${organizerIdentity.email}`,
  );
  const [request] = await pending(t);
  expect(body.text.split("\n").at(-1)).toBe(
    JSON.stringify({ organizationId, requestedAt: request.requestedAt }),
  );
});

test("a request decided before the email goes out sends nothing", async () => {
  vi.useFakeTimers();
  vi.stubEnv("ORGANIZATION_REVIEW_EMAIL", "operator@example.test");
  vi.stubEnv("RESEND_API_KEY", "test-key");
  vi.stubEnv("INVITATION_MAIL_FROM", "events@example.test");
  const send = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", send);
  const { t, organizationId } = await setup();
  await approveOrganization(t, organizationId);
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(send).not.toHaveBeenCalled();
});
