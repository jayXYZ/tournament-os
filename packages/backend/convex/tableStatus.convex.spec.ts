import { expect, test } from "vitest";

import { api } from "./_generated/api";
import {
  organizerDrop,
  organizerIdentity,
  playerIdentity,
  playOutCurrentRound,
  rawSeed,
  reviewAndDrop,
  seedTournamentWithPlayers,
} from "./specHelpers";
import { createConvexTest, expectTalliesMatch } from "./specHelpers.runtime";

const { rounds, timer, player, lifecycle, testing, auditLog } = api.tournaments;

async function liveTables(playerCount = 2, autoPublishPairings = true) {
  const t = createConvexTest();
  const owner = t.withIdentity(organizerIdentity);
  const { tournamentId, registrationIds } = await seedTournamentWithPlayers(t, {
    name: "Tables",
    playerCount,
    autoPublishPairings,
  });
  const roundId = await owner.mutation(rounds.startTournament, {
    tournamentId,
  });
  const rows = await owner.query(rounds.listRoundPairings, { roundId });
  const tables = rows.filter(({ match }) => match.tableNumber !== undefined);
  const matchId = tables[0].match._id;
  const mark = { matchId, roundId, expectedRevision: 0, empty: true };
  const board = () => owner.query(rounds.getPairingsBoard, { tournamentId });
  const enter = ({ match, players }: (typeof tables)[number]) =>
    owner.mutation(rounds.recordMatchResult, {
      matchId: match._id,
      playerOneRegistrationId: players[0].playerId,
      playerTwoRegistrationId: players[1].playerId,
      playerOneGameWins: 2,
      playerTwoGameWins: 0,
    });
  const journal = {
    tournamentId,
    paginationOpts: { numItems: 25, cursor: null },
  };
  const changes = async () =>
    (await owner.query(auditLog.listAuditEvents, journal)).page
      .filter(({ event }) => event.type === "table_status_changed")
      .reverse();
  return {
    t,
    owner,
    registrationIds,
    tournamentId,
    roundId,
    rows,
    tables,
    mark,
    board,
    enter,
    changes,
    journal,
  };
}

test("empty tables stay outstanding through reopen and re-mark, even as the last missing result", async () => {
  const {
    t,
    owner,
    tournamentId,
    roundId,
    tables,
    mark,
    board,
    enter,
    changes,
  } = await liveTables(20);
  await owner.mutation(timer.startTimer, { tournamentId });
  await owner.mutation(timer.setMatchTimeExtension, {
    matchId: mark.matchId,
    minutes: 5,
  });
  for (const row of tables.slice(1, 8)) await enter(row);
  const before = await board();
  await expect(
    owner.mutation(rounds.setTableEmpty, { ...mark, note: "x".repeat(501) }),
  ).rejects.toThrow(/500/);
  await owner.mutation(rounds.setTableEmpty, {
    ...mark,
    note: "  Check slip  ",
  });
  const after = await board();
  expect(after.liveRound).toMatchObject({
    tableCount: 10,
    resultsIn: 7,
    activeTableCount: 2,
  });
  expect(after.nextStep).toMatchObject({
    ready: false,
    reason: "3 matches still need a result",
  });
  expect(after.tournament.roundTimer).toEqual(before.tournament.roundTimer);
  expect(after.field).toEqual(before.field);
  const [flagged] = await owner.query(rounds.listRoundPairings, { roundId });
  expect(flagged.match).toMatchObject({
    tableEmpty: true,
    tableStatusRevision: 1,
    matchStatus: "upcoming",
    timeExtension: { extensionMs: 300000 },
  });
  expect(flagged.players).toEqual(tables[0].players);
  expect(flagged.match.currentResultRevisionId).toBeUndefined();
  expect(JSON.stringify(flagged)).not.toContain("Check slip");
  const reopen = { ...mark, empty: false, expectedRevision: 1 };
  await owner.mutation(rounds.setTableEmpty, { ...reopen, note: "   " });
  expect((await board()).liveRound?.activeTableCount).toBe(3);
  await expect(owner.mutation(rounds.setTableEmpty, mark)).rejects.toThrow(
    /changed/,
  );
  await owner.mutation(rounds.setTableEmpty, { ...mark, expectedRevision: 2 });
  await expect(owner.mutation(rounds.setTableEmpty, reopen)).rejects.toThrow(
    /changed/,
  );
  expect((await changes()).map((row) => row.event)).toEqual([
    expect.objectContaining({
      matchId: mark.matchId,
      roundId,
      tableNumber: 1,
      empty: true,
      note: "Check slip",
    }),
    {
      type: "table_status_changed",
      matchId: mark.matchId,
      roundId,
      roundNumber: 1,
      tableNumber: 1,
      empty: false,
    },
    expect.objectContaining({ empty: true }),
  ]);
  for (const row of tables.slice(8)) await enter(row);
  expect((await board()).liveRound).toMatchObject({
    resultsIn: 9,
    activeTableCount: 0,
  });
  await expect(
    owner.mutation(rounds.completeRound, { roundId }),
  ).rejects.toThrow(/need results/);
  await enter(tables[0]);
  await owner.mutation(rounds.completeRound, { roundId });
  await owner.mutation(rounds.generateNextRound, { tournamentId });
  expect((await board()).liveRound?.activeTableCount).toBe(10);
  await playOutCurrentRound(t, tournamentId);
});

