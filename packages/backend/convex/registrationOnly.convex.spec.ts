import { expect, test } from "vitest";
import { api, internal } from "./_generated/api";
import {
  organizerIdentity,
  playerIdentity,
  rawSeed,
  seedOrganizer,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

const { lifecycle, registrations, rounds, publicResults } = api.tournaments;
const paginationOpts = { cursor: null, numItems: 30 };

async function setup() {
  const t = createConvexTest(true);
  const { organizationId } = await seedOrganizer(t);
  const owner = t.withIdentity(organizerIdentity);
  const player = t.withIdentity(playerIdentity(1));
  const basics = {
    organizationId,
    name: "Roster",
    startDate: Date.now(),
    playerCapacity: 12,
  };
  const tournamentId = await owner.mutation(
    lifecycle.createRegistrationEvent,
    basics,
  );
  const event = { tournamentId };
  const { tournament, phases } = await owner.query(
    lifecycle.getTournamentSetup,
    event,
  );
  expect(phases).toEqual([]);
  expect(tournament).toMatchObject({
    lifecycle: "setup",
    format: "registration only",
    decklistRequired: false,
  });
  expect(tournament.conventionId).toBeUndefined();
  const code = { publicCode: tournament.publicCode };
  return { t, owner, player, event, code, basics };
}

test("an empty roster closes without a minimum field", async () => {
  const { owner, event } = await setup();
  await owner.mutation(lifecycle.publishTournament, event);
  await owner.mutation(lifecycle.closeRegistration, event);
  expect(await owner.mutation(registrations.exportRoster, event)).toBe(
    "Row,Display name\r\n",
  );
});
test("standalone publication and closure never start competition or money movement", async () => {
  const { t, owner, player, event, code, basics } = await setup();
  expect(await t.query(lifecycle.getPublicTournament, code)).toBeNull();
  await expect(
    owner.mutation(lifecycle.closeRegistration, event),
  ).rejects.toThrow();
  await expect(
    owner.mutation(registrations.exportRoster, event),
  ).rejects.toThrow();
  await expect(
    player.mutation(registrations.registerSelf, event),
  ).rejects.toThrow();
  await owner.mutation(lifecycle.publishTournament, event);
  expect(await t.query(lifecycle.getPublicTournament, code)).toMatchObject({
    publication: { pairings: false, standings: false },
    convention: null,
    registeredCount: 0,
  });
  for (const change of [
    { format: "modern" as const },
    { decklistRequired: true },
    { entryFeeCents: 1500 },
    { standingsAudience: "registered" as const },
  ]) {
    await expect(
      owner.mutation(lifecycle.updateTournamentSetup, { ...event, ...change }),
    ).rejects.toThrow("registration only");
  }
  await expect(
    owner.mutation(lifecycle.updateTournamentPhases, {
      ...event,
      phases: [
        { phaseOrder: 1, phaseType: "swiss", phaseRoundMode: "dynamic" },
      ],
    }),
  ).rejects.toThrow("registration only");
  await expect(
    owner.mutation(registrations.setCheckInEnabled, {
      ...event,
      enabled: true,
    }),
  ).rejects.toThrow();
  await expect(
    player.mutation(internal.payments.checkout.beginEntryCheckout, event),
  ).rejects.toThrow("no entry fee");
  const registrationId = await player.mutation(
    registrations.registerSelf,
    event,
  );
  expect(
    await player.query(api.tournaments.decklists.getMyDecklist, {
      ...event,
      now: Date.now(),
    }),
  ).toBeNull();
  expect(
    await owner.query(api.tournaments.conduct.session, {
      ...event,
      registrationId,
    }),
  ).toBeNull();
  await expect(
    owner.mutation(api.tournaments.conduct.priorEvents, {
      ...event,
      registrationId,
      paginationOpts: { ...paginationOpts, numItems: 10 },
    }),
  ).rejects.toThrow("registration only");
  await expect(
    owner.mutation(registrations.setFixedTable, {
      registrationId,
      table: 1,
      expectedTable: null,
    }),
  ).rejects.toThrow();
  await expect(owner.mutation(rounds.startTournament, event)).rejects.toThrow(
    "registration only",
  );
  await expect(
    owner.mutation(lifecycle.completeTournament, event),
  ).rejects.toThrow("registration only");
  const active = () =>
    player.query(registrations.listMyTournaments, {
      formats: ["registration only"],
      paginationOpts: { ...paginationOpts, numItems: 10 },
    });
  expect((await active()).page).toHaveLength(1);
  await owner.mutation(lifecycle.closeRegistration, event);
  expect((await active()).page).toEqual([]);
  await expect(
    owner.mutation(lifecycle.closeRegistration, event),
  ).rejects.toThrow();
  await expect(
    owner.mutation(lifecycle.cancelTournament, event),
  ).rejects.toThrow();
  await expect(
    owner.mutation(lifecycle.deleteTournament, event),
  ).rejects.toThrow();
  await expect(
    owner.mutation(registrations.addGuest, { ...event, displayName: "After" }),
  ).rejects.toThrow();
  await expect(
    player.mutation(registrations.cancelMyRegistration, event),
  ).rejects.toThrow();
  await expect(
    t
      .withIdentity(playerIdentity(2))
      .mutation(registrations.registerSelf, event),
  ).rejects.toThrow();
  await expect(
    owner.mutation(registrations.dropRegistration, { registrationId }),
  ).rejects.toThrow();
  expect(
    await player.query(registrations.getMyRegistration, event),
  ).toMatchObject({ entryStatus: "confirmed" });
  await expect(
    player.query(api.tournaments.player.getMyCurrentMatch, event),
  ).rejects.toThrow("registration only");
  expect(await player.query(publicResults.getPublicStandings, code)).toBeNull();
  expect(await player.query(publicResults.getPublicMatches, code)).toBeNull();
  expect(await t.query(lifecycle.getPublicTournament, code)).toMatchObject({
    tournament: { lifecycle: "completed" },
    registeredCount: 1,
  });
  const user = await player.query(api.users.me, {});
  expect(
    (
      await player.query(api.users.getPublicPlayerResults, {
        publicCode: String(user!.publicCode),
        paginationOpts,
      })
    ).page,
  ).toEqual([]);
  await t.run(async (ctx) => {
    for (const table of [
      "tournamentPhases",
      "tournamentRounds",
      "tournamentMatches",
      "roundStandings",
      "paymentOrders",
      "eventPayouts",
      "payoutTransfers",
    ] as const)
      expect(await ctx.db.query(table).first()).toBeNull();
  });
  const ordinary = {
    tournamentId: await owner.mutation(lifecycle.createTournament, {
      ...basics,
      format: "standard",
    }),
  };
  await owner.mutation(lifecycle.publishTournament, ordinary);
  await expect(
    owner.mutation(lifecycle.closeRegistration, ordinary),
  ).rejects.toThrow();
  await expect(
    owner.mutation(registrations.exportRoster, ordinary),
  ).rejects.toThrow();
});

test("private invite, capacity, application decisions and withdrawals survive through close", async () => {
  const { t, owner, player, event, code } = await setup();
  await owner.mutation(lifecycle.updateTournamentVisibility, {
    ...event,
    visibility: "private",
  });
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    registrationRequiresApproval: true,
    playerCapacity: 2,
  });
  await owner.mutation(lifecycle.publishTournament, event);
  expect(await t.query(lifecycle.getPublicTournament, code)).toBeNull();
  await expect(
    player.mutation(registrations.registerSelf, event),
  ).rejects.toThrow();
  const inviteCode = await owner.mutation(
    api.tournaments.invites.createInviteLink,
    event,
  );
  const registrationId = await player.mutation(registrations.registerSelf, {
    ...event,
    inviteCode,
  });
  const close = () => owner.mutation(lifecycle.closeRegistration, event);
  const csv = () => owner.mutation(registrations.exportRoster, event);
  await expect(close()).rejects.toThrow("pending");
  await owner.mutation(registrations.waitlistRegistration, { registrationId });
  await expect(close()).rejects.toThrow("waitlisted");
  expect(await csv()).toBe("Row,Display name\r\n");
  await owner.mutation(registrations.approveRegistration, { registrationId });
  await player.mutation(registrations.cancelMyRegistration, event);
  expect(await csv()).not.toContain("Player 1");
  await player.mutation(registrations.registerSelf, event);
  await owner.mutation(registrations.rejectRegistration, { registrationId });
  await expect(
    player.mutation(registrations.registerSelf, { ...event, inviteCode }),
  ).rejects.toThrow();
  await owner.mutation(registrations.addGuest, {
    ...event,
    displayName: "Guest A",
  });
  await owner.mutation(registrations.enrollPlayer, {
    ...event,
    email: "secret@example.test",
  });
  await expect(
    owner.mutation(registrations.approveRegistration, { registrationId }),
  ).rejects.toThrow();
  await expect(
    owner.mutation(registrations.addGuest, {
      ...event,
      displayName: "Too many",
    }),
  ).rejects.toThrow();
  await close();
  expect(await csv()).toBe(
    'Row,Display name\r\n1,"Guest A"\r\n2,"Name withheld"\r\n',
  );
  const { page } = await owner.query(api.tournaments.auditLog.listAuditEvents, {
    ...event,
    paginationOpts,
  });
  expect(page.map((row) => row.event)).toEqual(
    expect.arrayContaining([
      { type: "registration_closed" },
      { type: "roster_exported", count: 2 },
      { type: "tournament_published" },
    ]),
  );
  expect(page.some((row) => row.event.type === "tournament_completed")).toBe(
    false,
  );
});

