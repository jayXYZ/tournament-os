import { expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import {
  organizerIdentity,
  playerIdentity,
  rawSeed,
  seedTournamentWithPlayers,
  registerPlayers,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

const { eventStaff: staff, lifecycle, rounds, player, timer } = api.tournaments;
const paginationOpts = { cursor: null, numItems: 10 };
const score = { first: 2, second: 1, draws: 0 };
const time = { minutes: 4, reason: "Private judge call" };
async function setup(playerNames?: string[]) {
  const t = createConvexTest();
  const owner = t.withIdentity(organizerIdentity);
  const { tournamentId, registrationIds } = await seedTournamentWithPlayers(t, {
    name: "Friday Cup",
    playerCount: 2,
    playerNames,
    autoPublishPairings: false,
  });
  const event = { tournamentId };
  const {
    tournament: { organizationId, publicCode },
  } = await owner.query(lifecycle.getTournamentSetup, event);
  const sibling = await owner.mutation(lifecycle.createTournament, {
    organizationId,
    name: "Saturday Cup",
    startDate: Date.now(),
    playerCapacity: 8,
    format: "modern",
  });
  async function visit(role: Doc<"eventStaff">["role"], number: number) {
    const client = t.withIdentity(playerIdentity(number));
    const userId = await client.mutation(api.users.upsertMe, {});
    const code = await client.mutation(staff.issueCode, {});
    const assignmentId = await owner.mutation(staff.assign, {
      ...event,
      code,
      role,
    });
    const {
      page: [{ link }],
    } = await client.query(staff.mine, { paginationOpts });
    const read = () => client.query(staff.board, { link });
    const edit = async () => {
      const form = (await read())?.round?.tables[0].edit;
      if (!form) throw new Error("Expected an editable table");
      return { link, ...form };
    };
    return { client, link, code, assignmentId, read, edit, userId };
  }
  async function start() {
    const roundId = await owner.mutation(rounds.startTournament, event);
    await owner.mutation(rounds.publishPairings, { roundId });
    return roundId;
  }
  return {
    t,
    owner,
    event,
    registrationIds,
    organizationId,
    publicCode,
    sibling,
    visit,
    start,
  };
}

test.each(["judge", "scorekeeper", "coverage"] as const)(
  "a visiting %s assignment is independent of private registration access",
  async (role) => {
    const { owner, event, publicCode, visit } = await setup();
    const { invites, registrations } = api.tournaments;
    await owner.mutation(lifecycle.updateTournamentVisibility, {
      ...event,
      visibility: "private",
    });
    const { client, read } = await visit(role, 10);
    expect(await read()).toMatchObject({ role });
    expect(
      await client.query(invites.resolveJoinCode, { code: publicCode }),
    ).toBeNull();
    expect(
      await client.query(lifecycle.getPublicTournament, { publicCode }),
    ).toBeNull();
    await expect(
      client.mutation(registrations.registerSelf, event),
    ).rejects.toThrow("Tournament is not open for registration");
    expect(
      await client.query(registrations.getMyRegistration, event),
    ).toBeNull();

    const inviteCode = await owner.mutation(
      invites.regenerateInviteLink,
      event,
    );
    expect(
      (
        await client.query(lifecycle.getPublicTournament, {
          publicCode,
          inviteCode,
        })
      )?.joinAccess,
    ).toEqual({ invited: true, canClaim: false });
    await client.mutation(registrations.registerSelf, { ...event, inviteCode });
    expect(await read()).toBeNull();
    expect(
      (await client.query(lifecycle.getPublicTournament, { publicCode }))
        ?.joinAccess,
    ).toEqual({ invited: false, canClaim: false });
  },
);

test("private tournament: published live tables only, separate permissions and attributed writes", async () => {
  const {
    t,
    owner,
    event,
    registrationIds,
    publicCode,
    organizationId,
    visit,
  } = await setup();
  await owner.mutation(lifecycle.updateTournamentVisibility, {
    ...event,
    visibility: "private",
  });
  const judge = await visit("judge", 10);
  const keeper = await visit("scorekeeper", 11);
  const coverage = await visit("coverage", 12);
  const roundId = await owner.mutation(rounds.startTournament, event);
  for (const helper of [judge, keeper, coverage]) {
    expect(await helper.read()).toMatchObject({ round: null });
    expect(await helper.client.query(api.organizations.listMine, {})).toEqual(
      [],
    );
    expect(
      await helper.client.query(lifecycle.getManagedTournament, { publicCode }),
    ).toBeNull();
    expect(
      await helper.client.query(lifecycle.getPublicTournament, { publicCode }),
    ).toBeNull();
    await expect(
      helper.client.query(api.venues.list, { organizationId, paginationOpts }),
    ).rejects.toThrow("Unauthorized");
    await expect(
      helper.client.query(lifecycle.getTournamentSetup, event),
    ).rejects.toThrow("Unauthorized");
    await expect(
      helper.client.query(api.tournaments.auditLog.listAuditEvents, {
        ...event,
        paginationOpts,
      }),
    ).rejects.toThrow("Unauthorized");
    await expect(
      helper.client.query(
        api.tournaments.decklists.getDecklistForRegistration,
        { registrationId: registrationIds[0], now: Date.now() },
      ),
    ).rejects.toThrow("Unauthorized");
    await expect(
      helper.client.query(api.tournaments.decklists.listDecklistsForReview, {
        ...event,
        now: Date.now(),
        paginationOpts,
      }),
    ).rejects.toThrow("Unauthorized");
    expect(
      await helper.client.query(api.tournaments.conduct.session, {
        ...event,
        registrationId: registrationIds[0],
      }),
    ).toBeNull();
    await expect(
      helper.client.mutation(rounds.publishPairings, { roundId }),
    ).rejects.toThrow("Unauthorized");
    await expect(
      helper.client.mutation(staff.revoke, {
        ...event,
        assignmentId: judge.assignmentId,
      }),
    ).rejects.toThrow("Unauthorized");
  }
  await owner.mutation(rounds.publishPairings, { roundId });
  const grant = await judge.edit();
  const entry = await keeper.edit();
  for (const helper of [coverage, keeper]) {
    await expect(
      helper.client.mutation(staff.grantTime, {
        ...grant,
        link: helper.link,
        ...time,
      }),
    ).rejects.toThrow("Unauthorized");
  }
  for (const helper of [coverage, judge]) {
    await expect(
      helper.client.mutation(staff.recordScore, {
        ...entry,
        link: helper.link,
        ...score,
      }),
    ).rejects.toThrow("Unauthorized");
  }
  await expect(
    judge.client.mutation(timer.setMatchTimeExtension, {
      matchId: grant.matchId,
      ...time,
    }),
  ).rejects.toThrow("Unauthorized");
  await judge.client.mutation(staff.grantTime, { ...grant, ...time });
  await expect(
    judge.client.mutation(staff.grantTime, { ...grant, ...time }),
  ).rejects.toThrow();
  await expect(
    keeper.client.mutation(staff.recordScore, { ...entry, ...score }),
  ).rejects.toThrow("changed");
  const current = await keeper.edit();
  await expect(
    keeper.client.mutation(staff.recordScore, {
      ...current,
      ...score,
      first: 9,
    }),
  ).rejects.toThrow();
  await keeper.client.mutation(staff.recordScore, { ...current, ...score });
  await expect(
    keeper.client.mutation(staff.recordScore, { ...current, ...score }),
  ).rejects.toThrow("no longer");
  expect(await coverage.read()).toEqual({
    name: "Friday Cup",
    role: "coverage",
    round: {
      name: "Round 1",
      bestOf: 3,
      allowDraws: true,
      tables: [
        {
          table: 1,
          pending: false,
          minutes: 4,
          edit: null,
          players: [
            { name: expect.stringMatching(/^Player [12]$/), wins: 2 },
            { name: expect.stringMatching(/^Player [12]$/), wins: 1 },
          ],
          draws: 0,
        },
      ],
    },
  });
  const { page } = await owner.query(api.tournaments.auditLog.listAuditEvents, {
    ...event,
    paginationOpts,
  });
  expect(page[0]).toMatchObject({
    actorRole: "scorekeeper",
    actorUserId: keeper.userId,
    event: { type: "match_result_recorded", previousResult: null },
  });
  expect(page[1]).toMatchObject({
    actorRole: "judge",
    actorUserId: judge.userId,
    event: { type: "match_time_extension_changed", reason: time.reason },
  });
  const revision = await t.run((ctx) =>
    ctx.db
      .query("matchResultRevisions")
      .withIndex("by_tournamentMatchId", (q) =>
        q.eq("tournamentMatchId", grant.matchId),
      )
      .unique(),
  );
  expect(revision).toMatchObject({
    actorRole: "scorekeeper",
    actorUserId: keeper.userId,
  });
});

test("visiting grants cannot read either private list or replace a reviewed extension", async () => {
  const { t, owner, event, visit, start } = await setup();
  const { decklists } = api.tournaments;
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    decklistRequired: true,
    format: "modern",
  });
  for (const number of [1, 2]) {
    const companion =
      number === 1 ? "Keruga, the Macrosage" : "Gyruda, Doom of Depths";
    await t
      .withIdentity(playerIdentity(number))
      .mutation(decklists.submitMyDecklist, {
        ...event,
        expectedRevision: 0,
        maindeck: [{ name: "Island", quantity: 60 }],
        sideboard: [{ name: companion, quantity: 1 }],
        companion,
      });
  }
  const judge = await visit("judge", 10);
  const keeper = await visit("scorekeeper", 11);
  const coverage = await visit("coverage", 12);
  const roundId = await start();
  const [{ match, players }] = await owner.query(rounds.listRoundPairings, {
    roundId,
  });
  const pairing = {
    matchId: match._id,
    roundId,
    tableNumber: match.tableNumber!,
    registrationIds: players.map((p) => p.playerId),
  };
  const view = await owner.query(decklists.getTableDeckCheck, pairing);
  expect(view?.players.map((p) => p.list?.companion).sort()).toEqual([
    "Gyruda, Doom of Depths",
    "Keruga, the Macrosage",
  ]);
  const review = {
    matchId: match._id,
    expectedRevision: 0,
    expectedDeckCheck: { ...pairing, revisions: [1, 1] },
  };
  // Supply even the private ids and correct revisions to isolate authorization.
  for (const visitor of [judge, keeper, coverage]) {
    expect(
      await visitor.client.query(decklists.getTableDeckCheck, pairing),
    ).toBeNull();
    expect(JSON.stringify(await visitor.read())).not.toMatch(
      /companion|Keruga|Gyruda|Island|registrationId/,
    );
    await expect(
      visitor.client.mutation(timer.setMatchTimeExtension, {
        ...review,
        ...time,
      }),
    ).rejects.toThrow("Unauthorized");
  }
  const grant = await judge.edit();
  await expect(
    judge.client.mutation(staff.grantTime, { ...grant, ...time, reason: " " }),
  ).rejects.toThrow("reason");
  await judge.client.mutation(staff.grantTime, { ...grant, ...time });
  expect(JSON.stringify(await judge.read())).not.toContain(time.reason);
  await expect(
    owner.mutation(timer.setMatchTimeExtension, { ...review, minutes: 7 }),
  ).rejects.toThrow("just changed");
  await expect(
    judge.client.mutation(timer.clearMatchTimeExtension, {
      ...review,
      expectedRevision: 1,
    }),
  ).rejects.toThrow("Unauthorized");
  await owner.mutation(timer.setMatchTimeExtension, {
    ...review,
    expectedRevision: 1,
    minutes: 7,
  });
  expect((await judge.read())?.round?.tables[0]).toMatchObject({
    minutes: 7,
    edit: null,
  });
  await owner.mutation(timer.clearMatchTimeExtension, {
    ...review,
    expectedRevision: 2,
  });
  await expect(
    judge.client.mutation(staff.grantTime, { ...grant, ...time }),
  ).rejects.toThrow("changed");
  expect((await judge.read())?.round?.tables[0]).toMatchObject({
    minutes: 0,
    edit: null,
  });
});