test("only the organizer projections change, including when players already have a drop confirmation", async () => {
  const { t, owner, tournamentId, roundId, mark, board } = await liveTables();
  const viewer = t.withIdentity(playerIdentity(1));
  const { publicCode } = (await board()).tournament;
  const read = () =>
    Promise.all([
      viewer.query(player.getMyCurrentMatch, { tournamentId }),
      viewer.query(player.getMyMatchHistory, { tournamentId }),
      t.query(api.tournaments.publicResults.getPublicMatches, {
        publicCode,
        roundId,
      }),
      owner.query(rounds.getRoundPrint, {
        tournamentId,
        roundId,
        kind: "pairings",
        requestKey: "preview",
      }),
    ]);
  const before = await read();
  expect(before[0].kind).toBe("match");
  expect(before[2]?.matches).toHaveLength(1);
  expect(before[3]?.kind).toBe("pairings");
  await owner.mutation(rounds.setTableEmpty, { ...mark, note: "staff only" });
  expect(await read()).toEqual(before);
  await viewer.mutation(player.dropSelf, {
    tournamentId,
    expectedDropToken: before[0].dropToken!,
  });
  expect(
    await t.run((ctx) => ctx.db.get("tournamentMatches", mark.matchId)),
  ).not.toHaveProperty("tableEmpty");
  // The standings sheet becomes available only after round completion.
  await owner.mutation(rounds.completeRound, { roundId });
  const standings = await owner.query(rounds.getRoundPrint, {
    tournamentId,
    roundId,
    kind: "standings",
    requestKey: "preview",
  });
  expect(standings?.kind).toBe("standings");
  expect(JSON.stringify(standings)).not.toMatch(
    /tableEmpty|tableStatusRevision|staff only/,
  );
});

