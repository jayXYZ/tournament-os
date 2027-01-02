import { expect, test } from "vitest";
import { api, internal } from "./_generated/api";
import {
  organizerIdentity,
  playerIdentity,
  playOutCurrentRound,
  rawSeed,
  registerPlayers,
  seedOrganizer,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

const { lifecycle, registrations, rounds, invites, decklists } =
  api.tournaments;
const venue = {
  name: "Town Hall",
  street: "1 Main St",
  city: "Rye",
  region: "NY",
  postalCode: "10580",
  country: "US",
};
const timeZone = "America/New_York";
const spring = "2027-03-07T15:30:12.345Z";
async function setup(start = spring, isTestEvent = false) {
  const t = createConvexTest();
  const { organizationId, userId } = await seedOrganizer(t);
  const owner = t.withIdentity(organizerIdentity);
  const tournamentId = await owner.mutation(
    lifecycle.createTournamentWithPhases,
    {
      organizationId,
      name: "Sunday Swiss",
      startDate: Date.parse(start),
      timeZone,
      venue,
      format: "modern",
      playerCapacity: 32,
      decklistRequired: true,
      enforceDecklistLegality: false,
      isTestEvent,
      phases: [
        {
          phaseOrder: 1,
          phaseRoundMode: "dynamic",
          bestOf: 1,
          phaseCutoff: { kind: "top_X_players", playerCount: 2 },
        },
        {
          phaseOrder: 2,
          phaseType: "single_elimination",
          phaseRoundMode: "dynamic",
          bestOf: 5,
        },
      ],
    },
  );
  const event = { tournamentId };
  async function review(date = "2027-03-14") {
    const { revision } = await owner.query(
      lifecycle.previewTournamentCopy,
      event,
    );
    return {
      tournamentId,
      revision,
      date,
      decklistDeadline: null,
      registrationClosesAt: null,
      refundDeadline: null,
    };
  }
  return { t, organizationId, userId, owner, event, tournamentId, review };
}

test.each([
  [
    spring,
    "2027-03-14",
    "2027-03-14T14:30:12.345Z",
    "2027-03-14T09:45:00.000",
    "2027-03-14T13:45Z",
  ],
  [
    "2027-10-31T14:30Z",
    "2027-11-07",
    "2027-11-07T15:30Z",
    "2027-11-07T09:45:00.000",
    "2027-11-07T14:45Z",
  ],
])(
  "weekly copy from %s keeps the local clock and resolves a reviewed deadline",
  async (start, date, expected, decklistDeadline, expectedDeadline) => {
    const { t, owner, review, event, organizationId } = await setup(start);
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      registrationRequiresApproval: true,
      pairingsAudience: "registered",
      standingsAudience: "registered",
      reviewStandings: true,
      decklistAudience: "registered",
      decklistPublication: "private",
    });
    await owner.mutation(api.tournaments.timer.setRoundDuration, {
      ...event,
      durationMs: 40 * 60_000,
    });
    await owner.mutation(api.push.schedule, { ...event, minutes: 3 });
    await owner.mutation(registrations.setCheckInEnabled, {
      ...event,
      enabled: true,
    });
    await owner.mutation(lifecycle.updatePairingsAutoPublish, {
      ...event,
      autoPublishPairings: true,
    });
    await owner.mutation(lifecycle.updateTournamentVisibility, {
      ...event,
      visibility: "private",
    });
    await owner.mutation(lifecycle.updateTournamentDetails, {
      ...event,
      detailsMarkdown: "**Weekly**",
    });
    const source = await owner.query(lifecycle.getTournamentSetup, event);
    const args = await review(date);
    const { tournamentId, publicCode } = await owner.mutation(
      lifecycle.cloneTournament,
      { ...args, decklistDeadline },
    );
    expect(publicCode).not.toBe(source.tournament.publicCode);
    const draft = await t.run((ctx) => ctx.db.get("tournaments", tournamentId));
    expect(draft).toMatchObject({
      organizationId,
      name: "Sunday Swiss",
      lifecycle: "setup",
      visibility: "private",
      timeZone,
      venue,
      venueId: source.tournament.venueId,
      cityKey: "rye",
      startDate: Date.parse(expected),
      decklistDeadline: Date.parse(expectedDeadline),
      decklistRequired: true,
      enforceDecklistLegality: false,
      registrationRequiresApproval: true,
      checkInEnabled: true,
      autoPublishPairings: true,
      roundDurationMs: 40 * 60_000,
      reminderMinutes: 3,
      pairingsAudience: "registered",
      standingsAudience: "registered",
      reviewStandings: true,
      decklistAudience: "registered",
      decklistPublication: "private",
      format: "modern",
      playerCapacity: 32,
      detailsMarkdown: "**Weekly**",
    });
    expect(
      await t.query(lifecycle.getPublicTournament, { publicCode }),
    ).toBeNull();
    await owner.mutation(lifecycle.updateTournamentSetup, {
      tournamentId,
      name: "Edited draft",
      venue: null,
    });
    expect(await owner.query(lifecycle.getTournamentSetup, event)).toEqual(
      source,
    );
  },
);