test("event roles cannot preview, print or approve a held standing even with the organizer's token", async () => {
  const { owner, visit, event, start, publicCode } = await setup();
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    reviewStandings: true,
    standingsAudience: "registered",
  });
  const judge = await visit("judge", 10);
  const keeper = await visit("scorekeeper", 11);
  const coverage = await visit("coverage", 12);
  const roundId = await start();
  await keeper.client.mutation(staff.recordScore, {
    ...(await keeper.edit()),
    ...score,
  });
  await owner.mutation(rounds.completeRound, { roundId });
  const approval = await owner.query(rounds.previewStandings, { roundId });
  const release = { roundId, expectedToken: approval!.token };
  for (const { client } of [judge, keeper, coverage]) {
    await expect(
      client.query(rounds.previewStandings, { roundId }),
    ).rejects.toThrow("Unauthorized");
    await expect(
      client.query(rounds.listRoundStandings, { roundId }),
    ).rejects.toThrow("Unauthorized");
    await expect(
      client.query(rounds.getRoundPrint, {
        ...event,
        roundId,
        kind: "standings",
        requestKey: "staff",
      }),
    ).rejects.toThrow("Unauthorized");
    await expect(
      client.mutation(rounds.releaseStandings, release),
    ).rejects.toThrow("Unauthorized");
  }
  await owner.mutation(rounds.releaseStandings, release);
  for (const { client } of [judge, keeper, coverage]) {
    expect(
      await client.query(api.tournaments.publicResults.getPublicStandings, {
        publicCode,
      }),
    ).toBeNull();
  }
});

