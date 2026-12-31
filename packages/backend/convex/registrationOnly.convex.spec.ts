import { isEmailShaped } from "@paper-pairings/shared/player-name";
import { expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import {
  organizerDrop,
  organizerIdentity,
  matchForPlayer,
  registerPlayers,
  playerIdentity,
  rawSeed,
  seedOrganizer,
  playerStandings,
  storeEmailName,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

const { lifecycle, registrations, rounds, publicResults } = api.tournaments;
const paginationOpts = { cursor: null, numItems: 30 };

const requiredFields = {
  publisher: "required",
  eligibility: "required",
} as const;

async function expectNoCompetitionOrPayments(
  t: ReturnType<typeof createConvexTest>,
) {
  await t.run(async (ctx) => {
    for (const table of [
      "tournamentPhases",
      "tournamentRounds",
      "tournamentMatches",
      "roundStandings",
      "tournamentDecklists",
      "eventStaff",
      "paymentOrders",
      "paymentRefunds",
      "eventPayouts",
      "payoutTransfers",
    ] as const)
      expect(await ctx.db.query(table).first(), table).toBeNull();
  });
}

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

test("unpublished rosters stay private until publication and can be deleted", async () => {
  const { t, owner, event, code, basics } = await setup();
  await expect(
    owner.mutation(lifecycle.cancelTournament, event),
  ).rejects.toThrow("unpublished");
  expect(await t.query(lifecycle.getPublicTournament, code)).toBeNull();
  await expect(
    owner.mutation(api.organizations.archiveOrganization, {
      organizationId: basics.organizationId,
      confirmationName: "Test Org",
    }),
  ).rejects.toThrow("Delete the unpublished draft");
  await owner.mutation(lifecycle.deleteTournament, event);
  expect(await t.query(lifecycle.getPublicTournament, code)).toBeNull();
});

test("default rosters reject stale signups and withdrawals across a replacement seat", async () => {
  const { t, owner, player, event } = await setup();
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    registrationFields: { expected: null, next: requiredFields },
  });
  await owner.mutation(lifecycle.publishTournament, event);
  const apply = {
    ...event,
    answers: { publisherId: "SYN-FIRST", eligible: true },
  };
  const registrationId = await player.mutation(
    registrations.registerSelf,
    apply,
  );
  const revision = async () =>
    (await player.query(registrations.getMyRegistration, event))!
      .admissionRevision;
  const first = { ...event, expectedRevision: await revision() };
  await player.mutation(registrations.cancelMyRegistration, first);
  const staleRestore = { registrationId, answers: apply.answers };
  await expect(
    player.mutation(registrations.registerSelf, apply),
  ).rejects.toThrow("changed");
  expect(
    await t.run((ctx) => ctx.db.query("registrationAnswers").first()),
  ).toBeNull();
  const answers = { publisherId: "SYN-SECOND", eligible: true };
  expect(
    await player.mutation(registrations.registerSelf, {
      ...event,
      answers,
      expectedRevision: await revision(),
    }),
  ).toBe(registrationId);
  await expect(
    player.mutation(registrations.cancelMyRegistration, first),
  ).rejects.toThrow("changed");
  expect(
    await player.query(api.tournaments.registrationFields.mine, {
      registrationId,
    }),
  ).toMatchObject({ answers, shared: false });
  expect(await owner.mutation(registrations.exportRoster, event)).toBe(
    'Row,Display name\r\n1,"Player 1"\r\n',
  );
  await player.mutation(registrations.cancelMyRegistration, {
    ...event,
    expectedRevision: await revision(),
  });
  await expect(
    owner.mutation(registrations.reinstateRegistration, staleRestore),
  ).rejects.toThrow("registration only");
  expect(await owner.mutation(registrations.exportRoster, event)).toBe(
    "Row,Display name\r\n",
  );
  expect(
    await t.run((ctx) => ctx.db.query("registrationAnswers").first()),
  ).toBeNull();
});

test.each([false, true])(
  "an unseen cancelled guest entry can be refiled once (collision elsewhere: %s)",
  async (collision) => {
    const { t, owner, event, basics } = await setup();
    const identity = { ...playerIdentity(1), emailVerified: true };
    const player = t.withIdentity(identity);
    const email = identity.email;
    if (collision) {
      // Another event holds entries for both the account and its new email.
      const other = {
        tournamentId: await owner.mutation(lifecycle.createRegistrationEvent, {
          ...basics,
          name: "Other roster",
        }),
      };
      await owner.mutation(lifecycle.publishTournament, other);
      await t
        .withIdentity({ ...identity, email: "old@example.test" })
        .mutation(registrations.registerSelf, other);
      await owner.mutation(registrations.enrollPlayer, { ...other, email });
    }
    await owner.mutation(lifecycle.publishTournament, event);
    const registrationId = await owner.mutation(registrations.enrollPlayer, {
      ...event,
      email,
    });
    await organizerDrop(owner, registrationId);
    if (collision) await player.mutation(api.users.upsertMe, {});
    const mine = () => player.query(registrations.getMyRegistration, event);
    expect(await mine()).toBeNull();
    await expect(
      player.mutation(registrations.registerSelf, {
        ...event,
        claimOnly: true,
      }),
    ).rejects.toThrow("no longer available to claim");
    await expect(
      player.mutation(registrations.registerSelf, {
        ...event,
        expectedRevision: "unrelated",
      }),
    ).rejects.toThrow("changed");
    expect(await player.mutation(registrations.registerSelf, event)).toBe(
      registrationId,
    );
    const entry = await mine();
    expect(entry?.entryStatus).toBe("confirmed");
    await player.mutation(registrations.cancelMyRegistration, {
      ...event,
      expectedRevision: entry!.admissionRevision,
    });
    await expect(
      player.mutation(registrations.registerSelf, event),
    ).rejects.toThrow("changed");
    expect(await owner.mutation(registrations.exportRoster, event)).toBe(
      "Row,Display name\r\n",
    );
    await expectNoCompetitionOrPayments(t);
  },
);