test("export projects confirmed display names, escapes CSV and neutralizes spreadsheet formulas", async () => {
  const { owner, event, player } = await setup();
  await owner.mutation(lifecycle.publishTournament, event);
  await player.mutation(registrations.registerSelf, event);
  for (const displayName of [
    'Lee, "Joy"',
    "\t=1+1\r\nnext",
    "+SUM(1,2)",
    "-10",
    "@cmd",
    "\u200b=1",
    "＝1",
    "contact@example.test",
  ]) {
    await owner.mutation(registrations.addGuest, { ...event, displayName });
  }
  const csv = await owner.mutation(registrations.exportRoster, event);
  expect(csv.split("\r\n")).toEqual([
    "Row,Display name",
    '1,"Player 1"',
    '2,"Lee, ""Joy"""',
    `3,"'=1+1  next"`,
    `4,"'+SUM(1,2)"`,
    `5,"'-10"`,
    `6,"'@cmd"`,
    `7,"'\u200b=1"`,
    `8,"'＝1"`,
    '9,"Name withheld"',
    "",
  ]);
});

test("every download and close rechecks active membership and workspace status", async () => {
  const { owner, player, t, basics, event, code } = await setup();
  const { organizationId } = basics;
  const archive = () =>
    owner.mutation(api.organizations.archiveOrganization, {
      organizationId,
      confirmationName: "Test Org",
    });
  await owner.mutation(lifecycle.publishTournament, event);
  await expect(archive()).rejects.toThrow("Close registration");
  await player.mutation(registrations.registerSelf, event);
  await expect(t.mutation(registrations.exportRoster, event)).rejects.toThrow();
  await expect(
    player.mutation(lifecycle.createRegistrationEvent, basics),
  ).rejects.toThrow("Unauthorized");
  await expect(
    player.mutation(registrations.exportRoster, event),
  ).rejects.toThrow("Unauthorized");
  await expect(
    player.mutation(lifecycle.closeRegistration, event),
  ).rejects.toThrow("Unauthorized");
  const user = await player.query(api.users.me, {});
  const id = await rawSeed(
    t,
    "simulate a staff membership and its revocation without invitation delivery",
    (ctx) =>
      ctx.db.insert("organizationMemberships", {
        organizationId,
        userId: user!._id,
        email: playerIdentity(1).email,
        role: "staff",
        status: "active",
        updatedAt: Date.now(),
      }),
  );
  expect(await player.mutation(registrations.exportRoster, event)).toContain(
    "Player 1",
  );
  await rawSeed(t, "simulate deactivation while the roster is open", (ctx) =>
    ctx.db.patch(id, { status: "inactive" }),
  );
  expect(await player.query(lifecycle.getManagedTournament, code)).toBeNull();
  await expect(
    player.mutation(registrations.exportRoster, event),
  ).rejects.toThrow("Unauthorized");
  await owner.mutation(lifecycle.closeRegistration, event);
  await archive();
  await expect(
    owner.mutation(registrations.exportRoster, event),
  ).rejects.toThrow("Organization not found");
  expect(await owner.query(lifecycle.getManagedTournament, code)).toBeNull();
  expect(
    await player.query(registrations.getMyRegistration, event),
  ).toMatchObject({ entryStatus: "confirmed" });
});

