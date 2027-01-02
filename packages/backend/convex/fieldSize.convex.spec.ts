import { expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import { rankedRegistrationsForPairing } from "./model/pairing";
import { profileStanding } from "./model/playerResults";
import { recomputeStatsThroughRound } from "./model/standings";
import { createSeededRandom } from "./model/random";
import {
  generateTestResults,
  simulatedMatchResult,
  SIMULATED_RESULTS_PER_BATCH,
} from "./model/testing";
import {
  rawSeed,
  reviewAndDrop,
  organizerDrop,
  organizerIdentity,
  playerIdentity,
  playOutCurrentRound,
  seedOrganizer,
  seedTournamentWithPlayers,
  playerStandings,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

const { rounds, player, testing } = api.tournaments;

test.each([17, 2048])(
  "%i natural registrations preserve fact versions and visible standings across cut, rewind and redraw",
  async (playerCount) => {
    const large = playerCount === 2048;
    const t = createConvexTest(true);
    const owner = t.withIdentity(organizerIdentity);
    const entrant = t.withIdentity(playerIdentity(1));
    const { tournamentId, registrationIds } = await seedTournamentWithPlayers(
      t,
      {
        name: "Full field",
        playerCount,
        autoPublishPairings: false,
        phases: [
          {
            phaseOrder: 1,
            phaseRoundMode: "fixed",
            phaseTotalRounds: 1,
            phaseCutoff: { kind: "top_X_players", playerCount: 8 },
          },
          {
            phaseOrder: 2,
            phaseType: "single_elimination",
            phaseRoundMode: "dynamic",
          },
        ],
      },
    );
    const event = { tournamentId };
    const roundId = await owner.mutation(rounds.startTournament, event);
    await playOutCurrentRound(t, tournamentId);
    const swiss = await owner.query(rounds.listRoundStandings, { roundId });
    const ranking = swiss.map((row) => row.standing.playerId);
    expect(ranking).toHaveLength(playerCount);
    async function cut() {
      const before = await playerStandings(entrant, event);
      expect(before!.rows).toHaveLength(playerCount);
      const { advanceTarget } = await owner.query(
        rounds.getPairingsBoard,
        event,
      );
      await owner.mutation(rounds.advance, {
        ...event,
        expectedTarget: advanceTarget,
      });
      const opener = await owner.query(rounds.getCurrentRound, event);
      const matches = await owner.query(rounds.listRoundPairings, {
        roundId: opener!._id,
      });
      const seats = matches.map((row) => row.players.map((p) => p.playerId));
      expect(new Set(seats.flat())).toEqual(new Set(ranking.slice(0, 8)));
      // Held or published, the cut leaves the round's standings alone.
      expect(await playerStandings(entrant, event)).toEqual(before);
      await owner.mutation(rounds.publishPairings, { roundId: opener!._id });
      expect(await playerStandings(entrant, event)).toEqual(before);
      const managed = await owner.query(rounds.listRoundStandings, { roundId });
      expect(
        managed.every(
          (r, i) => r.registrationStatus === (i < 8 ? "active" : "eliminated"),
        ),
      ).toBe(true);
      return seats;
    }
    async function expectStream(version: number) {
      await t.run(async (ctx) => {
        const id = ranking.at(-1)!;
        const events = await ctx.db
          .query("domainEvents")
          .withIndex("by_stream_and_version", (q) => q.eq("stream", id))
          .take(5);
        expect(
          events.map((e) => [
            e.version,
            e.fact.kind === "participation_changed"
              ? e.fact.status
              : e.fact.kind,
          ]),
        ).toEqual(
          [
            [1, "confirmed"],
            [2, "eliminated"],
            [3, "active"],
            [4, "eliminated"],
          ].slice(0, version),
        );
        expect(
          (await ctx.db.get("tournamentRegistrations", id))?.factVersion,
        ).toBe(version);
      });
    }
    const { tournament } = await owner.query(
      api.tournaments.lifecycle.getTournamentSetup,
      event,
    );
    const publicResults = () =>
      t.query(api.tournaments.publicResults.getPublicStandings, {
        publicCode: tournament.publicCode,
      });
    const profile = {
      publicCode: String((await entrant.query(api.users.me, {}))!.publicCode),
      paginationOpts: { numItems: 10, cursor: null },
    };
    const leaderStanding = () =>
      t.run(async (ctx) =>
        profileStanding(
          ctx,
          (await ctx.db.get("tournaments", tournamentId))!,
          ranking[0],
        ),
      );
    await expectStream(1);
    const bracket = await cut();
    await expectStream(2);
    expect((await publicResults())?.standings?.rows).toHaveLength(playerCount);
    expect(await leaderStanding()).toMatchObject({ rank: 1 });
    expect(await owner.mutation(rounds.rewindLatestRound, event)).toBe(roundId);
    await expectStream(3);
    const invalidated = await t.run((ctx) =>
      ctx.db.get("tournamentRounds", roundId),
    );
    expect(invalidated?.retainedStandings).toBe(large ? true : undefined);
    // Prove the large snapshot still exists while every read path ignores it.
    expect(
      await t.run(
        async (ctx) =>
          !!(await ctx.db.get("roundStandings", swiss[0].standing._id)),
      ),
    ).toBe(large);
    expect(await owner.query(rounds.listRoundStandings, { roundId })).toEqual(
      [],
    );
    expect(await publicResults()).toEqual({ standings: null });
    expect(
      (await t.query(api.users.getPublicPlayerResults, profile)).page,
    ).toEqual([]);
    expect(await leaderStanding()).toBeNull();
    expect(await playerStandings(entrant, event)).toBeNull();
    expect(
      (await owner.query(rounds.getPairingsBoard, event)).field.active,
    ).toBe(playerCount);
    await owner.mutation(rounds.completeRound, { roundId });
    expect(await cut()).toEqual(bracket);
    await expectStream(4);
    // A rename before rewind has reached only the quarterfinal standings.
    await playOutCurrentRound(t, tournamentId);
    await owner.mutation(rounds.generateNextRound, event);
    const leader = ranking[0];
    const identity = playerIdentity(registrationIds.indexOf(leader) + 1);
    await t
      .withIdentity({ ...identity, name: "Before rewind" })
      .mutation(api.users.upsertMe, {});
    await owner.mutation(rounds.rewindLatestRound, event);
    expect((await publicResults())?.standings?.rows[0].name).toBe(
      "Before rewind",
    );
    expect((await playerStandings(entrant, event))?.rows[0].name).toBe(
      "Before rewind",
    );
    // Rename again and drop while the invalidated snapshot is newer than
    // the promoted Swiss standings.
    const renamed = t.withIdentity({
      ...identity,
      name: "Changed name",
    });
    await renamed.mutation(api.users.upsertMe, {});
    await organizerDrop(owner, leader);
    const promoted = await playerStandings(entrant, event);

    expect(
      (await t.query(api.users.getPublicPlayerResults, profile)).page,
    ).toEqual([]);
    expect(await leaderStanding()).toMatchObject({
      rank: 1,
      matchPoints: swiss[0].standing.matchPoints,
      matchWins: swiss[0].standing.matchWins,
    });
    for (const visible of [promoted, (await publicResults())?.standings]) {
      expect(visible?.roundNumber).toBe(1);
      expect(visible?.rows).toHaveLength(playerCount);
      expect(visible?.rows[0].name).toBe("Changed name");
      expect(visible?.rows.map((r) => r.matchPoints)).toEqual(
        swiss.map((r) => r.standing.matchPoints),
      );
    }
    const managed = await owner.query(rounds.listRoundStandings, { roundId });
    expect(managed[0].registrationStatus).toBe("dropped");
    expect(managed.at(-1)?.registrationStatus).toBe("eliminated");
  },
  120000,
);

test("a full opening bracket can be completed again after rewinding round two", async () => {
  const t = createConvexTest(true);
  const owner = t.withIdentity(organizerIdentity);
  const { tournamentId } = await seedTournamentWithPlayers(t, {
    name: "Bracket first",
    playerCount: 2048,
    phases: [
      {
        phaseOrder: 1,
        phaseType: "single_elimination",
        phaseRoundMode: "dynamic",
      },
    ],
  });
  const event = { tournamentId };
  await owner.mutation(api.tournaments.lifecycle.updateTournamentSetup, {
    ...event,
    reviewStandings: true,
  });
  const roundId = await owner.mutation(rounds.startTournament, event);
  await playOutCurrentRound(t, tournamentId);

  async function snapshot() {
    const rows = await owner.query(rounds.listRoundStandings, { roundId });
    expect(rows).toHaveLength(2048);
    return rows.map(({ standing, registrationStatus }, index) => {
      const status = index < 1024 ? "active" : "eliminated";
      expect(registrationStatus).toBe(status);
      expect(standing.playoffStatus).toBe(status);
      return standing.playerId;
    });
  }
  const original = await snapshot();
  const entrant = t.withIdentity(playerIdentity(1));
  const standings = () => playerStandings(entrant, event);
  const preview = () => owner.query(rounds.previewStandings, { roundId });
  const release = (expectedToken: string) =>
    owner.mutation(rounds.releaseStandings, { roundId, expectedToken });
  const approval = (await preview())!;
  expect(await standings()).toBeNull();
  await release(approval.token);
  const approved = await standings();
  expect(approved?.rows).toHaveLength(2048);
  await owner.mutation(rounds.generateNextRound, event);
  expect(await owner.mutation(rounds.rewindLatestRound, event)).toBe(roundId);
  expect((await owner.query(rounds.getPairingsBoard, event)).field.active).toBe(
    2048,
  );
  expect(await owner.query(rounds.listRoundStandings, { roundId })).toEqual([]);
  // convex-test does not charge for every patch or delete. Also check
  // the bound on outstanding deletes before the 1,024 departures recur.
  const retainedCount = () =>
    t.run(
      async (ctx) =>
        (
          await ctx.db
            .query("roundStandings")
            .withIndex("by_tournamentRoundId_and_rank", (q) =>
              q.eq("tournamentRoundId", roundId),
            )
            .take(2049)
        ).length,
    );
  expect(await retainedCount()).toBe(1536);
  expect(
    (await t.run((ctx) => ctx.db.get("tournamentRounds", roundId)))
      ?.standingsRelease,
  ).toBeUndefined();
  expect(await preview()).toBeNull();
  expect(await standings()).toBeNull();
  await owner.mutation(rounds.completeRound, { roundId });
  expect(await snapshot()).toEqual(original);
  expect(await retainedCount()).toBe(2048);
  const first = await t.run((ctx) =>
    ctx.db
      .query("roundStandings")
      .withIndex("by_tournamentRoundId_and_rank", (q) =>
        q.eq("tournamentRoundId", roundId),
      )
      .first(),
  );
  expect(first?.released).toBeUndefined();
  expect(await standings()).toBeNull();
  await expect(release(approval.token)).rejects.toThrow(/changed/);
  await release((await preview())!.token);
  const again = await standings();
  expect(again).toEqual({ ...approved, version: expect.any(String) });
  expect(again?.version).not.toBe(approved?.version);
  expect(
    (await t.run((ctx) => ctx.db.get("tournamentRounds", roundId)))
      ?.retainedStandings,
  ).toBeUndefined();
  await owner.mutation(rounds.generateNextRound, event);
  expect((await owner.query(rounds.getCurrentRound, event))?.roundNumber).toBe(
    2,
  );
}, 120000);

test("a Swiss restart ignores retired seats and survives their scheduled deletion", async () => {
  const t = createConvexTest(true);
  const owner = t.withIdentity(organizerIdentity);
  const { tournamentId, registrationIds } = await seedTournamentWithPlayers(t, {
    name: "Swiss recovery",
    playerCount: 1025,
  });
  const event = { tournamentId };
  const old = await owner.mutation(rounds.startTournament, event);
  const rows = await owner.query(rounds.listRoundPairings, { roundId: old });
  const bye = rows.find((r) => r.players[0].isBye)!;
  const id = bye.players[0].playerId;
  const entrant = t.withIdentity(
    playerIdentity(registrationIds.indexOf(id) + 1),
  );
  const history = () => entrant.query(player.getMyMatchHistory, event);
  const retired = () =>
    t.run(async (ctx) => ({
      seats: (
        await ctx.db
          .query("tournamentMatchPlayers")
          .withIndex(
            "by_tournamentRoundId_and_tournamentMatchId_and_playerId",
            (q) => q.eq("tournamentRoundId", old),
          )
          .take(1026)
      ).length,
      match: !!(await ctx.db.get("tournamentMatches", bye.match._id)),
      revision: !!(await ctx.db.get(
        "matchResultRevisions",
        bye.match.currentResultRevisionId!,
      )),
    }));
  vi.useFakeTimers();
  try {
    expect(await owner.mutation(rounds.rewindLatestRound, event)).toBeNull();
    expect(await retired()).toEqual({
      seats: 1025,
      match: false,
      revision: true,
    });
    expect(await history()).toEqual([]);
    const fresh = await owner.mutation(rounds.startTournament, event);
    const replacement = await owner.query(rounds.listRoundPairings, {
      roundId: fresh,
    });
    const newBye = replacement.find((r) => r.players[0].isBye)!;
    expect(newBye.players[0].playerId).toBe(id);
    expect(newBye.match._id).not.toBe(bye.match._id);
    expect(await entrant.query(player.getMyCurrentMatch, event)).toMatchObject({
      kind: "match",
      match: { _id: newBye.match._id },
    });
    expect(await history()).toMatchObject([{ isBye: true, roundNumber: 1 }]);
    // No cumulative snapshot yet. Both history paths must count only the new bye.
    const stats = await t.run(async (ctx) =>
      (await recomputeStatsThroughRound(ctx, tournamentId, 1)).get(id),
    );
    expect(stats).toMatchObject({ byeCount: 1, matchWins: 1, opponentIds: [] });
    const pairingHistory = await t.run(async (ctx) => {
      const [ranked] = await rankedRegistrationsForPairing(ctx, {
        registrations: [(await ctx.db.get("tournamentRegistrations", id))!],
        previousRoundId: fresh,
      });
      return {
        byeCount: ranked.byeCount,
        opponentIds: [...ranked.opponentIds],
      };
    });
    expect(pairingHistory).toEqual({ byeCount: 1, opponentIds: [] });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await retired()).toEqual({
      seats: 0,
      match: false,
      revision: false,
    });
    expect(
      await owner.query(rounds.listRoundPairings, { roundId: fresh }),
    ).toEqual(replacement);
  } finally {
    vi.useRealTimers();
  }
}, 120000);

test("Swiss cleanup preserves the prior approval and current names until a fresh release", async () => {
  const t = createConvexTest(true);
  const owner = t.withIdentity(organizerIdentity);
  const entrant = t.withIdentity(playerIdentity(1));
  const { tournamentId } = await seedTournamentWithPlayers(t, {
    name: "Reviewed recovery",
    playerCount: 1025,
    autoPublishPairings: false,
  });
  const event = { tournamentId };
  await owner.mutation(api.tournaments.lifecycle.updateTournamentSetup, {
    ...event,
    reviewStandings: true,
  });
  const { tournament } = await owner.query(
    api.tournaments.lifecycle.getTournamentSetup,
    event,
  );
  const mine = () => playerStandings(entrant, event);
  const first = await owner.mutation(rounds.startTournament, event);
  const approve = async (roundId: typeof first) => {
    const preview = await owner.query(rounds.previewStandings, { roundId });
    await owner.mutation(rounds.releaseStandings, {
      roundId,
      expectedToken: preview!.token,
    });
  };
  await playOutCurrentRound(t, tournamentId);
  await approve(first);
  const original = (await mine())!;
  const expected = original.rows.map((row) =>
    row.isMe ? { ...row, name: "Current" } : row,
  );
  async function expectFirst() {
    expect(await mine()).toEqual({ ...original, rows: expected });
    const page = await t.query(
      api.tournaments.publicResults.getPublicStandings,
      {
        publicCode: tournament.publicCode,
      },
    );
    expect(page?.standings?.roundNumber).toBe(1);
    expect(page?.standings?.rows).toEqual(
      expected.map(({ isMe: _isMe, ...row }) => row),
    );
  }
  const second = await owner.mutation(rounds.generateNextRound, event);
  await playOutCurrentRound(t, tournamentId);
  await approve(second);
  const third = await owner.mutation(rounds.generateNextRound, event);
  await t
    .withIdentity({ ...playerIdentity(1), name: "Current" })
    .mutation(api.users.upsertMe, {});
  expect((await mine())?.roundNumber).toBe(2);
  const retiredSeat = () =>
    t.run((ctx) =>
      ctx.db
        .query("tournamentMatchPlayers")
        .withIndex(
          "by_tournamentRoundId_and_tournamentMatchId_and_playerId",
          (q) => q.eq("tournamentRoundId", third),
        )
        .first(),
    );
  vi.useFakeTimers();
  try {
    expect(await owner.mutation(rounds.rewindLatestRound, event)).toBe(second);
    expect(await retiredSeat()).not.toBeNull();
    await expectFirst();
    await owner.mutation(rounds.completeRound, { roundId: second });
    await expectFirst();
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await retiredSeat()).toBeNull();
    await expectFirst();
    await approve(second);
    expect((await mine())?.roundNumber).toBe(2);
  } finally {
    vi.useRealTimers();
  }
}, 120000);