test("direct links, sibling isolation and revocation during play, including a regrant", async () => {
  const { t, owner, event, sibling, visit, start } = await setup();
  const judge = await visit("judge", 10);
  const keeper = await visit("scorekeeper", 11);
  await start();
  const grant = await judge.edit();
  const entry = await keeper.edit();
  expect(await t.query(staff.board, { link: judge.link })).toBeNull();
  expect(
    await keeper.client.query(staff.board, { link: judge.link }),
  ).toBeNull();
  await expect(
    owner.mutation(staff.assign, {
      tournamentId: sibling,
      code: judge.code,
      role: "judge",
    }),
  ).rejects.toThrow("new staff code");
  await expect(
    owner.mutation(staff.revoke, {
      tournamentId: sibling,
      assignmentId: judge.assignmentId,
    }),
  ).rejects.toThrow();
  const code = await judge.client.mutation(staff.issueCode, {});
  await owner.mutation(staff.assign, {
    tournamentId: sibling,
    code,
    role: "judge",
  });
  const {
    page: [other],
  } = await judge.client.query(staff.mine, { paginationOpts });
  expect(other.name).toBe("Saturday Cup");
  const second = { tournamentId: sibling };
  await owner.mutation(lifecycle.publishTournament, second);
  await registerPlayers(t, sibling, 2);
  const secondRound = await owner.mutation(rounds.startTournament, second);
  await owner.mutation(rounds.publishPairings, { roundId: secondRound });
  await expect(
    judge.client.mutation(staff.grantTime, {
      ...grant,
      ...time,
      link: other.link,
    }),
  ).rejects.toThrow("no longer");
  await expect(
    judge.client.query(lifecycle.getTournamentSetup, { tournamentId: sibling }),
  ).rejects.toThrow("Unauthorized");
  for (const helper of [judge, keeper]) {
    await owner.mutation(staff.revoke, {
      ...event,
      assignmentId: helper.assignmentId,
    });
    expect(await helper.read()).toBeNull();
  }
  const replacement = await visit("judge", 10);
  await expect(
    judge.client.mutation(staff.grantTime, { ...grant, ...time }),
  ).rejects.toThrow("Unauthorized");
  await expect(
    keeper.client.mutation(staff.recordScore, { ...entry, ...score }),
  ).rejects.toThrow("Unauthorized");
  expect(await replacement.read()).toMatchObject({
    role: "judge",
    round: { tables: [{ minutes: 0, pending: true }] },
  });
  const { page } = await owner.query(api.tournaments.auditLog.listAuditEvents, {
    ...event,
    paginationOpts,
  });
  expect(page[1]).toMatchObject({
    actorRole: "organizer",
    event: {
      type: "event_staff_changed",
      action: "revoked",
      role: "scorekeeper",
      staffId: keeper.userId,
    },
  });
  await owner.mutation(lifecycle.cancelTournament, event);
  expect(await replacement.read()).toBeNull();
  expect(
    await t.run((ctx) => ctx.db.get("eventStaff", replacement.assignmentId)),
  ).toBeNull();
});