test.each(["report", "staff", "drop", "self-drop"])(
  "%s clears the flag with one result and a correction cannot restore it",
  async (source) => {
    const { t, owner, mark, tables, enter, tournamentId, changes } =
      await liveTables();
    const viewer = t.withIdentity(playerIdentity(1));
    await owner.mutation(rounds.setTableEmpty, mark);
    if (source === "report") {
      await viewer.mutation(player.reportMyMatchResult, {
        matchId: mark.matchId,
        myGameWins: 2,
        opponentGameWins: 1,
      });
    } else if (source === "drop") {
      await organizerDrop(owner, tables[0].players[0].playerId);
    } else if (source === "self-drop") {
      await reviewAndDrop(viewer, tournamentId);
    } else {
      await enter(tables[0]);
    }
    const match = await t.run((ctx) =>
      ctx.db.get("tournamentMatches", mark.matchId),
    );
    expect(match?.currentResultKind).toBe(
      source.includes("drop") ? "concession" : "played",
    );
    expect(match).not.toHaveProperty("tableEmpty");
    const revisions = await t.run((ctx) =>
      ctx.db
        .query("matchResultRevisions")
        .withIndex("by_tournamentMatchId", (q) =>
          q.eq("tournamentMatchId", mark.matchId),
        )
        .take(2),
    );
    expect(revisions.map((r) => r._id)).toEqual([
      match?.currentResultRevisionId,
    ]);
    await expect(
      owner.mutation(rounds.setTableEmpty, {
        ...mark,
        empty: false,
        expectedRevision: 1,
      }),
    ).rejects.toThrow(/awaiting/);
    await enter(tables[0]);
    expect(
      await t.run((ctx) => ctx.db.get("tournamentMatches", mark.matchId)),
    ).not.toHaveProperty("tableEmpty");
    expect(await changes()).toHaveLength(1);
  },
);

test("a held round, bye, mismatched round and report that wins the race all refuse the flag", async () => {
  const {
    owner,
    t,
    mark,
    roundId,
    rows,
    tournamentId,
    changes,
    registrationIds,
  } = await liveTables(3, false);
  await expect(owner.mutation(rounds.setTableEmpty, mark)).rejects.toThrow(
    /published/,
  );
  await owner.mutation(rounds.publishPairings, { roundId });
  const bye = rows.find((row) => row.match.tableNumber === undefined)!;
  await expect(
    owner.mutation(rounds.setTableEmpty, { ...mark, matchId: bye.match._id }),
  ).rejects.toThrow(/awaiting/);
  const { organizationId } = (
    await owner.query(lifecycle.getTournamentSetup, { tournamentId })
  ).tournament;
  const other = await owner.mutation(testing.createTestTournament, {
    organizationId,
    autoStart: true,
  });
  const foreign = await owner.query(rounds.getCurrentRound, {
    tournamentId: other,
  });
  await expect(
    owner.mutation(rounds.setTableEmpty, { ...mark, roundId: foreign!._id }),
  ).rejects.toThrow(/current round/);
  const first = rows.find((row) => row.match._id === mark.matchId)!.players[0];
  const viewer = t.withIdentity(
    playerIdentity(registrationIds.indexOf(first.playerId) + 1),
  );
  await viewer.mutation(player.reportMyMatchResult, {
    matchId: mark.matchId,
    myGameWins: 2,
    opponentGameWins: 0,
  });
  await expect(owner.mutation(rounds.setTableEmpty, mark)).rejects.toThrow(
    /awaiting/,
  );
  await owner.mutation(rounds.completeRound, { roundId });
  await expect(owner.mutation(rounds.setTableEmpty, mark)).rejects.toThrow(
    /in progress/,
  );
  expect(await changes()).toHaveLength(0);
});

test("rewind discards flags and stale requests, cancellation retires them, and the journal survives both", async () => {
  const { owner, t, tournamentId, mark, board, changes } = await liveTables();
  await owner.mutation(rounds.setTableEmpty, mark);
  expect((await board()).rewind.eligible).toBe(true);
  await owner.mutation(rounds.rewindLatestRound, { tournamentId });
  expect(
    await t.run((ctx) => ctx.db.get("tournamentMatches", mark.matchId)),
  ).toBeNull();
  const roundId = await owner.mutation(rounds.startTournament, {
    tournamentId,
  });
  const [{ match }] = await owner.query(rounds.listRoundPairings, { roundId });
  expect(match.tableNumber).toBe(1);
  expect(match.tableEmpty).toBeUndefined();
  expect(match.tableStatusRevision).toBeUndefined();
  await expect(owner.mutation(rounds.setTableEmpty, mark)).rejects.toThrow(
    /not found/,
  );
  const again = { ...mark, roundId, matchId: match._id };
  await owner.mutation(rounds.setTableEmpty, again);
  await owner.mutation(lifecycle.cancelTournament, { tournamentId });
  await expectTalliesMatch(t, tournamentId);
  expect(
    await t.run((ctx) => ctx.db.get("tournamentMatches", match._id)),
  ).not.toHaveProperty("tableEmpty");
  await expect(owner.mutation(rounds.setTableEmpty, again)).rejects.toThrow(
    /not in progress/,
  );
  expect(await changes()).toHaveLength(2);
});