test("retired seats cannot crowd a live match out of the history limit", async () => {
  const t = createConvexTest(true);
  const { tournamentId, registrationIds } = await seedTournamentWithPlayers(t, {
    name: "History",
    playerCount: 2,
  });
  const event = { tournamentId };
  const owner = t.withIdentity(organizerIdentity);
  const entrant = t.withIdentity(playerIdentity(1));
  const old = await owner.mutation(rounds.startTournament, event);
  const [{ match }] = await owner.query(rounds.listRoundPairings, {
    roundId: old,
  });
  await owner.mutation(rounds.rewindLatestRound, event);
  await rawSeed(
    t,
    "Simulate a backlog larger than a full history without running 128 full-field rewinds",
    async (ctx) => {
      for (let i = 0; i < 128; i++)
        await ctx.db.insert("tournamentMatchPlayers", {
          tournamentRoundId: old,
          tournamentMatchId: match._id,
          playerId: registrationIds[0],
          isBye: true,
          updatedAt: match.updatedAt,
        });
    },
  );
  const fresh = await owner.mutation(rounds.startTournament, event);
  const [replacement] = await owner.query(rounds.listRoundPairings, {
    roundId: fresh,
  });
  expect(await entrant.query(player.getMyCurrentMatch, event)).toMatchObject({
    kind: "match",
    match: { _id: replacement.match._id },
  });
  expect(await entrant.query(player.getMyMatchHistory, event)).toMatchObject([
    { roundNumber: 1, isBye: false },
  ]);
});