test("staff re-enrollment reviews each withdrawal before reusing the seat and filing fresh answers", async () => {
  const { t, owner, player, event } = await setup();
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    registrationFields: { expected: null, next: requiredFields },
  });
  await owner.mutation(lifecycle.publishTournament, event);
  const email = playerIdentity(1).email;
  const original = {
    ...event,
    email,
    answers: { publisherId: "SYN-OLD", eligible: true },
  };
  const registrationId = await owner.mutation(
    registrations.enrollPlayer,
    original,
  );
  await player.mutation(registrations.registerSelf, {
    ...event,
    claimOnly: true,
  });
  const withdraw = async () => {
    const current = await player.query(registrations.getMyRegistration, event);
    await player.mutation(registrations.cancelMyRegistration, {
      ...event,
      expectedRevision: current!.admissionRevision,
    });
    const {
      page: [row],
    } = await owner.query(registrations.listRegistrationPage, {
      ...event,
      paginationOpts,
    });
    expect(row.registration.entryStatus).toBe("cancelled");
    expect(row.canReenrollByEmail).toBe(true);
    return row.registration.admissionRevision;
  };
  const first = await withdraw();
  await expect(
    owner.mutation(registrations.enrollPlayer, original),
  ).rejects.toThrow("Re-enroll by email");
  const answers = { publisherId: "SYN-NEW", eligible: true };
  const reviewed = { ...original, answers, expectedRevision: first };
  await expect(
    owner.mutation(registrations.enrollPlayer, {
      ...reviewed,
      email: "someone-else@example.test",
    }),
  ).rejects.toThrow("email does not match");
  expect(
    await t.run((ctx) => ctx.db.query("registrationAnswers").first()),
  ).toBeNull();
  expect(await owner.mutation(registrations.enrollPlayer, reviewed)).toBe(
    registrationId,
  );
  expect(
    await player.query(api.tournaments.registrationFields.mine, {
      registrationId,
    }),
  ).toMatchObject({
    answers,
    shared: false,
  });
  await withdraw();
  await expect(
    owner.mutation(registrations.enrollPlayer, reviewed),
  ).rejects.toThrow("changed");
  const imports = api.tournaments.entrantImport;
  const input = {
    ...event,
    csv: `name,email,eligibility,publisher_id\n,${email},yes,SYN-CSV`,
  };
  const { token } = await owner.query(imports.preview, input);
  expect(await owner.mutation(imports.confirm, { ...input, token })).toBe(1);
  await withdraw();
  await expect(
    owner.mutation(imports.confirm, { ...input, token }),
  ).rejects.toThrow("changed");
  const guest = await owner.mutation(registrations.addGuest, {
    ...event,
    displayName: "Walk-up",
    answers,
  });
  await organizerDrop(owner, guest);
  const roster = () =>
    owner.query(registrations.listRegistrationPage, {
      ...event,
      paginationOpts,
    });
  const nameOnly = (await roster()).page.find(
    (row) => row.registration._id === guest,
  );
  expect(nameOnly).toBeDefined();
  expect(nameOnly?.canReenrollByEmail).toBeUndefined();
  await owner.mutation(lifecycle.closeRegistration, {
    ...event,
    expectedCount: 0,
  });
  expect((await roster()).page.some((row) => row.canReenrollByEmail)).toBe(
    false,
  );
  await expect(
    owner.mutation(registrations.enrollPlayer, reviewed),
  ).rejects.toThrow("not open");
  expect(await owner.mutation(registrations.exportRoster, event)).toBe(
    "Row,Display name\r\n",
  );
  expect(
    await t.run((ctx) => ctx.db.query("registrationAnswers").first()),
  ).toBeNull();
  await expectNoCompetitionOrPayments(t);
});

test("an old staff enrollment cannot recreate erased answers after Claim and an email change", async () => {
  const { t, owner, event } = await setup();
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    registrationFields: { expected: null, next: requiredFields },
  });
  await owner.mutation(lifecycle.publishTournament, event);
  const identity = { ...playerIdentity(1), emailVerified: true };
  const player = t.withIdentity(identity);
  const original = {
    ...event,
    email: identity.email,
    answers: { publisherId: "SYN-ERASED", eligible: true },
  };
  const registrationId = await owner.mutation(
    registrations.enrollPlayer,
    original,
  );
  const claim = { ...event, claimOnly: true };
  expect(await player.mutation(registrations.registerSelf, claim)).toBe(
    registrationId,
  );
  await player.mutation(registrations.cancelMyRegistration, {
    ...event,
    expectedRevision: (await player.query(
      registrations.getMyRegistration,
      event,
    ))!.admissionRevision,
  });
  const email = "current@example.test";
  const moved = t.withIdentity({ ...identity, email });
  await moved.mutation(api.users.upsertMe, {});
  const changedAddress = await owner.query(
    api.tournaments.entrantImport.preview,
    {
      ...event,
      csv: `name,email,eligibility,publisher_id\n,${email},yes,SYN-NEW`,
    },
  );
  expect(changedAddress.rows[0]).toMatchObject({
    status: "error",
    detail: expect.stringContaining("Review it individually"),
  });
  await expect(
    owner.mutation(registrations.enrollPlayer, original),
  ).rejects.toThrow("previously");
  const next = t.withIdentity({
    ...playerIdentity(2),
    email: identity.email,
    emailVerified: true,
  });
  await next.mutation(api.users.upsertMe, {});
  await expect(
    owner.mutation(registrations.enrollPlayer, {
      ...original,
      email: identity.email.toUpperCase(),
    }),
  ).rejects.toThrow("previously");
  await expect(
    next.mutation(registrations.registerSelf, claim),
  ).rejects.toThrow("no longer available");
  const preview = await owner.query(api.tournaments.entrantImport.preview, {
    ...event,
    csv: `name,email,eligibility,publisher_id\n,${identity.email},yes,SYN-ERASED`,
  });
  expect(preview.rows[0].status).toBe("duplicate");
  expect(
    await t.run((ctx) => ctx.db.query("registrationAnswers").first()),
  ).toBeNull();
  expect(await owner.mutation(registrations.exportRoster, event)).toBe(
    "Row,Display name\r\n",
  );
  const { page } = await owner.query(registrations.listRegistrationPage, {
    ...event,
    paginationOpts,
  });
  expect(page).toHaveLength(1);
  expect(page[0].registration).not.toHaveProperty("csvEmailKey");
  const answers = { publisherId: "SYN-FRESH", eligible: true };
  expect(
    await owner.mutation(registrations.enrollPlayer, {
      ...event,
      email,
      answers,
      expectedRevision: page[0].registration.admissionRevision,
    }),
  ).toBe(registrationId);
  expect(
    await moved.query(api.tournaments.registrationFields.mine, {
      registrationId,
    }),
  ).toMatchObject({
    answers,
    shared: false,
  });
  expect(
    await next.query(api.tournaments.registrationFields.mine, {
      registrationId,
    }),
  ).toBeNull();
  await expect(
    owner.mutation(registrations.enrollPlayer, original),
  ).rejects.toThrow("previously");

  // A generic form for the second address also lacks a revision. A later
  // change of address must not turn that form into a new Guest either.
  await moved.mutation(registrations.cancelMyRegistration, {
    ...event,
    expectedRevision: (await moved.query(
      registrations.getMyRegistration,
      event,
    ))!.admissionRevision,
  });
  await t
    .withIdentity({ ...identity, email: "third@example.test" })
    .mutation(api.users.upsertMe, {});
  const reassigned = t.withIdentity({
    ...playerIdentity(3),
    email,
    emailVerified: true,
  });
  await reassigned.mutation(api.users.upsertMe, {});
  await expect(
    owner.mutation(registrations.enrollPlayer, { ...event, email, answers }),
  ).rejects.toThrow("previously");
  await expect(
    reassigned.mutation(registrations.registerSelf, claim),
  ).rejects.toThrow("no longer available");
  const repeat = await owner.query(api.tournaments.entrantImport.preview, {
    ...event,
    csv: `name,email,eligibility,publisher_id\n,${email},yes,SYN-FRESH`,
  });
  expect(repeat.rows[0].status).toBe("duplicate");
  expect(
    await t.run((ctx) => ctx.db.query("registrationAnswers").first()),
  ).toBeNull();
  expect(await owner.mutation(registrations.exportRoster, event)).toBe(
    "Row,Display name\r\n",
  );
  const markers = () =>
    t.run((ctx) => ctx.db.query("rosterEnrollmentEmails").take(3));
  expect(await markers()).toHaveLength(2);
  await owner.mutation(lifecycle.closeRegistration, {
    ...event,
    expectedCount: 0,
  });
  await t.mutation(internal.tournaments.lifecycle.archiveEntries, event);
  expect(await markers()).toEqual([]);
});