test("player rights survive assignment suspension, revocation and a stale score", async () => {
  const { t, owner, event, visit, start, registrationIds } = await setup();
  const helper = await visit("judge", 10);
  const keeper = await visit("scorekeeper", 11);
  const helperSeat = await helper.client.mutation(
    api.tournaments.registrations.registerSelf,
    event,
  );
  expect(await helper.read()).toBeNull();
  await owner.mutation(staff.revoke, {
    ...event,
    assignmentId: helper.assignmentId,
  });
  await start();
  expect(
    await helper.client.query(player.getMyCurrentMatch, event),
  ).toBeTruthy();
  const entry = await keeper.edit();
  const seats = await t.run((ctx) =>
    ctx.db
      .query("tournamentMatchPlayers")
      .withIndex("by_tournamentMatchId_and_playerId", (q) =>
        q.eq("tournamentMatchId", entry.matchId),
      )
      .take(2),
  );
  const number = [1, 2, 10][
    [...registrationIds, helperSeat].indexOf(seats[0].playerId)
  ];
  const participant = t.withIdentity(playerIdentity(number));
  await participant.mutation(player.reportMyMatchResult, {
    matchId: entry.matchId,
    myGameWins: 2,
    opponentGameWins: 0,
  });
  await expect(
    keeper.client.mutation(staff.recordScore, { ...entry, ...score }),
  ).rejects.toThrow("no longer");
});