test.each([false, true])(
  "consecutive rewinds promote live standings ahead of two invalid snapshots (review %s)",
  async (reviewStandings) => {
    const t = createConvexTest(true);
    const owner = t.withIdentity(organizerIdentity);
    const { tournamentId, registrationIds } = await seedTournamentWithPlayers(
      t,
      {
        name: "Successive rewinds",
        playerCount: 1025,
        autoPublishPairings: false,
        phases: [
          { phaseOrder: 1, phaseRoundMode: "fixed", phaseTotalRounds: 4 },
        ],
      },
    );
    const event = { tournamentId };
    if (reviewStandings) {
      await owner.mutation(api.tournaments.lifecycle.updateTournamentSetup, {
        ...event,
        reviewStandings: true,
      });
    }
    const { tournament } = await owner.query(
      api.tournaments.lifecycle.getTournamentSetup,
      event,
    );
    const publicStandings = async () =>
      (
        await t.query(api.tournaments.publicResults.getPublicStandings, {
          publicCode: tournament.publicCode,
        })
      )?.standings;
    const first = await owner.mutation(rounds.startTournament, event);
    async function release(roundId: typeof first) {
      if (reviewStandings) {
        const preview = await owner.query(rounds.previewStandings, { roundId });
        await owner.mutation(rounds.releaseStandings, {
          roundId,
          expectedToken: preview!.token,
        });
      }
      return (await publicStandings())!;
    }
    await playOutCurrentRound(t, tournamentId);
    const firstTable = await release(first);
    const second = await owner.mutation(rounds.generateNextRound, event);
    await playOutCurrentRound(t, tournamentId);
    const secondTable = await release(second);
    const third = await owner.mutation(rounds.generateNextRound, event);
    const draw = await owner.query(rounds.listRoundPairings, {
      roundId: third,
    });
    for (const {
      players: [, loser],
    } of draw) {
      if (!loser) continue;
      const entrant = t.withIdentity(
        playerIdentity(registrationIds.indexOf(loser.playerId) + 1),
      );
      await reviewAndDrop(entrant, tournamentId);
    }
    await owner.mutation(rounds.completeRound, { roundId: third });
    expect((await release(third)).roundNumber).toBe(3);
    await owner.mutation(rounds.generateNextRound, event);
    const id = draw[0].players[0].playerId;
    const row = (roundId: typeof first) =>
      t.run((ctx) =>
        ctx.db
          .query("roundStandings")
          .withIndex("by_tournamentRoundId_and_playerId", (q) =>
            q.eq("tournamentRoundId", roundId).eq("playerId", id),
          )
          .unique(),
      );
    const stale = await row(third);
    expect(stale).not.toBeNull();
    const profile = () =>
      t.run(async (ctx) =>
        profileStanding(
          ctx,
          (await ctx.db.get("tournaments", tournamentId))!,
          id,
        ),
      );
    const identity = playerIdentity(registrationIds.indexOf(id) + 1);
    const entrant = t.withIdentity(identity);
    async function expectApproval(table: typeof firstTable) {
      if (!reviewStandings) return;
      expect(await publicStandings()).toEqual(table);
      const mine = (await playerStandings(entrant, event))!;
      expect(mine.roundNumber).toBe(table.roundNumber);
      expect(mine.rows.map(({ isMe: _isMe, ...values }) => values)).toEqual(
        table.rows,
      );
      const me = mine.rows.find((r) => r.isMe)!;
      expect(await profile()).toMatchObject({
        provisionalRound: table.roundNumber,
        rank: me.rank,
        matchPoints: me.matchPoints,
        registrationStatus: "active",
      });
    }
    vi.useFakeTimers();
    try {
      expect(await owner.mutation(rounds.rewindLatestRound, event)).toBe(third);
      await expectApproval(secondTable);
      expect(await owner.mutation(rounds.rewindLatestRound, event)).toBe(
        second,
      );
      await expectApproval(firstTable);
      expect(
        await t.run((ctx) => ctx.db.get("tournamentRounds", third)),
      ).toBeNull();
      expect(
        (await t.run((ctx) => ctx.db.get("tournamentRounds", second)))
          ?.standingsRelease,
      ).toBeUndefined();
      const originalName = (await row(first))!.playerName;
      const renamed = t.withIdentity({
        ...identity,
        name: "Live",
      });
      await renamed.mutation(api.users.upsertMe, {});
      await organizerDrop(owner, id);
      expect(await row(third)).toEqual(stale);
      expect((await row(second))?.playerName).not.toBe("Live");
      expect((await row(first))?.playerName).toBe("Live");
      const posted = await playerStandings(renamed, event);
      expect(posted?.roundNumber).toBe(1);
      expect(posted?.rows.find((r) => r.isMe)?.name).toBe("Live");
      const current = {
        ...firstTable,
        rows: firstTable.rows.map((r) =>
          r.name === originalName ? { ...r, name: "Live" } : r,
        ),
      };
      await expectApproval(current);
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      expect(await row(third)).toBeNull();
      expect(await row(second)).not.toBeNull();
      await expectApproval(current);
      expect(await playerStandings(renamed, event)).toEqual(posted);
    } finally {
      vi.useRealTimers();
    }
  },
  120000,
);

