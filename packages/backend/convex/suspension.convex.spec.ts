/// <reference types="vite/client" />

// Suspending and reinstating an organization (model/suspension.ts,
// docs/organization-review.md). The money paths are covered beside the
// payment gateways: paymentsCheckout and paymentsPayouts.
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, internal } from "./_generated/api";
import { UserError } from "./model/errors";
import {
  cancelBadgeAsPlayer,
  cancelRegistrationAsPlayer,
  organizerIdentity,
  playerIdentity,
  rawSeed,
  rejection,
  seedOrganizer,
  specPublicCode,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

const { lifecycle, registrations, invites, eventStaff } = api.tournaments;
const conventions = api.conventions;
const reviews = internal.organizationReviews;
const paginationOpts = { cursor: null, numItems: 10 };
const REASON = "This name belongs to another company.";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

async function setup() {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const settle = () => t.finishAllScheduledFunctions(vi.runAllTimers);
  return {
    t,
    organizationId,
    owner: t.withIdentity(organizerIdentity),
    settle,
    suspend: async (reason = REASON) => {
      await t.mutation(reviews.suspend, {
        organizationId,
        reviewer: "Operator",
        reason,
      });
      await settle();
    },
    reinstate: async () => {
      await t.mutation(reviews.reinstate, {
        organizationId,
        reviewer: "Operator",
      });
      await settle();
    },
  };
}

type Setup = Awaited<ReturnType<typeof setup>>;

async function openTournament({ t, owner, organizationId }: Setup) {
  const tournamentId = await owner.mutation(
    lifecycle.createTournamentWithPhases,
    {
      organizationId,
      name: "Friday Night",
      startDate: Date.now() + 3_600_000,
      playerCapacity: 8,
      format: "standard",
      phases: [{ phaseOrder: 1, phaseRoundMode: "fixed", phaseTotalRounds: 3 }],
    },
  );
  await owner.mutation(lifecycle.publishTournament, { tournamentId });
  const inviteCode = await owner.mutation(invites.createInviteLink, {
    tournamentId,
  });
  const { publicCode } = (await t.run((ctx) =>
    ctx.db.get("tournaments", tournamentId),
  ))!;
  return { tournamentId, inviteCode, publicCode };
}

async function openConvention({ t, owner, organizationId }: Setup) {
  const startDate = Date.now() + 86_400_000;
  const conventionId = await owner.mutation(
    conventions.lifecycle.createConvention,
    {
      organizationId,
      name: "Winter Con",
      startDate,
      endDate: startDate + 86_400_000,
      playerCapacity: 100,
    },
  );
  await owner.mutation(conventions.lifecycle.publishConvention, {
    conventionId,
  });
  const inviteCode = await owner.mutation(
    conventions.invites.createInviteLink,
    { conventionId },
  );
  const { publicCode } = (await t.run((ctx) =>
    ctx.db.get("conventions", conventionId),
  ))!;
  return { conventionId, inviteCode, publicCode };
}

test("suspension closes management and tells the members why", async () => {
  const context = await setup();
  const { owner, organizationId, suspend, reinstate } = context;
  const { tournamentId } = await openTournament(context);
  const mine = () => owner.query(api.organizations.listMine, {});
  const suspended = () => owner.query(api.organizations.listSuspended, {});
  const manage = [
    () => owner.query(api.organizations.getById, { organizationId }),
    () =>
      owner.mutation(api.organizations.updateProfile, {
        organizationId,
        name: "Another Name",
      }),
    () =>
      owner.mutation(lifecycle.createTournament, {
        organizationId,
        name: "Second",
        startDate: Date.now(),
        playerCapacity: 8,
        format: "modern",
      }),
    () => owner.mutation(lifecycle.cancelTournament, { tournamentId }),
  ];
  expect(await suspended()).toEqual([]);

  await suspend();
  expect(await mine()).toEqual([]);
  expect(await suspended()).toEqual([{ name: "Test Org", reason: REASON }]);
  for (const call of manage) {
    const error = await rejection(call());
    expect(error).toBeInstanceOf(UserError);
    expect((error as UserError).data).toBe("This organization is suspended.");
  }

  await reinstate();
  expect(await mine()).toHaveLength(1);
  expect(await suspended()).toEqual([]);
  await manage[0]();
});

test("a suspended organization's tournament is hidden from everyone but its entrants", async () => {
  const context = await setup();
  const { t, owner, suspend, reinstate } = context;
  const event = await openTournament(context);
  const { tournamentId, inviteCode, publicCode } = event;
  const entrant = t.withIdentity(playerIdentity(1));
  const stranger = t.withIdentity(playerIdentity(2));
  await stranger.mutation(api.users.upsertMe, {});
  await entrant.mutation(registrations.registerSelf, { tournamentId });
  const listed = async () =>
    (
      await t.query(lifecycle.listPublic, {
        now: Date.now(),
        view: "upcoming",
        paginationOpts,
      })
    ).page.map(({ name }) => name);
  const open = (client: typeof entrant) =>
    client.query(lifecycle.getPublicTournament, { publicCode, inviteCode });
  const resolve = (code: string) =>
    stranger.query(invites.resolveJoinCode, { code });
  expect(await listed()).toEqual(["Friday Night"]);
  expect(await open(stranger)).not.toBeNull();
  expect(await resolve(publicCode)).not.toBeNull();
  expect(await resolve(inviteCode)).not.toBeNull();

  await suspend();
  expect(await listed()).toEqual([]);
  expect(await open(stranger)).toBeNull();
  expect(await open(owner)).toBeNull();
  expect(await resolve(publicCode)).toBeNull();
  expect(await resolve(inviteCode)).toBeNull();
  await expect(
    stranger.mutation(registrations.registerSelf, { tournamentId, inviteCode }),
  ).rejects.toThrow("not open for registration");

  const hidden = { organizationName: null, suspended: true };
  expect(await open(entrant)).toMatchObject(hidden);
  expect(
    (await entrant.query(registrations.listMyTournaments, { paginationOpts }))
      .page,
  ).toMatchObject([hidden]);
  await cancelRegistrationAsPlayer(entrant, tournamentId);
  expect(
    await entrant.query(registrations.getMyRegistration, { tournamentId }),
  ).toMatchObject({ entryStatus: "cancelled" });

  await reinstate();
  expect(await listed()).toEqual(["Friday Night"]);
  expect(await open(stranger)).toMatchObject({
    organizationName: "Test Org",
    suspended: false,
  });
  await stranger.mutation(registrations.registerSelf, { tournamentId });
});

test("a suspended organization's convention sells no badges, and holders can still withdraw", async () => {
  const context = await setup();
  const { t, owner, suspend, reinstate } = context;
  const { conventionId, inviteCode, publicCode } =
    await openConvention(context);
  const holder = t.withIdentity(playerIdentity(1));
  const stranger = t.withIdentity(playerIdentity(2));
  await stranger.mutation(api.users.upsertMe, {});
  const [{ ticketTypeId }] = await t.query(
    conventions.ticketTypes.listPublicTicketTypes,
    { conventionId, now: Date.now() },
  );
  const register = (client: typeof holder) =>
    client.mutation(conventions.registrations.registerSelfForConvention, {
      conventionId,
      ticketTypeId,
      inviteCode,
    });
  const listed = async () =>
    (
      await t.query(conventions.lifecycle.listPublic, {
        now: Date.now(),
        view: "upcoming",
        paginationOpts,
      })
    ).page.map(({ name }) => name);
  const open = (client: typeof holder) =>
    client.query(conventions.lifecycle.getPublicConvention, {
      publicCode,
      inviteCode,
    });
  await register(holder);
  expect(await listed()).toEqual(["Winter Con"]);
  expect(await open(stranger)).not.toBeNull();

  await suspend();
  expect(await listed()).toEqual([]);
  expect(await open(stranger)).toBeNull();
  expect(await open(owner)).toBeNull();
  expect(await open(holder)).toMatchObject({
    organizationName: null,
    suspended: true,
  });
  expect(
    await holder.query(conventions.ticketTypes.listPublicTicketTypes, {
      conventionId,
      now: Date.now(),
    }),
  ).toMatchObject([{ onSale: false }]);
  await expect(register(stranger)).rejects.toThrow();
  await cancelBadgeAsPlayer(holder, conventionId);
  expect(
    await holder.query(conventions.registrations.getMyBadge, { conventionId }),
  ).toMatchObject({ entryStatus: "cancelled" });

  await reinstate();
  expect(await listed()).toEqual(["Winter Con"]);
  await register(stranger);
});

test("a staff invitation outlives a suspension", async () => {
  vi.stubEnv("INVITATION_MAIL_MODE", "capture");
  vi.stubEnv("WEB_APP_ORIGIN", "https://app.example.test");
  const { t, owner, organizationId, suspend, reinstate } = await setup();
  await owner.mutation(api.organizations.inviteMember, {
    organizationId,
    email: playerIdentity(1).email,
    role: "staff",
  });
  const invitee = t.withIdentity({ ...playerIdentity(1), emailVerified: true });
  const signIn = async () => {
    await invitee.mutation(api.users.upsertMe, {});
    return await invitee.query(api.organizations.listMine, {});
  };
  await suspend();
  expect(await signIn()).toEqual([]);
  await reinstate();
  expect(await signIn()).toMatchObject([{ membership: { role: "staff" } }]);
});

test("visiting staff lose a suspended event and get it back", async () => {
  const context = await setup();
  const { t, owner, suspend, reinstate } = context;
  const { tournamentId } = await openTournament(context);
  const judge = t.withIdentity(playerIdentity(10));
  await judge.mutation(api.users.upsertMe, {});
  await owner.mutation(eventStaff.assign, {
    tournamentId,
    code: await judge.mutation(eventStaff.issueCode, {}),
    role: "judge",
  });
  const {
    page: [{ link }],
  } = await judge.query(eventStaff.mine, { paginationOpts });
  const board = () => judge.query(eventStaff.board, { link });
  expect(await board()).toMatchObject({ role: "judge" });
  await suspend();
  expect(await board()).toBeNull();
  await reinstate();
  expect(await board()).toMatchObject({ role: "judge" });
});

test("every event is swept, and overlapping decisions settle on the last one", async () => {
  const context = await setup();
  const { t, organizationId, settle, suspend } = context;
  const { tournamentId } = await openTournament(context);
  await openConvention(context);
  await rawSeed(
    t,
    "more events than one sweep batch, too many to create through the app",
    async (ctx) => {
      const { _id, _creationTime, ...event } = (await ctx.db.get(
        "tournaments",
        tournamentId,
      ))!;
      for (let n = 0; n < 130; n += 1)
        await ctx.db.insert("tournaments", {
          ...event,
          publicCode: specPublicCode(n),
        });
    },
  );
  const marks = () =>
    t.run(async (ctx) => {
      const rows = [
        ...(await ctx.db.query("tournaments").collect()),
        ...(await ctx.db.query("conventions").collect()),
      ];
      return rows.filter(({ suspended }) => suspended).length;
    });
  await suspend();
  expect(await marks()).toBe(132);

  // The rest of neither sweep has run when the next decision lands.
  const decision = { organizationId, reviewer: "Operator" };
  await t.mutation(reviews.reinstate, decision);
  await t.mutation(reviews.suspend, { ...decision, reason: REASON });
  await settle();
  expect(await marks()).toBe(132);
  await t.mutation(reviews.reinstate, decision);
  await t.mutation(reviews.suspend, { ...decision, reason: REASON });
  await t.mutation(reviews.reinstate, decision);
  await settle();
  expect(await marks()).toBe(0);
});

test("each decision needs a name and reason, and is kept", async () => {
  const { t, organizationId, suspend, reinstate } = await setup();
  await expect(reinstate()).rejects.toThrow("not suspended");
  await expect(suspend("  ")).rejects.toThrow("Enter a reason");
  await expect(
    t.mutation(reviews.suspend, {
      organizationId,
      reviewer: " ",
      reason: REASON,
    }),
  ).rejects.toThrow("Enter the reviewer's name");
  await suspend();
  await reinstate();
  expect(
    await t.run((ctx) => ctx.db.query("organizationReviews").collect()),
  ).toMatchObject([
    { decision: "suspended", reviewer: "Operator", reason: REASON },
    { decision: "reinstated", reviewer: "Operator", name: "Test Org" },
  ]);
});