test("Admin can manage, Staff can run the event but cannot delegate, archive shuts every gate", async () => {
  const { t, owner, event, organizationId, visit, start } = await setup();
  const judge = await visit("judge", 10);
  for (const [number, role] of [
    [20, "staff"],
    [21, "admin"],
  ] as const) {
    const member = t.withIdentity(playerIdentity(number));
    const userId = await member.mutation(api.users.upsertMe, {});
    await rawSeed(
      t,
      "Set up F7 membership without creating invitations",
      (ctx) =>
        ctx.db.insert("organizationMemberships", {
          organizationId,
          userId,
          role,
          status: "active",
          updatedAt: Date.now(),
        }),
    );
    expect(
      await member.query(lifecycle.getTournamentSetup, event),
    ).toBeTruthy();
    const list = await member.query(staff.manage, event);
    const revoke = member.mutation(staff.revoke, {
      ...event,
      assignmentId: judge.assignmentId,
    });
    if (role === "staff") {
      expect(list).toBeNull();
      await expect(revoke).rejects.toThrow("Unauthorized");
    } else {
      expect(list).toMatchObject([{ role: "judge", name: "Player 10" }]);
      await revoke;
      await member.mutation(staff.assign, {
        ...event,
        role: "judge",
        code: await judge.client.mutation(staff.issueCode, {}),
      });
    }
  }
  await start();
  const {
    page: [{ link }],
  } = await judge.client.query(staff.mine, { paginationOpts });
  const edit = (await judge.client.query(staff.board, { link }))!.round!
    .tables[0].edit!;
  await rawSeed(
    t,
    "Archive normally requires all events to be closed. Exercise a stale live grant.",
    (ctx) =>
      ctx.db.patch("organizations", organizationId, { status: "archived" }),
  );
  expect(await judge.client.query(staff.board, { link })).toBeNull();
  expect(
    (await judge.client.query(staff.mine, { paginationOpts })).page,
  ).toEqual([]);
  await expect(
    judge.client.mutation(staff.grantTime, { ...edit, link, ...time }),
  ).rejects.toThrow("Unauthorized");
  await expect(owner.query(staff.manage, event)).rejects.toThrow(
    "Organization not found",
  );
});

test("replacement codes, duplicate roles, a cleared grant and a republished round invalidate stale actions", async () => {
  const { t, owner, event, start, visit } = await setup();
  const judge = await visit("judge", 10);
  const keeper = await visit("scorekeeper", 11);
  const older = await judge.client.mutation(staff.issueCode, {});
  const newer = await judge.client.mutation(staff.issueCode, {});
  await expect(
    owner.mutation(staff.assign, { ...event, role: "coverage", code: older }),
  ).rejects.toThrow("new staff code");
  await expect(
    owner.mutation(staff.assign, { ...event, role: "coverage", code: newer }),
  ).rejects.toThrow("Revoke");
  await start();
  const edit = await judge.edit();
  await owner.mutation(timer.setMatchTimeExtension, {
    matchId: edit.matchId,
    ...time,
  });
  await owner.mutation(timer.clearMatchTimeExtension, {
    matchId: edit.matchId,
  });
  expect((await judge.read())?.round?.tables[0].edit).toBeNull();
  await expect(
    judge.client.mutation(staff.grantTime, { ...edit, ...time }),
  ).rejects.toThrow("changed");
  const entry = await keeper.edit();
  await owner.mutation(rounds.rewindLatestRound, event);
  expect((await keeper.read())?.round).toBeNull();
  await start();
  await expect(
    keeper.client.mutation(staff.recordScore, { ...entry, ...score }),
  ).rejects.toThrow("no longer");
  expect(
    await t.run((ctx) => ctx.db.get("tournamentMatches", entry.matchId)),
  ).toBeNull();
  expect((await keeper.edit()).matchId).not.toEqual(entry.matchId);
});

test.each([
  ["Sam Lee", "Sam Lee"],
  ["Sam Lee", "SAM  LEE"],
])(
  "scorekeepers defer indistinguishable opponents %s and %s to an organizer",
  async (first, second) => {
    const { owner, event, visit, start, registrationIds } = await setup([
      first,
      second,
    ]);
    const judge = await visit("judge", 10);
    const keeper = await visit("scorekeeper", 11);
    await start();
    const edit = await judge.edit();
    expect((await keeper.read())?.round?.tables[0]).toMatchObject({
      pending: true,
      edit: null,
    });
    await expect(
      keeper.client.mutation(staff.recordScore, {
        ...edit,
        link: keeper.link,
        ...score,
      }),
    ).rejects.toThrow("Ask an organizer");
    await owner.mutation(rounds.recordMatchResult, {
      matchId: edit.matchId,
      playerOneRegistrationId: registrationIds[0],
      playerTwoRegistrationId: registrationIds[1],
      playerOneGameWins: 2,
      playerTwoGameWins: 1,
    });
    expect((await keeper.read())?.round?.tables[0].pending).toBe(false);
    expect(await owner.query(rounds.getCurrentRound, event)).toBeTruthy();
  },
);