test("rewinding a reopened bracket retires retained standings with the automatic results", async () => {
  const t = createConvexTest(true);
  const owner = t.withIdentity(organizerIdentity);
  // The smallest field with retained standings fills 1,024 bracket matches
  // with one contested table. The loser drops to finish it automatically.
  const { tournamentId } = await seedTournamentWithPlayers(t, {
    name: "Bracket recovery",
    playerCount: 1025,
    phases: [
      {
        phaseOrder: 1,
        phaseType: "single_elimination",
        phaseRoundMode: "dynamic",
      },
    ],
  });
  const event = { tournamentId };
  const first = await owner.mutation(rounds.startTournament, event);
  const draw = await owner.query(rounds.listRoundPairings, { roundId: first });
  const loser = draw.find((r) => r.players.length === 2)!.players[1].playerId;
  await organizerDrop(owner, loser);
  await owner.mutation(rounds.completeRound, { roundId: first });
  await owner.mutation(rounds.generateNextRound, event);
  const retained = () =>
    t.run((ctx) =>
      ctx.db
        .query("roundStandings")
        .withIndex("by_tournamentRoundId_and_rank", (q) =>
          q.eq("tournamentRoundId", first),
        )
        .take(1026),
    );
  vi.useFakeTimers();
  try {
    expect(await owner.mutation(rounds.rewindLatestRound, event)).toBe(first);
    const rows = await retained();
    expect(rows).toHaveLength(513);
    expect(
      await owner.query(rounds.listRoundStandings, { roundId: first }),
    ).toEqual([]);
    expect(await owner.mutation(rounds.rewindLatestRound, event)).toBeNull();
    expect(await retained()).toEqual(rows);
    expect(
      await t.run((ctx) => ctx.db.get("tournamentRounds", first)),
    ).toBeNull();
    expect(
      await t.run((ctx) => ctx.db.get("tournamentRegistrations", loser)),
    ).toMatchObject({
      participationStatus: "dropped",
    });
    const fresh = await owner.mutation(rounds.startTournament, event);
    const replacement = await owner.query(rounds.listRoundPairings, {
      roundId: fresh,
    });
    expect(replacement).toHaveLength(512);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await retained()).toEqual([]);
    expect(
      await owner.query(rounds.listRoundPairings, { roundId: fresh }),
    ).toEqual(replacement);
  } finally {
    vi.useRealTimers();
  }
}, 120000);