test("an ambiguous cached email hides re-enrollment until the address is resolved", async () => {
  const { t, owner, player, event } = await setup();
  await owner.mutation(lifecycle.publishTournament, event);
  await player.mutation(registrations.registerSelf, event);
  await player.mutation(registrations.cancelMyRegistration, {
    ...event,
    expectedRevision: (await player.query(
      registrations.getMyRegistration,
      event,
    ))!.admissionRevision,
  });
  const action = async () =>
    (
      await owner.query(registrations.listRegistrationPage, {
        ...event,
        paginationOpts,
      })
    ).page[0].canReenrollByEmail;
  expect(await action()).toBe(true);
  const other = await t
    .withIdentity(playerIdentity(2))
    .mutation(api.users.upsertMe, {});
  await t.run((ctx) =>
    ctx.db.patch("users", other, { email: playerIdentity(1).email }),
  );
  expect(await action()).toBeUndefined();
  await t.run((ctx) =>
    ctx.db.patch("users", other, { email: playerIdentity(2).email }),
  );
  expect(await action()).toBe(true);
});

test("roster download bursts are bounded without blocking closure or growing Activity on refusal", async () => {
  vi.useFakeTimers();
  try {
    const { owner, event } = await setup();
    await owner.mutation(lifecycle.publishTournament, event);
    const download = () => owner.mutation(registrations.exportRoster, event);
    for (let i = 0; i < 20; i++) await download();
    await expect(download()).rejects.toMatchObject({
      data: { kind: "RateLimited", name: "exportRoster" },
    });
    const { page } = await owner.query(
      api.tournaments.auditLog.listAuditEvents,
      {
        ...event,
        paginationOpts,
      },
    );
    expect(
      page.filter((row) => row.event.type === "roster_exported"),
    ).toHaveLength(20);
    await owner.mutation(lifecycle.closeRegistration, {
      ...event,
      expectedCount: 0,
    });
    vi.setSystemTime(Date.now() + 61_000);
    expect(await download()).toBe("Row,Display name\r\n");
  } finally {
    vi.useRealTimers();
  }
});

test("an unseen guest rejection still bars self-registration", async () => {
  const { t, owner, player, event } = await setup();
  await owner.mutation(lifecycle.publishTournament, event);
  const registrationId = await owner.mutation(registrations.enrollPlayer, {
    ...event,
    email: playerIdentity(1).email,
  });
  const seat = await t.run((ctx) =>
    ctx.db.get("tournamentRegistrations", registrationId),
  );
  await owner.mutation(registrations.rejectRegistration, {
    registrationId,
    expectedRevision: seat!.admissionRevision,
  });
  await expect(
    player.mutation(registrations.registerSelf, event),
  ).rejects.toThrow("Your registration was declined");
  expect(await owner.mutation(registrations.exportRoster, event)).toBe(
    "Row,Display name\r\n",
  );
});