test("visitors see released numbers only, with no fixed requests or power to advance held tables", async () => {
  const { owner, event, visit, registrationIds } = await setup();
  const helpers = [
    await visit("judge", 10),
    await visit("scorekeeper", 11),
    await visit("coverage", 12),
  ];
  const roundId = await owner.mutation(rounds.startTournament, event);
  const prior = await owner.query(rounds.getPairingsBoard, event);
  const request = {
    registrationId: registrationIds[0],
    table: 37,
    expectedTable: null,
  };
  const { registrations } = api.tournaments;
  expect(await owner.mutation(registrations.setFixedTable, request)).toBe(true);
  for (const helper of helpers) {
    expect(await helper.read()).toEqual({
      name: "Friday Cup",
      role: expect.any(String),
      round: null,
    });
    await expect(
      helper.client.query(registrations.listRegistrationPage, {
        ...event,
        paginationOpts,
      }),
    ).rejects.toThrow("Unauthorized");
    await expect(
      helper.client.mutation(registrations.setFixedTable, {
        ...request,
        table: null,
        expectedTable: 37,
      }),
    ).rejects.toThrow("Unauthorized");
    await expect(
      helper.client.query(rounds.getPairingsBoard, event),
    ).rejects.toThrow("Unauthorized");
    await expect(
      helper.client.mutation(rounds.advance, {
        ...event,
        expectedTarget: prior.advanceTarget,
      }),
    ).rejects.toThrow("Unauthorized");
  }
  await expect(
    owner.mutation(rounds.advance, {
      ...event,
      expectedTarget: prior.advanceTarget,
    }),
  ).rejects.toThrow();
  await owner.mutation(rounds.publishPairings, { roundId });
  const released = await Promise.all(helpers.map((helper) => helper.read()));
  for (const view of released) {
    expect(view?.round?.tables[0].table).toBe(37);
    expect(JSON.stringify(view)).not.toMatch(
      /fixedTable|canSetFixedTable|registrationId|accessible/i,
    );
  }
  expect(
    await owner.mutation(registrations.setFixedTable, {
      ...request,
      table: 94,
      expectedTable: 37,
    }),
  ).toBe(false);
  expect(await Promise.all(helpers.map((helper) => helper.read()))).toEqual(
    released,
  );
});

test.each(["complete", "reset", "delete"] as const)(
  "%s retires assignments and invalidates direct links",
  async (action) => {
    const { t, owner, organizationId } = await setup();
    const { testing } = api.tournaments;
    const tournamentId = await owner.mutation(testing.createTestTournament, {
      organizationId,
      dummyPlayerCount: 4,
      roundsToGenerate: 1,
      autoStart: true,
    });
    const visitor = t.withIdentity(playerIdentity(10));
    await visitor.mutation(api.users.upsertMe, {});
    const assignmentId = await owner.mutation(staff.assign, {
      tournamentId,
      code: await visitor.mutation(staff.issueCode, {}),
      role: "coverage",
    });
    const {
      page: [grant],
    } = await visitor.query(staff.mine, { paginationOpts });
    const read = () => visitor.query(staff.board, { link: grant.link });
    expect(await read()).toMatchObject({ role: "coverage" });
    if (action === "complete") {
      await owner.mutation(testing.advanceTestRound, { tournamentId });
    } else if (action === "reset") {
      await owner.mutation(testing.resetTestTournament, { tournamentId });
    } else {
      await owner.mutation(lifecycle.deleteTournament, { tournamentId });
    }
    expect(await read()).toBeNull();
    expect((await visitor.query(staff.mine, { paginationOpts })).page).toEqual(
      [],
    );
    expect(
      await t.run((ctx) => ctx.db.get("eventStaff", assignmentId)),
    ).toBeNull();
  },
);

test("a pending cleanup blocks even a surviving link and an open form", async () => {
  const { t, event, visit, start } = await setup();
  const judge = await visit("judge", 10);
  await start();
  const form = await judge.edit();
  await rawSeed(
    t,
    "The first cleanup batch normally deletes the grant atomically",
    (ctx) =>
      ctx.db.patch("tournaments", event.tournamentId, {
        pendingCleanup: "delete",
      }),
  );
  expect(await judge.read()).toBeNull();
  await expect(
    judge.client.mutation(staff.grantTime, { ...form, ...time }),
  ).rejects.toThrow("Unauthorized");
});

test("a fresh score retires an empty flag without showing the private note", async () => {
  const { t, owner, visit, start } = await setup();
  const keeper = await visit("scorekeeper", 10);
  const roundId = await start();
  const before = await keeper.edit();
  const status = {
    roundId,
    matchId: before.matchId,
    expectedRevision: 0,
    empty: true,
    note: "Private observation",
  };
  await expect(
    keeper.client.mutation(rounds.setTableEmpty, status),
  ).rejects.toThrow("Unauthorized");
  await owner.mutation(rounds.setTableEmpty, status);
  expect(JSON.stringify(await keeper.read())).not.toMatch(
    /tableEmpty|Private observation/,
  );
  await expect(
    keeper.client.mutation(staff.recordScore, { ...before, ...score }),
  ).rejects.toThrow("changed");
  await keeper.client.mutation(staff.recordScore, {
    ...(await keeper.edit()),
    ...score,
  });
  const match = await t.run((ctx) =>
    ctx.db.get("tournamentMatches", before.matchId),
  );
  expect(match?.matchStatus).toBe("completed");
  expect(match?.tableEmpty).toBeUndefined();
});