test.each([
  ["2027-03-07T07:30Z", "2027-03-14", "2027-03-14T02:30:00.000"],
  ["2027-10-31T05:30Z", "2027-11-07", "2027-11-07T01:30:00.000"],
])(
  "rejects a skipped or repeated local start and deadlines on %s",
  async (start, date, wall) => {
    const { owner, review, t, event } = await setup(start);
    const args = await review(date);
    await expect(
      owner.mutation(lifecycle.cloneTournament, args),
    ).rejects.toThrow("start time is skipped or repeated");
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      startDate: Date.parse(spring),
    });
    const updated = await review(date);
    for (const field of ["decklistDeadline", "refundDeadline"]) {
      await expect(
        owner.mutation(lifecycle.cloneTournament, {
          ...updated,
          [field]: wall,
        }),
      ).rejects.toThrow("deadline is skipped or repeated");
    }
    expect(
      await t.run((ctx) => ctx.db.query("tournaments").take(2)),
    ).toHaveLength(1);
  },
);

test("copies the review policy but leaves releases, play, submissions, table requests and invites on the original", async () => {
  const { owner, review, t, event, tournamentId } = await setup();
  const stale = await review();
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    reviewStandings: true,
  });
  await expect(
    owner.mutation(lifecycle.cloneTournament, stale),
  ).rejects.toThrow("settings changed");
  await owner.mutation(lifecycle.publishTournament, event);
  const ids = await registerPlayers(t, tournamentId, 4);
  await owner.mutation(registrations.setFixedTable, {
    registrationId: ids[0],
    table: 7,
    expectedTable: null,
  });
  await t.withIdentity(playerIdentity(1)).mutation(decklists.submitMyDecklist, {
    ...event,
    expectedRevision: 0,
    maindeck: [{ name: "Mountain", quantity: 60 }],
    sideboard: [],
  });
  await rawSeed(
    t,
    "Outstanding personal link without dispatching an email",
    (ctx) =>
      ctx.db.insert("personalInvitations", {
        ownerId: tournamentId,
        email: "player@example.test",
        reference: "source-link",
        status: "pending",
        expiresAt: Date.now() + 3600000,
        version: 1,
      }),
  );
  const code = await owner.mutation(invites.createInviteLink, event);
  const roundId = await owner.mutation(rounds.startTournament, event);
  await playOutCurrentRound(t, tournamentId);
  const approval = await owner.query(rounds.previewStandings, { roundId });
  await owner.mutation(rounds.releaseStandings, {
    roundId,
    expectedToken: approval!.token,
  });
  const source = await owner.query(lifecycle.getTournamentSetup, event);
  expect(source.phases[0].phaseTotalRounds).toBe(2);
  const copy = await owner.mutation(lifecycle.cloneTournament, await review());
  const target = { tournamentId: copy.tournamentId };
  const draft = await owner.query(lifecycle.getTournamentSetup, target);
  expect(draft.tournament.reviewStandings).toBe(true);
  expect(draft.tournament.confirmedRegistrationCount).toBe(0);
  expect(
    (await owner.query(rounds.getPairingsBoard, target)).phases.flatMap(
      (phase) => phase.rounds,
    ),
  ).toEqual([]);
  expect(
    (await t.run((ctx) => ctx.db.get("tournamentRounds", roundId)))
      ?.standingsRelease,
  ).toMatchObject({ revision: 1, final: false });
  expect(draft.testConfig).toBeNull();
  expect(draft.phases).toMatchObject([
    {
      phaseStatus: "upcoming",
      phaseRoundMode: "dynamic",
      phaseTotalRounds: null,
      bestOf: 1,
      phaseCutoff: { kind: "top_X_players", playerCount: 2 },
    },
    {
      phaseStatus: "upcoming",
      phaseType: "single_elimination",
      phaseTotalRounds: null,
      bestOf: 5,
    },
  ]);
  expect(draft.phases[0]._id).not.toBe(source.phases[0]._id);
  expect(draft.phases[0].phaseCurrentRound).toBeUndefined();
  expect(await owner.query(invites.getInviteLink, target)).toBeNull();
  expect(await owner.mutation(invites.createInviteLink, target)).not.toBe(code);
  expect(await t.query(invites.resolveJoinCode, { code })).toEqual({
    publicCode: source.tournament.publicCode,
    inviteCode: code,
  });
  await t.run(async (ctx) => {
    for (const table of [
      "tournamentRegistrations",
      "tournamentDecklists",
      "tournamentRounds",
      "roundStandings",
      "tournamentMatches",
    ] as const) {
      const rows = await ctx.db.query(table).take(10);
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.every((row) => row.tournamentId === tournamentId)).toBe(true);
    }
    expect(await ctx.db.query("personalInvitations").take(2)).toMatchObject([
      { ownerId: tournamentId },
    ]);
    const row = await ctx.db.get("tournaments", copy.tournamentId);
    expect(row?.checkInLocked).toBeUndefined();
    expect(row?.attendanceAtStart).toBeUndefined();
    expect(row?.progressionRevision).toBeUndefined();
    expect(row?.roundTimer).toBeUndefined();
  });
  expect(await owner.query(lifecycle.getTournamentSetup, event)).toEqual(
    source,
  );
});