test("an empty roster closes without a minimum field", async () => {
  const { owner, event } = await setup();
  await owner.mutation(lifecycle.publishTournament, event);
  await owner.mutation(lifecycle.closeRegistration, {
    ...event,
    expectedCount: 0,
  });
  expect(await owner.mutation(registrations.exportRoster, event)).toBe(
    "Row,Display name\r\n",
  );
});
test("standalone publication and closure never start competition or money movement", async () => {
  const { t, owner, player, event, code, basics } = await setup();
  expect(await t.query(lifecycle.getPublicTournament, code)).toBeNull();
  await expect(
    owner.mutation(lifecycle.closeRegistration, { ...event, expectedCount: 0 }),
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
    { reviewStandings: true },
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
  await expect(owner.query(registrations.getAttendance, event)).rejects.toThrow(
    "registration only",
  );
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
  await owner.mutation(lifecycle.closeRegistration, {
    ...event,
    expectedCount: 1,
  });
  expect((await active()).page).toEqual([]);
  await expect(
    owner.mutation(lifecycle.closeRegistration, { ...event, expectedCount: 1 }),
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
    player.mutation(registrations.cancelMyRegistration, {
      ...event,
      expectedRevision: (await player.query(
        registrations.getMyRegistration,
        event,
      ))!.admissionRevision,
    }),
  ).rejects.toThrow();
  await expect(
    t
      .withIdentity(playerIdentity(2))
      .mutation(registrations.registerSelf, event),
  ).rejects.toThrow();
  await expect(
    owner.mutation(registrations.dropRegistration, {
      registrationId,
      expectedDropToken: "closed",
    }),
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
  await expectNoCompetitionOrPayments(t);
  const ordinary = {
    tournamentId: await owner.mutation(lifecycle.createTournament, {
      ...basics,
      format: "standard",
    }),
  };
  await owner.mutation(lifecycle.publishTournament, ordinary);
  await expect(
    owner.mutation(lifecycle.closeRegistration, {
      ...ordinary,
      expectedCount: 0,
    }),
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
  const close = (expectedCount = 0) =>
    owner.mutation(lifecycle.closeRegistration, { ...event, expectedCount });
  const csv = () => owner.mutation(registrations.exportRoster, event);
  await expect(close()).rejects.toThrow("pending");
  const current = async () => ({
    registrationId,
    expectedRevision: (await player.query(
      registrations.getMyRegistration,
      event,
    ))!.admissionRevision,
  });
  const firstApplication = await current();
  await owner.mutation(registrations.waitlistRegistration, firstApplication);
  await expect(close()).rejects.toThrow("waitlisted");
  expect(await csv()).toBe("Row,Display name\r\n");
  const waiting = await current();
  await owner.mutation(registrations.approveRegistration, waiting);
  await expect(
    owner.mutation(registrations.rejectRegistration, waiting),
  ).rejects.toThrow("changed");
  await player.mutation(registrations.cancelMyRegistration, {
    ...event,
    expectedRevision: (await current()).expectedRevision,
  });
  expect(await csv()).not.toContain("Player 1");
  await player.mutation(registrations.registerSelf, {
    ...event,
    expectedRevision: (await current()).expectedRevision,
  });
  await expect(
    owner.mutation(registrations.approveRegistration, firstApplication),
  ).rejects.toThrow("changed");
  await expect(close()).rejects.toThrow("pending");
  expect(await csv()).toBe("Row,Display name\r\n");
  await owner.mutation(registrations.rejectRegistration, await current());
  await expect(
    player.mutation(registrations.registerSelf, {
      ...event,
      inviteCode,
      expectedRevision: (await current()).expectedRevision,
    }),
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
    owner.mutation(registrations.approveRegistration, await current()),
  ).rejects.toThrow();
  await expect(
    owner.mutation(registrations.addGuest, {
      ...event,
      displayName: "Too many",
    }),
  ).rejects.toThrow();
  await expect(close()).rejects.toThrow("count changed");
  await close(2);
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
  const { owner, event, player, t } = await setup();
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
    "Ka\u202eia",
    "\u200b\u200d",
    "زین\u200cالعابدین 👨\u200d👩\u200d👧",
  ]) {
    const add = (name: string) =>
      owner.mutation(registrations.addGuest, { ...event, displayName: name });
    if (isEmailShaped(displayName)) {
      await expect(add(displayName)).rejects.toThrow("instead of an email");
      await storeEmailName(t, await add("Contact"), displayName);
    } else await add(displayName);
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
    `7,"'=1"`,
    `8,"'＝1"`,
    '9,"Name withheld"',
    '10,"Kaia"',
    '11,"Name withheld"',
    '12,"زین\u200cالعابدین 👨\u200d👩\u200d👧"',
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
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    registrationFields: { expected: null, next: requiredFields },
  });
  await owner.mutation(lifecycle.publishTournament, event);
  await expect(archive()).rejects.toThrow("Close registration");
  const answers = { publisherId: "SYN-PRIVATE", eligible: true };
  const registrationId = await player.mutation(registrations.registerSelf, {
    ...event,
    answers,
  });
  const privacy = api.tournaments.registrationFields;
  const mine = await player.query(privacy.mine, { registrationId });
  await player.mutation(privacy.decide, {
    registrationId,
    answerId: mine!.answerId,
    revision: mine!.revision,
    decision: "share",
  });
  await expect(t.mutation(registrations.exportRoster, event)).rejects.toThrow();
  await expect(
    player.mutation(lifecycle.createRegistrationEvent, basics),
  ).rejects.toThrow("Unauthorized");
  await expect(
    player.mutation(registrations.exportRoster, event),
  ).rejects.toThrow("Unauthorized");
  await expect(
    player.mutation(lifecycle.closeRegistration, {
      ...event,
      expectedCount: 1,
    }),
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
  expect(await owner.query(privacy.shared, { registrationId })).toEqual(
    answers,
  );
  expect(await player.query(privacy.shared, { registrationId })).toBeNull();
  expect(await player.mutation(registrations.exportRoster, event)).toBe(
    'Row,Display name\r\n1,"Player 1"\r\n',
  );
  await rawSeed(t, "simulate deactivation while the roster is open", (ctx) =>
    ctx.db.patch("organizationMemberships", id, { status: "inactive" }),
  );
  expect(await player.query(lifecycle.getManagedTournament, code)).toBeNull();
  await expect(
    player.mutation(lifecycle.closeRegistration, {
      ...event,
      expectedCount: 1,
    }),
  ).rejects.toThrow("Unauthorized");
  await expect(
    player.mutation(registrations.exportRoster, event),
  ).rejects.toThrow("Unauthorized");
  expect(await player.query(privacy.mine, { registrationId })).toMatchObject({
    answers,
  });
  await owner.mutation(lifecycle.closeRegistration, {
    ...event,
    expectedCount: 1,
  });
  expect(await owner.query(privacy.shared, { registrationId })).toBeNull();
  await expect(
    player.mutation(registrations.exportRoster, event),
  ).rejects.toThrow("Unauthorized");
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
    player.mutation(lifecycle.closeRegistration, {
      ...event,
      expectedCount: 0,
    }),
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

test("a cancellation needs a fresh review and cannot remove a replacement entry or a closed seat", async () => {
  const { owner, player, event } = await setup();
  await owner.mutation(lifecycle.publishTournament, event);
  const registrationId = await player.mutation(
    registrations.registerSelf,
    event,
  );
  const review = async () => {
    const {
      page: [row],
    } = await owner.query(registrations.listRegistrationPage, {
      ...event,
      paginationOpts: { ...paginationOpts, numItems: 10 },
    });
    expect(row).toMatchObject({
      dropEffect: "cancel",
      dropWouldConcede: false,
      canSetFixedTable: false,
      disqualifyEffect: null,
    });
    const args = { registrationId, expectedDropToken: row.dropToken! };
    await expect(
      owner.mutation(registrations.dropRegistration, args),
    ).rejects.toThrow("Review");
    const result = await owner.query(
      registrations.getDropCancellationReview,
      args,
    );
    expect(result?.refundCount).toBe(0);
    return { registrationId, expectedDropToken: result!.dropToken };
  };
  const first = await review();
  await owner.mutation(registrations.dropRegistration, first);
  expect(await owner.mutation(registrations.exportRoster, event)).toBe(
    "Row,Display name\r\n",
  );
  expect(
    await player.mutation(registrations.registerSelf, {
      ...event,
      expectedRevision: (await player.query(
        registrations.getMyRegistration,
        event,
      ))!.admissionRevision,
    }),
  ).toBe(registrationId);
  await expect(
    owner.mutation(registrations.dropRegistration, first),
  ).rejects.toThrow("Review");
  const second = await review();
  await owner.mutation(lifecycle.closeRegistration, {
    ...event,
    expectedCount: 1,
  });
  await expect(
    owner.mutation(registrations.dropRegistration, second),
  ).rejects.toThrow("no longer");
  expect(await owner.mutation(registrations.exportRoster, event)).toContain(
    "Player 1",
  );
});

test("copying a closed list keeps scheduling and admission settings only", async () => {
  const { owner, player, event, code, t } = await setup();
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    registrationRequiresApproval: true,
  });
  await owner.mutation(lifecycle.updateTournamentVisibility, {
    ...event,
    visibility: "private",
  });
  await owner.mutation(lifecycle.updateTournamentDetails, {
    ...event,
    detailsMarkdown: "Original only",
  });
  await owner.mutation(lifecycle.publishTournament, event);
  const inviteCode = await owner.mutation(
    api.tournaments.invites.createInviteLink,
    event,
  );
  await owner.mutation(registrations.addGuest, {
    ...event,
    displayName: "Original Guest",
  });
  await owner.mutation(lifecycle.closeRegistration, {
    ...event,
    expectedCount: 1,
  });
  const source = await owner.query(lifecycle.previewTournamentCopy, event);
  expect(source.format).toBe("registration only");
  expect(source.startingTable).toBeUndefined();
  const args = {
    ...event,
    revision: source.revision,
    date: "2031-05-24",
    decklistDeadline: null,
    refundDeadline: null,
  };
  for (const field of ["decklistDeadline", "refundDeadline"]) {
    await expect(
      owner.mutation(lifecycle.cloneTournament, {
        ...args,
        [field]: "2031-05-23T12:00:00.000",
      }),
    ).rejects.toThrow("Registration-only");
  }
  const { tournamentId, publicCode } = await owner.mutation(
    lifecycle.cloneTournament,
    args,
  );
  const copy = { tournamentId };
  expect(publicCode).not.toBe(code.publicCode);
  const { phases, tournament } = await owner.query(
    lifecycle.getTournamentSetup,
    copy,
  );
  expect(phases).toEqual([]);
  expect(tournament).toMatchObject({
    name: "Roster",
    format: "registration only",
    lifecycle: "setup",
    visibility: "private",
    registrationRequiresApproval: true,
    playerCapacity: 12,
    confirmedRegistrationCount: 0,
    decklistRequired: false,
    isTestEvent: false,
    autoPublishPairings: false,
  });
  const draft = await t.run((ctx) => ctx.db.get("tournaments", tournamentId));
  for (const key of [
    "conventionId",
    "detailsMarkdown",
    "entryFeeCents",
    "decklistDeadline",
    "refundDeadline",
    "checkInEnabled",
    "startingTable",
    "pairingsAudience",
    "standingsAudience",
    "decklistPublication",
    "reminderMinutes",
  ])
    expect(draft).not.toHaveProperty(key);
  expect(
    (
      await owner.query(api.tournaments.auditLog.listAuditEvents, {
        ...copy,
        paginationOpts,
      })
    ).page,
  ).toEqual([]);
  expect(
    await owner.query(api.tournaments.invites.getInviteLink, copy),
  ).toBeNull();
  await owner.mutation(lifecycle.publishTournament, copy);
  await expect(
    player.mutation(registrations.registerSelf, { ...copy, inviteCode }),
  ).rejects.toThrow();
  expect(await owner.mutation(registrations.exportRoster, copy)).toBe(
    "Row,Display name\r\n",
  );
  expect(await owner.mutation(registrations.exportRoster, event)).toContain(
    "Original Guest",
  );
  await expect(owner.mutation(rounds.startTournament, copy)).rejects.toThrow(
    "registration only",
  );
  await owner.mutation(lifecycle.closeRegistration, {
    ...copy,
    expectedCount: 0,
  });
  await t.mutation(internal.payments.payouts.startPayoutSweep, copy);
  expect(
    await owner.query(api.payments.payouts.getTournamentPayout, copy),
  ).toBeNull();
  await expectNoCompetitionOrPayments(t);
});

test("no visiting staff assignment or competition access, even with a stale staff link", async () => {
  const { owner, player, event, t, code, basics } = await setup();
  const staff = api.tournaments.eventStaff;
  const visitor = t.withIdentity(playerIdentity(22));
  const userId = await visitor.mutation(api.users.upsertMe, {});
  const staffCode = await visitor.mutation(staff.issueCode, {});
  expect(await owner.query(staff.manage, event)).toBeNull();
  await owner.mutation(lifecycle.publishTournament, event);
  for (const role of ["judge", "scorekeeper", "coverage"] as const)
    await expect(
      owner.mutation(staff.assign, { ...event, code: staffCode, role }),
    ).rejects.toThrow("Unauthorized");
  const link = "stale-staff-link";
  await rawSeed(
    t,
    "An obsolete assignment must not authorize reads or edits",
    (ctx) =>
      ctx.db.insert("eventStaff", {
        ...event,
        userId,
        link,
        role: "scorekeeper",
      }),
  );
  expect(await visitor.query(staff.board, { link })).toBeNull();
  expect((await visitor.query(staff.mine, { paginationOpts })).page).toEqual(
    [],
  );
  await expect(
    visitor.mutation(registrations.exportRoster, event),
  ).rejects.toThrow("Unauthorized");
  await expect(
    visitor.query(lifecycle.previewTournamentCopy, event),
  ).rejects.toThrow("Unauthorized");
  const { revision } = await owner.query(
    lifecycle.previewTournamentCopy,
    event,
  );
  const copy = await owner.mutation(lifecycle.cloneTournament, {
    ...event,
    revision,
    date: "2031-05-24",
    decklistDeadline: null,
    refundDeadline: null,
  });
  expect(
    await t.run((ctx) =>
      ctx.db
        .query("eventStaff")
        .withIndex("by_tournamentId_and_userId", (q) =>
          q.eq("tournamentId", copy.tournamentId),
        )
        .first(),
    ),
  ).toBeNull();
  const registrationId = await player.mutation(
    registrations.registerSelf,
    event,
  );
  const decks = api.tournaments.decklists;
  const picker = { destinationId: registrationId, now: Date.now() };
  expect(
    (
      await player.query(decks.listMyPreviousDecklists, {
        ...picker,
        paginationOpts: { ...paginationOpts, numItems: 10 },
      })
    ).page,
  ).toEqual([]);
  expect(
    await player.query(decks.getMyPreviousDecklist, {
      ...picker,
      sourceId: registrationId,
    }),
  ).toBeNull();
  await expect(
    player.mutation(decks.submitMyDecklist, {
      ...event,
      expectedRevision: 0,
      maindeck: [],
      sideboard: [],
    }),
  ).rejects.toThrow("registration only");
  await expect(owner.query(decks.listMissingDecklists, event)).rejects.toThrow(
    "registration only",
  );
  await expect(
    owner.query(decks.listDecklistsForReview, {
      ...event,
      now: Date.now(),
      paginationOpts,
    }),
  ).rejects.toThrow("registration only");
  await expect(
    owner.query(decks.getDecklistForRegistration, {
      registrationId,
      now: Date.now(),
    }),
  ).rejects.toThrow("registration only");
  await expect(playerStandings(player, event)).rejects.toThrow(
    "registration only",
  );
  await expect(
    player.query(api.tournaments.player.getMyStanding, event),
  ).rejects.toThrow("registration only");
  await expect(owner.query(rounds.getCurrentRound, event)).rejects.toThrow(
    "registration only",
  );
  await expect(owner.query(rounds.getPairingsBoard, event)).rejects.toThrow(
    "registration only",
  );
  await expect(owner.mutation(rounds.generateNextRound, event)).rejects.toThrow(
    "registration only",
  );
  await expect(
    owner.mutation(lifecycle.updatePairingsAutoPublish, {
      ...event,
      autoPublishPairings: true,
    }),
  ).rejects.toThrow("registration only");
  // Use a real match id from a different, competitive event. A stale roster
  // grant cannot authorize a score, a deck read or a printable pairing sheet.
  const tournamentId = await owner.mutation(lifecycle.createTournament, {
    ...basics,
    format: "standard",
  });
  await owner.mutation(lifecycle.publishTournament, { tournamentId });
  const ids = await registerPlayers(t, tournamentId, 2);
  const roundId = await owner.mutation(rounds.startTournament, {
    tournamentId,
  });
  const match = await matchForPlayer(t, tournamentId, 1, ids[0]);
  await expect(
    visitor.mutation(staff.recordScore, {
      link,
      matchId: match._id,
      expected: "old",
      first: 2,
      second: 0,
      draws: 0,
    }),
  ).rejects.toThrow("Unauthorized");
  expect(
    await visitor.query(api.tournaments.player.getOpponentDecklist, {
      matchId: match._id,
      token: "old",
    }),
  ).toBeNull();
  expect(
    await owner.query(rounds.getRoundPrint, {
      ...event,
      roundId,
      kind: "pairings",
      requestKey: "stale",
    }),
  ).toBeNull();
  await owner.mutation(lifecycle.closeRegistration, {
    ...event,
    expectedCount: 1,
  });
  for (const expectedToken of [undefined, "stale"]) {
    expect(
      await owner.query(rounds.getStandingsCsv, {
        ...event,
        roundId,
        scope: "final",
        requestKey: "foreign-round",
        expectedToken,
      }),
    ).toBeNull();
  }
  expect(
    await player.query(publicResults.listPublicDecklists, code),
  ).toBeNull();
  expect(
    await player.query(publicResults.getPublicDecklist, {
      ...code,
      code: "ABC123",
    }),
  ).toBeNull();
});

test("CSV enrollment confirms a standalone roster and never exports contact information or import keys", async () => {
  const { t, owner, player, event } = await setup();
  const imports = api.tournaments.entrantImport;
  const csv = [
    "name,email",
    '"Lee, ""Jo""",jo@example.test',
    ",awaiting@example.test",
    "=1+1,",
    "Same address,jo@example.test",
  ].join("\r\n");
  const input = { ...event, csv };
  await expect(owner.query(imports.preview, input)).rejects.toThrow("closed");
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    playerCapacity: 3,
    registrationRequiresApproval: true,
  });
  await owner.mutation(lifecycle.publishTournament, event);
  const preview = await owner.query(imports.preview, input);
  expect(preview).toMatchObject({
    late: null,
    checkIn: false,
    seatsRemaining: 3,
  });
  expect(preview.rows.map((row) => row.status)).toEqual([
    "ready",
    "ready",
    "ready",
    "duplicate",
  ]);
  const reviewed = { ...input, token: preview.token };
  await player.mutation(api.users.upsertMe, {});
  await expect(player.query(imports.preview, input)).rejects.toThrow(
    "Unauthorized",
  );
  await expect(player.mutation(imports.confirm, reviewed)).rejects.toThrow(
    "Unauthorized",
  );
  await expect(
    owner.mutation(imports.confirm, {
      ...reviewed,
      csv: csv.replace("Jo", "Mo"),
    }),
  ).rejects.toThrow("changed");
  expect(await owner.mutation(imports.confirm, reviewed)).toBe(3);
  const extra = { ...event, csv: "name,email\nExtra," };
  const overflow = await owner.query(imports.preview, extra);
  expect(overflow.rows[0].status).toBe("error");
  await expect(
    owner.mutation(imports.confirm, { ...extra, token: overflow.token }),
  ).rejects.toThrow("Fix errors");
  const expected = [
    "Row,Display name",
    '1,"Lee, ""Jo"""',
    '2,"Name withheld"',
    `3,"'=1+1"`,
    "",
  ].join("\r\n");
  const download = () => owner.mutation(registrations.exportRoster, event);
  expect(await download()).toBe(expected);
  const { page } = await owner.query(registrations.listRegistrationPage, {
    ...event,
    paginationOpts: { ...paginationOpts, numItems: 10 },
  });
  expect(page).toHaveLength(3);
  for (const row of page) {
    expect(row).toMatchObject({
      registration: { entryStatus: "confirmed" },
      canSetFixedTable: false,
      dropEffect: "cancel",
    });
    expect(row.registration).not.toHaveProperty("csvEmailKey");
  }
  await owner.mutation(lifecycle.closeRegistration, {
    ...event,
    expectedCount: 3,
  });
  await expect(
    owner.mutation(registrations.setFixedTable, {
      registrationId: page[0].registration._id,
      table: 101,
      expectedTable: null,
    }),
  ).rejects.toThrow("registration only");
  expect(await download()).toBe(expected);
  await expect(
    player.mutation(registrations.exportRoster, event),
  ).rejects.toThrow("Unauthorized");
  await expectNoCompetitionOrPayments(t);
});