test("staff codes are metered, expire after 15 minutes and cannot assign an active member", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    const { t, owner, event } = await setup();
    const visitor = t.withIdentity(playerIdentity(10));
    await visitor.mutation(api.users.upsertMe, {});
    const assign = (code: string) =>
      owner.mutation(staff.assign, { ...event, role: "judge", code });
    for (let i = 0; i < 9; i++) await visitor.mutation(staff.issueCode, {});
    vi.setSystemTime(Date.now() + 1000);
    const code = await visitor.mutation(staff.issueCode, {});
    await expect(visitor.mutation(staff.issueCode, {})).rejects.toMatchObject({
      data: { kind: "RateLimited", name: "eventStaffCode" },
    });
    await expect(
      assign(await owner.mutation(staff.issueCode, {})),
    ).rejects.toThrow("organization access");
    vi.setSystemTime(Date.now() + 15 * 60_000);
    await expect(assign(code)).rejects.toThrow("new staff code");
    await assign(await visitor.mutation(staff.issueCode, {}));
  } finally {
    vi.useRealTimers();
  }
});

test("a full event and an exhausted assignment budget never prevent revocation", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    const { t, owner, event, visit } = await setup();
    const first = await visit("coverage", 10);
    for (let i = 1; i < 32; i++) await visit("coverage", 10 + i);
    const visitor = t.withIdentity(playerIdentity(50));
    await visitor.mutation(api.users.upsertMe, {});
    const code = await visitor.mutation(staff.issueCode, {});
    const assign = () =>
      owner.mutation(staff.assign, { ...event, role: "judge", code });
    await expect(assign()).rejects.toMatchObject({
      data: { kind: "RateLimited", name: "assignEventStaff" },
    });
    await owner.mutation(staff.revoke, {
      ...event,
      assignmentId: first.assignmentId,
    });
    expect(await first.read()).toBeNull();
    vi.setSystemTime(Date.now() + 60_000);
    await assign();
    await expect(visit("judge", 51)).rejects.toThrow("up to 32");
    expect(await owner.query(staff.manage, event)).toHaveLength(32);
  } finally {
    vi.useRealTimers();
  }
});

test("a child tournament assignment opens neither its convention nor another tournament", async () => {
  const { t, owner, organizationId, publicCode } = await setup();
  const startDate = Date.UTC(2030, 0, 1);
  const conventionId = await owner.mutation(
    api.conventions.lifecycle.createConvention,
    {
      organizationId,
      name: "Festival",
      playerCapacity: 100,
      startDate,
      endDate: startDate + 86400000,
    },
  );
  const tournamentId = await owner.mutation(
    api.conventions.events.createTournamentForConvention,
    {
      conventionId,
      name: "Side event",
      format: "modern",
      playerCapacity: 16,
      startDate,
      phases: [{ phaseOrder: 1, phaseRoundMode: "dynamic" }],
    },
  );
  const visitor = t.withIdentity(playerIdentity(10));
  await visitor.mutation(api.users.upsertMe, {});
  await owner.mutation(staff.assign, {
    tournamentId,
    role: "coverage",
    code: await visitor.mutation(staff.issueCode, {}),
  });
  const { page } = await visitor.query(staff.mine, { paginationOpts });
  expect(page).toEqual([
    { name: "Side event", role: "coverage", link: expect.any(String) },
  ]);
  expect(await visitor.query(staff.board, { link: page[0].link })).toEqual({
    name: "Side event",
    role: "coverage",
    round: null,
  });
  const convention = await t.run((ctx) =>
    ctx.db.get("conventions", conventionId),
  );
  expect(
    await visitor.query(api.conventions.lifecycle.getManagedConvention, {
      publicCode: convention!.publicCode,
    }),
  ).toBeNull();
  expect(
    await visitor.query(lifecycle.getManagedTournament, { publicCode }),
  ).toBeNull();
});