test.each([false, true])(
  "a late admission and more than 1,024 Swiss byes rewind without leaving playable history (review %s)",
  async (reviewStandings) => {
    const t = createConvexTest(true);
    const owner = t.withIdentity(organizerIdentity);
    const { tournamentId, registrationIds } = await seedTournamentWithPlayers(
      t,
      {
        name: "Manual byes",
        playerCount: 1027,
        autoPublishPairings: false,
        phases: [
          { phaseOrder: 1, phaseRoundMode: "fixed", phaseTotalRounds: 4 },
        ],
      },
    );
    const event = { tournamentId };
    await owner.mutation(api.tournaments.lifecycle.updateTournamentSetup, {
      ...event,
      playerCapacity: 1028,
      reviewStandings,
    });
    const first = await owner.mutation(rounds.startTournament, event);
    await playOutCurrentRound(t, tournamentId);
    const approval = reviewStandings
      ? (await owner.query(rounds.previewStandings, {
          roundId: first,
        }))!
      : null;
    if (approval)
      await owner.mutation(rounds.releaseStandings, {
        roundId: first,
        expectedToken: approval.token,
      });
    const second = await owner.mutation(rounds.generateNextRound, event);
    await playOutCurrentRound(t, tournamentId);
    const roundId = await owner.mutation(rounds.generateNextRound, event);
    const draw = await owner.query(rounds.listRoundPairings, { roundId });
    // Keep one contested table among the 1,025 byes. Rewind must
    // delete that match immediately even as the byes await cleanup.
    const contested = draw.find((r) => r.players.length === 2)!.match;
    for (const { match, players } of draw) {
      if (players.length === 1 || match._id === contested._id) continue;
      await owner.mutation(rounds.breakPairing, { matchId: match._id });
      for (const seat of players)
        await owner.mutation(rounds.assignBye, {
          roundId,
          registrationId: seat.playerId,
        });
    }
    const args = { ...event, player: { displayName: "Late Guest" } };
    const { registrations } = api.tournaments;
    const admitted = await owner.mutation(registrations.admitLatePlayer, {
      ...args,
      expected: await owner.query(registrations.previewLateEntry, args),
      reason: "Late arrival",
    });
    if (admitted.kind !== "admitted")
      throw new Error("Expected late admission");
    const edited = await owner.query(rounds.listRoundPairings, { roundId });
    const byes = edited.filter((r) => r.match.currentResultKind === "bye");
    expect(byes).toHaveLength(1025);
    const {
      match,
      players: [seat],
    } = byes[0];
    const entrant = t.withIdentity(
      playerIdentity(registrationIds.indexOf(seat.playerId) + 1),
    );
    const snapshot = await owner.query(rounds.listRoundStandings, {
      roundId: second,
    });
    const prior = snapshot.find(
      (r) => r.standing.playerId === seat.playerId,
    )!.standing;
    vi.useFakeTimers();
    try {
      expect(await owner.mutation(rounds.rewindLatestRound, event)).toBe(
        second,
      );
      expect(
        await t.run((ctx) => ctx.db.get("tournamentMatches", contested._id)),
      ).toBeNull();
      expect(
        await t.run((ctx) => ctx.db.get("tournamentMatches", match._id)),
      ).not.toBeNull();
      await expect(
        owner.mutation(rounds.breakPairing, { matchId: match._id }),
      ).rejects.toThrow("Match not found");
      expect(await entrant.query(player.getMyMatchHistory, event)).toHaveLength(
        2,
      );
      // Force the match-history fallback while the retired bye still exists.
      const byeCount = await t.run(async (ctx) => {
        const [ranked] = await rankedRegistrationsForPairing(ctx, {
          registrations: [
            (await ctx.db.get("tournamentRegistrations", seat.playerId))!,
          ],
          previousRoundId: roundId,
        });
        return ranked.byeCount;
      });
      expect(byeCount).toBe(prior.byeCount);
      const promoted = await owner.query(rounds.listRoundStandings, {
        roundId: first,
      });
      expect(promoted).toHaveLength(1028);
      const published = await playerStandings(entrant, event);
      expect(published?.roundNumber).toBe(1);
      if (approval)
        expect(published?.rows.map(({ isMe: _isMe, ...row }) => row)).toEqual(
          approval.rows,
        );
      else
        expect(published?.rows.map((row) => row.name)).toEqual(
          promoted.map((row) => row.playerName),
        );
      expect(
        promoted.find((r) => r.standing.playerId === admitted.registrationId)
          ?.standing.matchLosses,
      ).toBe(1);
      await owner.mutation(rounds.completeRound, { roundId: second });
      const fresh = await owner.mutation(rounds.generateNextRound, event);
      const replacement = await owner.query(rounds.listRoundPairings, {
        roundId: fresh,
      });
      expect(
        replacement.flatMap((r) => r.players.map((p) => p.playerId)),
      ).toContain(admitted.registrationId);
      const latest = await playerStandings(entrant, event);
      if (reviewStandings) expect(latest).toEqual(published);
      else {
        expect(latest?.roundNumber).toBe(2);
        expect(latest?.rows).toHaveLength(1028);
      }
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      expect(await playerStandings(entrant, event)).toEqual(latest);
      expect(
        await t.run((ctx) => ctx.db.get("tournamentMatches", match._id)),
      ).toBeNull();
      expect(
        await t.run((ctx) =>
          ctx.db.get("matchResultRevisions", match.currentResultRevisionId!),
        ),
      ).toBeNull();
      expect(
        await owner.query(rounds.listRoundPairings, { roundId: fresh }),
      ).toEqual(replacement);
    } finally {
      vi.useRealTimers();
    }
  },
  120000,
);