test.each(["close", "cancel"] as const)(
  "a prior CSV review cannot write after %s and no starting table can be assigned",
  async (end) => {
    const { t, owner, event } = await setup();
    const imports = api.tournaments.entrantImport;
    const input = {
      ...event,
      csv: "name,email\nWill not import,ignored@example.test",
    };
    const setTable = () =>
      owner.mutation(lifecycle.setStartingTable, {
        ...event,
        table: 101,
        expectedTable: null,
      });
    await expect(setTable()).rejects.toThrow("registration only");
    await owner.mutation(lifecycle.publishTournament, event);
    await expect(setTable()).rejects.toThrow("registration only");
    const { token } = await owner.query(imports.preview, input);
    if (end === "close")
      await owner.mutation(lifecycle.closeRegistration, {
        ...event,
        expectedCount: 0,
      });
    else await owner.mutation(lifecycle.cancelTournament, event);
    await expect(owner.query(imports.preview, input)).rejects.toThrow("closed");
    await expect(
      owner.mutation(imports.confirm, { ...input, token }),
    ).rejects.toThrow("closed");
    await expect(setTable()).rejects.toThrow("registration only");
    const { tournament } = await owner.query(
      lifecycle.getTournamentSetup,
      event,
    );
    expect(tournament.confirmedRegistrationCount).toBe(0);
    expect(tournament.startingTable).toBeUndefined();
    expect(
      await t.run((ctx) => ctx.db.query("tournamentRegistrations").first()),
    ).toBeNull();
    expect(
      await t.run((ctx) => ctx.db.query("participants").first()),
    ).toBeNull();
  },
);