test.each(["staff", "admin"] as const)(
  "%s access is checked on every save and read and competing edits are refused",
  async (role) => {
    const { t, owner, mark, board, journal, changes } = await liveTables();
    const { organizationId } = (await board()).tournament;
    const identity = playerIdentity(1);
    const member = t.withIdentity(identity);
    // Owning another organization confers no rights to this match.
    await member.mutation(api.organizations.createOrganizerOrganization, {
      name: "Other club",
    });
    async function denied() {
      await expect(member.mutation(rounds.setTableEmpty, mark)).rejects.toThrow(
        /Unauthorized/,
      );
      await expect(
        member.query(rounds.listRoundPairings, { roundId: mark.roundId }),
      ).rejects.toThrow(/Unauthorized/);
      await expect(
        member.query(auditLog.listAuditEvents, journal),
      ).rejects.toThrow(/Unauthorized/);
    }
    await denied();
    await owner.mutation(api.organizations.inviteMember, {
      organizationId,
      email: identity.email,
      role,
    });
    await denied();
    await member.mutation(api.users.upsertMe, {});
    const { membership } = await member.query(api.organizations.getById, {
      organizationId,
    });
    await member.mutation(rounds.setTableEmpty, mark);
    await expect(owner.mutation(rounds.setTableEmpty, mark)).rejects.toThrow(
      /changed/,
    );
    await expect(
      owner.mutation(rounds.setTableEmpty, { ...mark, expectedRevision: 1 }),
    ).rejects.toThrow(/changed/);
    await owner.mutation(rounds.setTableEmpty, {
      ...mark,
      expectedRevision: 1,
      empty: false,
      note: "Playing",
    });
    const events = await changes();
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({
      actorUserId: membership.userId,
      actorRole: "organizer",
      _creationTime: expect.any(Number),
    });
    expect(events[1].event).toMatchObject({ empty: false, note: "Playing" });
    await rawSeed(t, "No public membership revocation mutation", (ctx) =>
      ctx.db.patch("organizationMemberships", membership._id, {
        status: "inactive",
      }),
    );
    await denied();
  },
);

test("test-event simulated results clear empty flags", async () => {
  const { owner, t, board } = await liveTables();
  const { organizationId } = (await board()).tournament;
  const tournamentId = await owner.mutation(testing.createTestTournament, {
    organizationId,
    autoStart: true,
  });
  const round = await owner.query(rounds.getCurrentRound, { tournamentId });
  const roundId = round!._id;
  if (round!.pairingsPublishedAt === undefined)
    await owner.mutation(rounds.publishPairings, { roundId });
  const [{ match }] = await owner.query(rounds.listRoundPairings, { roundId });
  await owner.mutation(rounds.setTableEmpty, {
    matchId: match._id,
    roundId,
    empty: true,
    expectedRevision: 0,
  });
  await owner.mutation(testing.generateTestRoundResults, {
    tournamentId,
    roundId,
  });
  const stored = await t.run((ctx) =>
    ctx.db.get("tournamentMatches", match._id),
  );
  expect(stored?.currentResultKind).toBe("played");
  expect(stored).not.toHaveProperty("tableEmpty");
});