// Starts a synthetic field on its first round.
async function startTestField(
  t: ReturnType<typeof createConvexTest>,
  dummyPlayerCount: number,
) {
  const { organizationId } = await seedOrganizer(t);
  const owner = t.withIdentity(organizerIdentity);
  const tournamentId = await owner.mutation(testing.createTestTournament, {
    organizationId,
    name: "Simulated field",
    dummyPlayerCount,
    roundsToGenerate: 1,
    seed: 971,
    autoStart: true,
  });
  const event = { tournamentId };
  const round = (await owner.query(rounds.getCurrentRound, event))!;
  const results = async () =>
    (await owner.query(rounds.listRoundPairings, { roundId: round._id }))
      .map(({ match, players }) => ({
        table: match.tableNumber,
        status: match.matchStatus,
        wins: Object.fromEntries(
          players.map((seat) => [seat.playerName, seat.gameWins]),
        ),
      }))
      .sort((a, b) => a.table! - b.table!);
  return { owner, event, round, results };
}

test("simulated results for 2,048 players take several transactions and match a single pass", async () => {
  vi.useFakeTimers();
  try {
    // Without transaction limits, one pass can score the whole round.
    const whole = createConvexTest();
    const expected = await startTestField(whole, 2048);
    await whole.run(async (ctx) => {
      const { done } = await generateTestResults(
        ctx,
        (await ctx.db.get("tournaments", expected.event.tournamentId))!,
        expected.round,
      );
      expect(done).toBe(true);
    });

    const t = createConvexTest(true);
    const { owner, event, results } = await startTestField(t, 2048);
    await owner.mutation(testing.generateTestRoundResults, event);
    const first = (await results()).filter((r) => r.status === "completed");
    expect(first).toHaveLength(SIMULATED_RESULTS_PER_BATCH);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const scored = await results();
    expect(scored).toHaveLength(1024);
    expect(scored.every((r) => r.status === "completed")).toBe(true);
    expect(scored).toEqual(await expected.results());
  } finally {
    vi.useRealTimers();
  }
}, 120000);