test("required CSV answers stay private through Claim, explicit sharing, download and closure", async () => {
  const { t, owner, event, code } = await setup();
  const player = t.withIdentity({ ...playerIdentity(1), emailVerified: true });
  const second = t.withIdentity({ ...playerIdentity(2), emailVerified: true });
  const { entrantImport, registrationFields: privacy } = api.tournaments;
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    playerCapacity: 2,
    registrationFields: { expected: null, next: requiredFields },
  });
  await owner.mutation(lifecycle.publishTournament, event);
  await expect(
    player.mutation(registrations.registerSelf, event),
  ).rejects.toThrow("publisher ID");
  await expect(
    owner.mutation(registrations.addGuest, {
      ...event,
      displayName: "Incomplete",
    }),
  ).rejects.toThrow("publisher ID");
  const file = {
    ...event,
    csv: "name,email,eligibility,publisher_id\r\nAlias,player1@example.test,yes,SYN-SECRET\r\n,player2@example.test,yes,SYN-SECOND",
  };
  const preview = await owner.query(entrantImport.preview, file);
  expect(preview.columns).toEqual(["eligibility", "publisher_id"]);
  expect(JSON.stringify(preview)).not.toContain("SYN-");
  expect(
    await owner.mutation(entrantImport.confirm, {
      ...file,
      token: preview.token,
    }),
  ).toBe(2);
  const csv = () => owner.mutation(registrations.exportRoster, event);
  const imported = 'Row,Display name\r\n1,"Alias"\r\n2,"Name withheld"\r\n';
  expect(await csv()).toBe(imported);
  // The Claim below replaces the imported name with the account's.
  const names = imported.replace("Alias", "Player 1");
  expect(
    (await player.query(lifecycle.getPublicTournament, code))?.joinAccess
      .canClaim,
  ).toBe(true);
  const claim = { ...event, claimOnly: true };
  const target = {
    registrationId: await player.mutation(registrations.registerSelf, claim),
  };
  const mine = await player.query(privacy.mine, target);
  const filingToken = await owner.query(privacy.removable, target);
  expect(filingToken).toBeTruthy();
  expect(mine).toMatchObject({
    shared: false,
    answers: { publisherId: "SYN-SECRET", eligible: true },
  });
  expect(await owner.query(privacy.shared, target)).toBeNull();
  const consent = {
    ...target,
    answerId: mine!.answerId,
    revision: mine!.revision,
  };
  await player.mutation(privacy.decide, { ...consent, decision: "share" });
  expect(await owner.query(privacy.shared, target)).toEqual(mine!.answers);
  expect(await csv()).toBe(names);
  const surfaces = [
    await player.query(lifecycle.getPublicTournament, code),
    await owner.query(registrations.listRegistrationPage, {
      ...event,
      paginationOpts: { cursor: null, numItems: 10 },
    }),
    await t.run((ctx) => ctx.db.query("tournamentAuditEvents").take(30)),
  ];
  expect(JSON.stringify(surfaces)).not.toMatch(
    /SYN-|publisherId|eligible"|answerId|staffFilingToken/,
  );
  await player.mutation(privacy.decide, {
    ...consent,
    revision: 1,
    decision: "withdraw",
  });
  await expect(
    player.mutation(privacy.decide, { ...consent, decision: "share" }),
  ).rejects.toThrow("changed");
  // A retry from the pre-Claim form cannot overwrite the filing or renew consent.
  expect(
    await player.mutation(registrations.registerSelf, {
      ...event,
      answers: { publisherId: "SYN-STALE", eligible: true },
    }),
  ).toBe(target.registrationId);
  expect(await player.query(privacy.mine, target)).toEqual({
    ...mine,
    revision: 2,
    shared: false,
  });
  expect(await owner.query(privacy.shared, target)).toBeNull();
  expect(await csv()).toBe(names);
  await owner.mutation(lifecycle.closeRegistration, {
    ...event,
    expectedCount: 2,
  });
  await expect(
    player.mutation(privacy.decide, {
      ...consent,
      revision: 2,
      decision: "share",
    }),
  ).rejects.toThrow("changed");
  expect(await owner.query(privacy.shared, target)).toBeNull();
  expect(await player.query(privacy.mine, target)).toBeNull();
  expect(await owner.query(privacy.removable, target)).toBeNull();
  await expect(
    owner.mutation(privacy.removeStaffAnswers, {
      ...target,
      token: filingToken!,
    }),
  ).rejects.toThrow("no longer available");
  expect(
    (await second.query(lifecycle.getPublicTournament, code))?.joinAccess
      .canClaim,
  ).toBe(true);
  const registrationId = await second.mutation(registrations.registerSelf, {
    ...claim,
    personalInvitation: "expired-link-from-before-closure",
  });
  expect(await second.query(privacy.mine, { registrationId })).toBeNull();
  expect(await csv()).toBe(names.replace("Name withheld", "Player 2"));
  await expectNoCompetitionOrPayments(t);
  await t.mutation(internal.tournaments.lifecycle.archiveEntries, event);
  expect(
    (
      await t.run((ctx) =>
        ctx.db.get("tournamentRegistrations", target.registrationId),
      )
    )?.staffFilingToken,
  ).toBeUndefined();
  expect(
    await t.run((ctx) => ctx.db.query("registrationAnswers").first()),
  ).toBeNull();
});