test("email-shaped names are withheld from every visiting role and require organizer scoring", async () => {
  const { visit, start } = await setup(["walkup@club", "Avery"]);
  const judge = await visit("judge", 10);
  const keeper = await visit("scorekeeper", 11);
  const coverage = await visit("coverage", 12);
  await start();
  for (const helper of [judge, keeper, coverage]) {
    const view = await helper.read();
    expect(
      view?.round?.tables[0].players.map((player) => player.name).sort(),
    ).toEqual(["Avery", "Unnamed player"]);
    expect(JSON.stringify(view)).not.toContain("walkup@club");
  }
  expect((await keeper.read())?.round?.tables[0].edit).toBeNull();
  await expect(
    keeper.client.mutation(staff.recordScore, {
      ...(await judge.edit()),
      link: keeper.link,
      ...score,
    }),
  ).rejects.toThrow("Ask an organizer");
});

test("visiting roles see a player's username and never the real name behind it", async () => {
  const { t, visit, start } = await setup();
  await t.withIdentity(playerIdentity(1)).mutation(api.users.savePlayerNames, {
    username: "Nightfall",
    firstName: "Jane",
    lastName: "Doe",
    listedAs: "username",
  });
  const helpers = [
    await visit("judge", 10),
    await visit("scorekeeper", 11),
    await visit("coverage", 12),
  ];
  await start();
  for (const { read } of helpers) {
    const view = JSON.stringify(await read());
    expect(view).toContain("Nightfall");
    expect(view).not.toContain("Jane");
  }
});

test("all visiting roles see only the released move and cannot set or change tables", async () => {
  const { owner, event, visit } = await setup();
  const helpers = [
    await visit("judge", 10),
    await visit("scorekeeper", 11),
    await visit("coverage", 12),
  ];
  await owner.mutation(lifecycle.setStartingTable, {
    ...event,
    table: 101,
    expectedTable: null,
  });
  const roundId = await owner.mutation(rounds.startTournament, event);
  const [{ match }] = await owner.query(rounds.listRoundPairings, { roundId });
  const move = {
    roundId,
    matchId: match._id,
    from: 101,
    to: 147,
    expectedRevision: 0,
    expectedOccupant: null,
  };
  for (const helper of helpers) {
    await expect(
      helper.client.mutation(lifecycle.setStartingTable, {
        ...event,
        table: 201,
        expectedTable: 101,
      }),
    ).rejects.toThrow("Unauthorized");
    await expect(
      helper.client.mutation(rounds.changeTable, move),
    ).rejects.toThrow("Unauthorized");
    await expect(
      helper.client.query(rounds.listRoundPairings, { roundId }),
    ).rejects.toThrow("Unauthorized");
    await expect(
      helper.client.query(lifecycle.previewTournamentCopy, event),
    ).rejects.toThrow("Unauthorized");
  }
  await owner.mutation(rounds.changeTable, move);
  for (const helper of helpers)
    expect(await helper.read()).toEqual({
      name: "Friday Cup",
      role: expect.any(String),
      round: null,
    });
  await owner.mutation(rounds.publishPairings, { roundId });
  const retry = { ...move, from: 147, to: 201, expectedRevision: 1 };
  await expect(owner.mutation(rounds.changeTable, retry)).rejects.toThrow(
    /published/,
  );
  for (const helper of helpers) {
    const view = await helper.read();
    expect(view?.round?.tables.map((t) => t.table)).toEqual([147]);
    expect(JSON.stringify(view)).not.toMatch(
      /startingTable|fixedTable|nextManualTable|pairingRevision/,
    );
    await expect(
      helper.client.mutation(rounds.changeTable, retry),
    ).rejects.toThrow("Unauthorized");
  }
});

test("future numbering invalidates draw reviews without retiring live visiting forms", async () => {
  const { owner, event, visit, start } = await setup();
  const judge = await visit("judge", 10);
  const keeper = await visit("scorekeeper", 11);
  const board = () => owner.query(rounds.getPairingsBoard, event);
  const change = (expectedTable: number | null, table: number) =>
    owner.mutation(lifecycle.setStartingTable, {
      ...event,
      expectedTable,
      table,
    });
  const advance = (expectedTarget: string) =>
    owner.mutation(rounds.advance, { ...event, expectedTarget });
  const before = await board();
  await change(null, 101);
  await expect(advance(before.advanceTarget)).rejects.toThrow(
    "Review the next step",
  );
  const roundId = await start();
  const live = await board();
  const grant = await judge.edit();
  const entry = await keeper.edit();
  await change(101, 201);
  expect((await board()).advanceTarget).toBe(live.advanceTarget);
  expect(await judge.edit()).toEqual(grant);
  expect(await keeper.edit()).toEqual(entry);
  await keeper.client.mutation(staff.recordScore, { ...entry, ...score });
  await owner.mutation(rounds.completeRound, { roundId });
  const next = await board();
  expect(next.nextStep.kind).toBe("generateNextRound");
  await change(201, 301);
  await expect(advance(next.advanceTarget)).rejects.toThrow(
    "Review the next step",
  );
});