test("rechecks active organization membership and refuses a pending deletion", async () => {
  const { owner, t, event, review, organizationId } = await setup();
  const args = await review();
  const outsider = t.withIdentity(playerIdentity(1));
  await outsider.mutation(api.users.upsertMe, {});
  await expect(
    outsider.query(lifecycle.previewTournamentCopy, event),
  ).rejects.toThrow("Unauthorized");
  await expect(
    outsider.mutation(lifecycle.cloneTournament, args),
  ).rejects.toThrow("Unauthorized");
  await expect(t.mutation(lifecycle.cloneTournament, args)).rejects.toThrow();
  await rawSeed(t, "Simulate cleanup in flight", (ctx) =>
    ctx.db.patch("tournaments", event.tournamentId, {
      pendingCleanup: "delete",
    }),
  );
  await expect(owner.mutation(lifecycle.cloneTournament, args)).rejects.toThrow(
    "deletion",
  );
  await rawSeed(t, "Archive mid-review without deleting the source", (ctx) =>
    ctx.db.patch("organizations", organizationId, { status: "archived" }),
  );
  await expect(owner.mutation(lifecycle.cloneTournament, args)).rejects.toThrow(
    "Organization not found",
  );
});

test("refuses stale settings, phase and venue selections, malformed and unchanged dates", async () => {
  const { t, owner, event, review } = await setup();
  const first = await review();
  for (const date of ["2027-03-07", "2027-02-29", "2027-03-14T11:11", ""]) {
    await expect(
      owner.mutation(lifecycle.cloneTournament, { ...first, date }),
    ).rejects.toThrow();
  }
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    decklistDeadline: Date.parse("2027-03-06T15:00Z"),
  });
  await expect(
    owner.mutation(lifecycle.cloneTournament, first),
  ).rejects.toThrow("settings changed");
  const second = await review();
  const [phaseId] = await owner.mutation(lifecycle.updateTournamentPhases, {
    ...event,
    phases: [
      {
        phaseOrder: 1,
        phaseType: "swiss",
        phaseRoundMode: "fixed",
        phaseTotalRounds: 4,
        powerPairFinalRound: false,
        playerMeeting: true,
      },
    ],
  });
  await expect(
    owner.mutation(lifecycle.cloneTournament, second),
  ).rejects.toThrow("settings changed");
  await rawSeed(t, "Phase names have no public setter yet", (ctx) =>
    ctx.db.patch("tournamentPhases", phaseId, {
      phaseName: "Qualifiers",
    }),
  );
  const third = await review();
  const copy = await owner.mutation(lifecycle.cloneTournament, third);
  const draft = await owner.query(lifecycle.getTournamentSetup, {
    tournamentId: copy.tournamentId,
  });
  expect(draft.phases).toMatchObject([
    {
      phaseRoundMode: "fixed",
      phaseTotalRounds: 4,
      playerMeeting: true,
      phaseName: "Qualifiers",
      powerPairFinalRound: false,
    },
  ]);
  expect(draft.tournament.decklistDeadline).toBeUndefined();
  await rawSeed(
    t,
    "Saved addresses are immutable in the directory today",
    (ctx) =>
      ctx.db.patch("venues", draft.tournament.venueId!, {
        address: { ...venue, city: "Other" },
      }),
  );
  await expect(
    owner.mutation(lifecycle.cloneTournament, third),
  ).rejects.toThrow("saved venue changed");
  expect(
    await t.run((ctx) => ctx.db.query("tournaments").take(3)),
  ).toHaveLength(2);
});