test("staff cannot bypass waiting players and a delayed promotion retires tickets after cancellation", async () => {
  vi.useFakeTimers();
  try {
    const { t, owner, player, event } = await setup();
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      automaticWaitlist: true,
      playerCapacity: 2,
      registrationFields: { expected: null, next: requiredFields },
    });
    await owner.mutation(lifecycle.publishTournament, event);
    const account = (n: number) => t.withIdentity(playerIdentity(n));
    const entry = (n: number) =>
      account(n).query(registrations.getMyRegistration, event);
    for (const n of [1, 2, 3, 4])
      await account(n).mutation(registrations.registerSelf, {
        ...event,
        answers: { publisherId: "SYN-" + n, eligible: true },
      });
    const waiting = [(await entry(3))!, (await entry(4))!];
    expect(waiting.map((row) => row.waitlistTicket)).toEqual([1, 2]);
    await player.mutation(registrations.cancelMyRegistration, {
      ...event,
      expectedRevision: (await entry(1))!.admissionRevision,
    });
    // The seat is free but a promotion is still pending.
    await expect(
      owner.mutation(registrations.enrollPlayer, {
        ...event,
        email: playerIdentity(1).email,
        expectedRevision: (await entry(1))!.admissionRevision,
        answers: { publisherId: "SYN-REVIEW", eligible: true },
      }),
    ).rejects.toThrow("Players are waiting");
    const { page } = await owner.query(registrations.listRegistrationPage, {
      ...event,
      paginationOpts,
    });
    expect(page.some((row) => row.canReenrollByEmail)).toBe(false);
    await owner.mutation(lifecycle.cancelTournament, event);
    const advance = () =>
      t.mutation(internal.tournaments.registrations.advanceWaitlist, event);
    for (const ticket of waiting) {
      await advance();
      const retired = await t.run((ctx) =>
        ctx.db.get("tournamentRegistrations", ticket._id),
      );
      expect(retired?.entryStatus).toBe("cancelled");
      expect(retired?.waitlistTicket).toBeUndefined();
      expect(retired?.admissionRevision).not.toBe(ticket.admissionRevision);
      await expect(
        owner.mutation(registrations.approveRegistration, {
          registrationId: ticket._id,
          expectedRevision: ticket.admissionRevision,
        }),
      ).rejects.toThrow("changed");
    }
    await advance();
    expect(
      await t.run((ctx) => ctx.db.get("tournaments", event.tournamentId)),
    ).toMatchObject({
      lifecycle: "cancelled",
      closedThrough: 2,
      confirmedRegistrationCount: 1,
    });
    await expect(
      owner.mutation(registrations.exportRoster, event),
    ).rejects.toThrow();
    await t.mutation(internal.tournaments.lifecycle.archiveEntries, event);
    expect(
      await t.run((ctx) => ctx.db.query("registrationAnswers").first()),
    ).toBeNull();
    await expectNoCompetitionOrPayments(t);
  } finally {
    vi.useRealTimers();
  }
});