test("the first player paired takes the first simulated score, whatever the IDs", async () => {
  const t = createConvexTest();
  const { owner, event, round, results } = await startTestField(t, 64);
  const seats = await t.run((ctx) =>
    ctx.db
      .query("tournamentMatchPlayers")
      .withIndex(
        "by_tournamentRoundId_and_tournamentMatchId_and_playerId",
        (q) => q.eq("tournamentRoundId", round._id),
      )
      .collect(),
  );
  seats.sort((a, b) => a._creationTime - b._creationTime);
  const pairs = seats.flatMap((one, i) => (i % 2 ? [] : [[one, seats[i + 1]]]));
  // ID order would seat some of these pairs the other way round.
  expect(pairs.some(([one, two]) => one.playerId > two.playerId)).toBe(true);
  await owner.mutation(testing.generateTestRoundResults, event);
  const random = createSeededRandom(971 + 1000);
  const expected = pairs.map(([one, two]) => {
    const score = simulatedMatchResult(random, { bestOf: 3 });
    return {
      [one.playerName!]: score.playerOneGameWins,
      [two.playerName!]: score.playerTwoGameWins,
    };
  });
  expect((await results()).map((row) => row.wins)).toEqual(expected);
});

test.each([
  ["cancelling", api.tournaments.lifecycle.cancelTournament],
  ["resetting", testing.resetTestTournament],
])(
  "%s an event stops the rest of its simulated results",
  async (action, stop) => {
    vi.useFakeTimers();
    try {
      const t = createConvexTest(true);
      const { owner, event, results } = await startTestField(
        t,
        SIMULATED_RESULTS_PER_BATCH * 2 + 2,
      );
      await owner.mutation(testing.generateTestRoundResults, event);
      const open = async () =>
        (await results()).filter((r) => r.status !== "completed").length;
      expect(await open()).toBe(1);
      await owner.mutation(stop, event);
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      // A reset deletes the round.
      if (action === "cancelling") expect(await open()).toBe(1);
      // The scorer also refuses such an event, but by failing its job.
      const jobs = await t.run((ctx) =>
        ctx.db.system.query("_scheduled_functions").collect(),
      );
      const batches = jobs.filter((job) =>
        job.name.includes("continueTestRoundResults"),
      );
      expect(batches.map((job) => job.state.kind)).toEqual(["success"]);
    } finally {
      vi.useRealTimers();
    }
  },
  120000,
);