test("retains the fee without orders, checks readiness and resolves or clears the refund cutoff", async () => {
  const { t, owner, organizationId, userId, event, review } = await setup();
  const args = await review();
  const refundDeadline = "2027-03-13T20:00:00.000";
  await expect(
    owner.mutation(lifecycle.cloneTournament, { ...args, refundDeadline }),
  ).rejects.toThrow("entry fee");
  const account = await rawSeed(
    t,
    "Local payout capability without Stripe",
    (ctx) =>
      ctx.db.insert("organizationStripeAccounts", {
        organizationId,
        stripeAccountId: "acct_test_copy",
        country: "us",
        transfersCapabilityStatus: "active",
        payoutsReady: true,
        createdBy: userId,
        updatedAt: Date.now(),
      }),
  );
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    entryFeeCents: 1000,
    refundDeadline: Date.parse("2027-03-07T01:00Z"),
  });
  await owner.mutation(lifecycle.publishTournament, event);
  await t
    .withIdentity(playerIdentity(1))
    .mutation(internal.payments.checkout.beginEntryCheckout, event);
  const paid = await review();
  await expect(
    owner.mutation(lifecycle.cloneTournament, {
      ...paid,
      refundDeadline: "2027-03-14T10:31:00.000",
    }),
  ).rejects.toThrow("at or before");
  const copy = await owner.mutation(lifecycle.cloneTournament, {
    ...paid,
    refundDeadline,
  });
  expect(
    await t.run((ctx) => ctx.db.get("tournaments", copy.tournamentId)),
  ).toMatchObject({
    entryFeeCents: 1000,
    refundDeadline: Date.parse("2027-03-14T01:00Z"),
  });
  const cleared = await owner.mutation(lifecycle.cloneTournament, paid);
  expect(
    (await t.run((ctx) => ctx.db.get("tournaments", cleared.tournamentId)))
      ?.refundDeadline,
  ).toBeUndefined();
  expect(
    await t.run((ctx) => ctx.db.query("paymentOrders").take(2)),
  ).toMatchObject([event]);
  await rawSeed(t, "Simulate lost payout readiness", (ctx) =>
    ctx.db.patch("organizationStripeAccounts", account, {
      payoutsReady: false,
    }),
  );
  await expect(owner.mutation(lifecycle.cloneTournament, paid)).rejects.toThrow(
    "Stripe account",
  );
});

test("keeps a test child under the same convention and refuses a closed parent", async () => {
  const { t, owner, organizationId, event, review } = await setup(spring, true);
  const conventionId = await owner.mutation(
    api.conventions.lifecycle.createConvention,
    {
      organizationId,
      name: "Convention",
      startDate: Date.parse(spring),
      endDate: Date.parse("2027-03-15T00:00Z"),
      timeZone,
      playerCapacity: 100,
      isTestEvent: true,
    },
  );
  await owner.mutation(api.conventions.events.attachTournament, {
    ...event,
    conventionId,
  });
  const args = await review();
  const copy = await owner.mutation(lifecycle.cloneTournament, args);
  expect(
    await t.run((ctx) => ctx.db.get("tournaments", copy.tournamentId)),
  ).toMatchObject({
    conventionId,
    isTestEvent: true,
    startDate: Date.parse("2027-03-14T14:30:12.345Z"),
    venue,
    timeZone,
  });
  await rawSeed(t, "Parent closed during review", (ctx) =>
    ctx.db.patch("conventions", conventionId, { lifecycle: "completed" }),
  );
  await expect(owner.mutation(lifecycle.cloneTournament, args)).rejects.toThrow(
    "already over",
  );
  expect(
    await t.run((ctx) => ctx.db.query("tournaments").take(3)),
  ).toHaveLength(2);
});