test("a different organization cannot manage or attach a private roster", async () => {
  const { player, owner, event, code, basics } = await setup();
  await owner.mutation(lifecycle.updateTournamentVisibility, {
    ...event,
    visibility: "private",
  });
  await owner.mutation(lifecycle.publishTournament, event);
  const { organizationId } = await player.mutation(
    api.organizations.createOrganizerOrganization,
    { name: "Other host" },
  );
  const conventionId = await player.mutation(
    api.conventions.lifecycle.createConvention,
    { ...basics, organizationId, endDate: basics.startDate + 86400000 },
  );
  expect(await player.query(lifecycle.getManagedTournament, code)).toBeNull();
  await expect(
    player.mutation(api.conventions.events.attachTournament, {
      conventionId,
      ...event,
    }),
  ).rejects.toThrow("different organization");
  await expect(
    player.mutation(registrations.enrollPlayer, {
      ...event,
      email: "other@example.test",
    }),
  ).rejects.toThrow("Unauthorized");
  await expect(
    player.mutation(registrations.exportRoster, event),
  ).rejects.toThrow("Unauthorized");
  await expect(
    player.mutation(lifecycle.closeRegistration, event),
  ).rejects.toThrow("Unauthorized");
});

test("no convention attachment, cancellation keeps the roster but ends downloads", async () => {
  const { owner, event, basics } = await setup();
  const conventionId = await owner.mutation(
    api.conventions.lifecycle.createConvention,
    { ...basics, endDate: basics.startDate + 86400000 },
  );
  expect(
    await owner.query(api.conventions.events.listAttachableTournaments, {
      conventionId,
    }),
  ).toEqual([]);
  await expect(
    owner.mutation(api.conventions.events.attachTournament, {
      conventionId,
      ...event,
    }),
  ).rejects.toThrow("standalone");
  await owner.mutation(lifecycle.publishTournament, event);
  await owner.mutation(registrations.addGuest, {
    ...event,
    displayName: "Keep",
  });
  await owner.mutation(lifecycle.cancelTournament, event);
  await expect(
    owner.mutation(registrations.exportRoster, event),
  ).rejects.toThrow();
  expect(
    (
      await owner.query(registrations.listRegistrationPage, {
        ...event,
        paginationOpts,
      })
    ).page,
  ).toHaveLength(1);
});