test("personal invitations and automatic tickets admit in order and copy only the venue and policies", async () => {
  vi.useFakeTimers();
  vi.stubEnv("INVITATION_MAIL_MODE", "capture");
  vi.stubEnv("WEB_APP_ORIGIN", "https://app.example.test");
  vi.stubGlobal(
    "fetch",
    vi.fn().mockRejectedValue(new Error("Offline tests only")),
  );
  try {
    const { t, owner, event } = await setup();
    const venue = {
      name: "Town Hall",
      street: "1 Main St",
      city: "Rye",
      region: "NY",
      postalCode: "10580",
      country: "US",
    };
    const timeZone = "America/New_York";
    const policies = {
      inviteOnly: true,
      automaticWaitlist: true,
      playerCapacity: 2,
    };
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      ...policies,
      venue,
      timeZone,
      startDate: Date.parse("2027-03-07T15:30:12.345Z"),
      registrationFields: { expected: null, next: requiredFields },
    });
    await owner.mutation(lifecycle.publishTournament, event);
    const account = (n: number) =>
      t.withIdentity({ ...playerIdentity(n), emailVerified: true });
    const entry = (n: number) =>
      account(n).query(registrations.getMyRegistration, event);
    const send = async (n: number) => {
      const { email } = playerIdentity(n);
      await owner.mutation(api.personalInvitations.send, {
        ...event,
        email,
        listName: "Finalists",
      });
      return (await t.run((ctx) =>
        ctx.db
          .query("personalInvitations")
          .withIndex("by_ownerId_and_email", (q) =>
            q.eq("ownerId", event.tournamentId).eq("email", email),
          )
          .unique(),
      ))!;
    };
    const register = (n: number, personalInvitation?: string) =>
      account(n).mutation(registrations.registerSelf, {
        ...event,
        personalInvitation,
        answers: { publisherId: "SYN-" + n, eligible: true },
      });
    await expect(register(1)).rejects.toThrow("personal invitation");
    const revoked = await send(5);
    await owner.mutation(api.personalInvitations.revoke, {
      id: revoked._id,
      version: revoked.version,
    });
    await expect(register(5, revoked.reference)).rejects.toThrow("unavailable");
    const expired = await send(7);
    vi.setSystemTime(expired.expiresAt);
    // The expiry job hasn't run yet. Neither preview nor filing may rely on it.
    expect(
      await account(7).mutation(lifecycle.openPersonalInvitation, {
        reference: expired.reference,
      }),
    ).toBeNull();
    await expect(register(7, expired.reference)).rejects.toThrow("unavailable");
    expect(await entry(7)).toBeNull();
    expect(
      (await t.run((ctx) => ctx.db.get("personalInvitations", expired._id)))
        ?.acceptedAt,
    ).toBeUndefined();
    for (const n of [1, 2, 3, 4]) await register(n, (await send(n)).reference);
    const ticket = await entry(3);
    expect(ticket).toMatchObject({
      entryStatus: "waitlisted",
      waitlistTicket: 1,
    });
    expect(await entry(4)).toMatchObject({
      entryStatus: "waitlisted",
      waitlistTicket: 2,
    });
    const csv = () => owner.mutation(registrations.exportRoster, event);
    expect(await csv()).toBe(
      'Row,Display name\r\n1,"Player 1"\r\n2,"Player 2"\r\n',
    );
    await expect(
      owner.mutation(lifecycle.closeRegistration, {
        ...event,
        expectedCount: 2,
      }),
    ).rejects.toThrow("waitlisted");
    const withdraw = async (n: number) =>
      account(n).mutation(registrations.cancelMyRegistration, {
        ...event,
        expectedRevision: (await entry(n))?.admissionRevision,
      });
    await withdraw(1);
    const last = await entry(4);
    await expect(
      owner.mutation(registrations.approveRegistration, {
        registrationId: last!._id,
        expectedRevision: last!.admissionRevision,
      }),
    ).rejects.toThrow("Automatic waitlist priority");
    await t.mutation(internal.tournaments.registrations.advanceWaitlist, event);
    const promoted = await entry(3);
    expect(promoted?.entryStatus).toBe("confirmed");
    await expect(
      account(3).mutation(registrations.cancelMyRegistration, {
        ...event,
        expectedRevision: ticket!.admissionRevision,
      }),
    ).rejects.toThrow("changed");
    expect((await entry(4))?.entryStatus).toBe("waitlisted");
    expect(
      await account(3).query(api.tournaments.registrationFields.mine, {
        registrationId: promoted!._id,
      }),
    ).toMatchObject({
      shared: false,
      answers: { publisherId: "SYN-3", eligible: true },
    });
    await withdraw(4);
    const outstanding = await send(6);
    await owner.mutation(lifecycle.closeRegistration, {
      ...event,
      expectedCount: 2,
    });
    expect(
      await t.run((ctx) => ctx.db.get("tournaments", event.tournamentId)),
    ).toMatchObject({
      lifecycle: "completed",
      closedThrough: 2,
      confirmedRegistrationCount: 2,
    });
    await expect(register(6, outstanding.reference)).rejects.toThrow(
      "unavailable",
    );
    expect(
      (await t.run((ctx) => ctx.db.get("personalInvitations", outstanding._id)))
        ?.acceptedAt,
    ).toBeUndefined();
    expect(await entry(6)).toBeNull();
    await t.mutation(internal.tournaments.registrations.advanceWaitlist, event);
    await t.mutation(internal.payments.payouts.startPayoutSweep, event);
    await expect(
      account(3).mutation(internal.payments.checkout.beginEntryCheckout, event),
    ).rejects.toThrow("no entry fee");
    await expectNoCompetitionOrPayments(t);
    expect(await csv()).toBe(
      'Row,Display name\r\n1,"Player 2"\r\n2,"Player 3"\r\n',
    );
    const { revision } = await owner.query(
      lifecycle.previewTournamentCopy,
      event,
    );
    const copy = await owner.mutation(lifecycle.cloneTournament, {
      ...event,
      revision,
      date: "2027-03-14",
      decklistDeadline: null,
      refundDeadline: null,
    });
    const draft = await t.run((ctx) =>
      ctx.db.get("tournaments", copy.tournamentId),
    );
    expect(draft).toMatchObject({
      ...policies,
      registrationFields: requiredFields,
      format: "registration only",
      venue,
      timeZone,
      startDate: Date.parse("2027-03-14T14:30:12.345Z"),
      confirmedRegistrationCount: 0,
    });
    expect(draft?.lastTicket).toBeUndefined();
    expect(
      await t.run((ctx) =>
        ctx.db
          .query("personalInvitations")
          .withIndex("by_ownerId_and_email", (q) =>
            q.eq("ownerId", copy.tournamentId),
          )
          .first(),
      ),
    ).toBeNull();
    expect(
      await t.run((ctx) =>
        ctx.db
          .query("registrationAnswers")
          .withIndex("by_tournamentId", (q) =>
            q.eq("tournamentId", copy.tournamentId),
          )
          .first(),
      ),
    ).toBeNull();
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.useRealTimers();
  }
});

test("a private roster download lists real names first and withholds enrollment emails", async () => {
  const { owner, player, event } = await setup();
  await owner.mutation(lifecycle.publishTournament, event);
  await player.mutation(api.users.savePlayerNames, {
    firstName: "Jane",
    lastName: "Doe",
    username: "Nightfall",
    listedAs: "username",
  });
  await player.mutation(registrations.registerSelf, event);
  await owner.mutation(registrations.enrollPlayer, {
    ...event,
    email: "private@example.org",
  });
  const csv = await owner.mutation(registrations.exportRoster, event);
  expect(csv).toContain("Jane Doe (Nightfall)");
  expect(csv).toContain("Name withheld");
  expect(csv).not.toContain("@");
});