test("a staff copy belongs to the actor, and stale membership cannot create another", async () => {
  const { t, owner, event, organizationId } = await setup();
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    venue: null,
    decklistRequired: false,
  });
  const staff = t.withIdentity(playerIdentity(1));
  const userId = await staff.mutation(api.users.upsertMe, {});
  const membership = await rawSeed(
    t,
    "Membership without an external invitation",
    (ctx) =>
      ctx.db.insert("organizationMemberships", {
        organizationId,
        userId,
        role: "staff",
        status: "active",
        updatedAt: Date.now(),
      }),
  );
  const { revision } = await staff.query(
    lifecycle.previewTournamentCopy,
    event,
  );
  const args = {
    ...event,
    revision,
    date: "2027-03-14",
    decklistDeadline: null,
    registrationClosesAt: null,
    refundDeadline: null,
  };
  await expect(
    staff.mutation(lifecycle.cloneTournament, {
      ...args,
      decklistDeadline: "2027-03-14T08:15:00.000",
    }),
  ).rejects.toThrow("Enable decklist collection");
  const { tournamentId } = await staff.mutation(
    lifecycle.cloneTournament,
    args,
  );
  const draft = await t.run((ctx) => ctx.db.get("tournaments", tournamentId));
  expect(draft).toMatchObject({
    organizationId,
    createdBy: userId,
    timeZone,
    decklistRequired: false,
  });
  expect(draft?.venue).toBeUndefined();
  expect(
    await t.run((ctx) => ctx.db.query("organizationMemberships").take(3)),
  ).toHaveLength(2);
  await rawSeed(t, "Membership revoked after review", (ctx) =>
    ctx.db.patch("organizationMemberships", membership, { status: "inactive" }),
  );
  await expect(staff.mutation(lifecycle.cloneTournament, args)).rejects.toThrow(
    "Unauthorized",
  );
});

test("a copied event starts a fresh table range without carrying over requests, moves or counters", async () => {
  const { t, owner, event, tournamentId, review } = await setup();
  const prior = await review();
  await owner.mutation(lifecycle.setStartingTable, {
    ...event,
    expectedTable: null,
    table: 101,
  });
  await expect(
    owner.mutation(lifecycle.cloneTournament, prior),
  ).rejects.toThrow("source settings changed");
  expect(
    await owner.query(lifecycle.previewTournamentCopy, event),
  ).toMatchObject({ startingTable: 101 });
  await owner.mutation(lifecycle.publishTournament, event);
  const players = await registerPlayers(t, tournamentId, 6);
  await owner.mutation(registrations.setFixedTable, {
    registrationId: players[0],
    table: 102,
    expectedTable: null,
  });
  const roundId = await owner.mutation(rounds.startTournament, event);
  const [first, fixed, third] = await owner.query(rounds.listRoundPairings, {
    roundId,
  });
  expect([first, fixed, third].map((row) => row.match.tableNumber)).toEqual([
    101, 102, 103,
  ]);
  expect(fixed.players.map((p) => p.playerId)).toContain(players[0]);
  await owner.mutation(rounds.changeTable, {
    roundId,
    matchId: first.match._id,
    from: 101,
    to: 150,
    expectedRevision: 0,
    expectedOccupant: null,
  });
  await owner.mutation(rounds.breakPairing, { matchId: third.match._id });
  await owner.mutation(rounds.pairPlayers, {
    roundId,
    playerOneRegistrationId: third.players[0].playerId,
    playerTwoRegistrationId: third.players[1].playerId,
  });
  expect(
    await t.run((ctx) => ctx.db.get("tournamentRounds", roundId)),
  ).toMatchObject({
    nextManualTable: 105,
    pairingRevision: 3,
  });
  const copy = await owner.mutation(lifecycle.cloneTournament, await review());
  const target = { tournamentId: copy.tournamentId };
  const draft = await owner.query(rounds.getPairingsBoard, target);
  expect(draft.tournament).toMatchObject({
    lifecycle: "setup",
    startingTable: 101,
    confirmedRegistrationCount: 0,
  });
  expect(draft.tournament.progressionRevision).toBeUndefined();
  expect(draft.phases.flatMap((p) => p.rounds)).toEqual([]);
  await owner.mutation(lifecycle.publishTournament, target);
  const entrants = await registerPlayers(t, copy.tournamentId, 4);
  for (const id of entrants)
    expect(
      (await t.run((ctx) => ctx.db.get("tournamentRegistrations", id)))
        ?.fixedTable,
    ).toBeUndefined();
  await owner.mutation(registrations.setFixedTable, {
    registrationId: entrants[0],
    table: 37,
    expectedTable: null,
  });
  const fresh = await owner.mutation(rounds.startTournament, target);
  expect(
    await t.run((ctx) => ctx.db.get("tournamentRounds", fresh)),
  ).toMatchObject({
    startingTable: 101,
    nextManualTable: 103,
  });
  const rows = await owner.query(rounds.listRoundPairings, { roundId: fresh });
  expect(rows.map((row) => row.match.tableNumber)).toEqual([37, 101]);
  expect(rows[0].players.map((p) => p.playerId)).toContain(entrants[0]);
  expect(
    (await owner.query(rounds.listRoundPairings, { roundId })).map(
      (row) => row.match.tableNumber,
    ),
  ).toEqual([102, 104, 150]);
});
