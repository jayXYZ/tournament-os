import { expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import { rankedRegistrationsForPairing } from "./model/pairing";
import { finalStandingForRegistration } from "./model/playerResults";
import { recomputeStatsThroughRound } from "./model/standings";
import {
  rawSeed,
  reviewAndDrop,
  organizerDrop,
  organizerIdentity,
  playerIdentity,
  playOutCurrentRound,
  seedTournamentWithPlayers,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

const { rounds, player } = api.tournaments;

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
      const { advanceTarget } = await owner.query(
        rounds.getPairingsBoard,
        event,
      );
      await owner.mutation(rounds.advance, {
        ...event,
        expectedTarget: advanceTarget,
      });
      const opener = await owner.query(rounds.getCurrentRound, event);
      // convex-test does not charge a query per patch/delete as the local
      // backend does. Assert that the bounded cut snapshot was used too.
      expect(
        await t.run(
          async (ctx) =>
            (await ctx.db.get(roundId))?.cutEliminations?.length ?? 0,
        ),
      ).toBe(large ? playerCount - 8 : 0);
      const matches = await owner.query(rounds.listRoundPairings, {
        roundId: opener!._id,
      });
      const seats = matches.map((row) => row.players.map((p) => p.playerId));
      expect(new Set(seats.flat())).toEqual(new Set(ranking.slice(0, 8)));
      expect(
        (await entrant.query(player.getLatestStandings, event))!.rows.every(
          (r) => r.registrationStatus === "active",
        ),
      ).toBe(true);
      await owner.mutation(rounds.publishPairings, { roundId: opener!._id });
      const released = await entrant.query(player.getLatestStandings, event);
      expect(released!.rows).toHaveLength(playerCount);
      expect(
        released!.rows.every(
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
        expect((await ctx.db.get(id))?.factVersion).toBe(version);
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
    const profileStanding = () =>
      t.run((ctx) =>
        finalStandingForRegistration(ctx, tournamentId, ranking[0]),
      );
    await expectStream(1);
    const bracket = await cut();
    await expectStream(2);
    expect((await publicResults())?.standings?.rows).toHaveLength(playerCount);
    expect(await profileStanding()).toMatchObject({ rank: 1 });
    expect(await owner.mutation(rounds.rewindLatestRound, event)).toBe(roundId);
    await expectStream(3);
    const invalidated = await t.run((ctx) => ctx.db.get(roundId));
    expect(invalidated?.retainedStandings).toBe(large ? true : undefined);
    expect(invalidated?.cutEliminations).toBeUndefined();
    // Prove the large snapshot still exists while every read path ignores it.
    expect(
      await t.run(async (ctx) => !!(await ctx.db.get(swiss[0].standing._id))),
    ).toBe(large);
    expect(await owner.query(rounds.listRoundStandings, { roundId })).toEqual(
      [],
    );
    expect(await publicResults()).toEqual({ standings: null });
    expect(
      (await t.query(api.users.getPublicPlayerResults, profile)).page,
    ).toEqual([]);
    expect(await profileStanding()).toBeNull();
    expect(await entrant.query(player.getLatestStandings, event)).toBeNull();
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
    expect(
      (await entrant.query(player.getLatestStandings, event))?.rows[0].name,
    ).toBe("Before rewind");
    // Rename again and drop while the invalidated snapshot is newer than
    // the promoted Swiss standings.
    const renamed = t.withIdentity({
      ...identity,
      name: "Changed name",
    });
    await renamed.mutation(api.users.upsertMe, {});
    await organizerDrop(owner, leader);
    const promoted = await entrant.query(player.getLatestStandings, event);

    expect(
      (await t.query(api.users.getPublicPlayerResults, profile)).page,
    ).toEqual([]);
    expect(await profileStanding()).toMatchObject({
      rank: 1,
      matchPoints: swiss[0].standing.matchPoints,
      matchWins: swiss[0].standing.matchWins,
    });
    for (const visible of [promoted, (await publicResults())?.standings]) {
      expect(visible?.roundNumber).toBe(1);
      expect(visible?.rows).toHaveLength(playerCount);
      expect(visible?.rows[0]).toMatchObject({
        name: "Changed name",
        registrationStatus: "dropped",
      });
      expect(visible?.rows.at(-1)?.registrationStatus).toBe("eliminated");
    }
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
  const roundId = await owner.mutation(rounds.startTournament, event);
  await playOutCurrentRound(t, tournamentId);

  async function snapshot() {
    const rows = await owner.query(rounds.listRoundStandings, { roundId });
    expect(rows).toHaveLength(2048);
    return rows.map(({ standing, registrationStatus }, index) => {
      const status = index < 1024 ? "active" : "eliminated";
      expect(registrationStatus).toBe(status);
      expect(standing.participationStatus).toBe(status);
      expect(standing.playoffStatus).toBe(status);
      expect(standing.eliminatedBeforeRound).toBe(false);
      return standing.playerId;
    });
  }
  const original = await snapshot();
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
  await owner.mutation(rounds.completeRound, { roundId });
  expect(await snapshot()).toEqual(original);
  expect(await retainedCount()).toBe(2048);
  expect(
    (await t.run((ctx) => ctx.db.get(roundId)))?.retainedStandings,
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
      match: !!(await ctx.db.get(bye.match._id)),
      revision: !!(await ctx.db.get(bye.match.currentResultRevisionId!)),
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
        registrations: [(await ctx.db.get(id))!],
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

test("consecutive rewinds promote a live standing ahead of two invalid snapshots", async () => {
  const t = createConvexTest(true);
  const owner = t.withIdentity(organizerIdentity);
  const { tournamentId, registrationIds } = await seedTournamentWithPlayers(t, {
    name: "Successive rewinds",
    playerCount: 1025,
    autoPublishPairings: false,
    phases: [{ phaseOrder: 1, phaseRoundMode: "fixed", phaseTotalRounds: 4 }],
  });
  const event = { tournamentId };
  const first = await owner.mutation(rounds.startTournament, event);
  await playOutCurrentRound(t, tournamentId);
  const second = await owner.mutation(rounds.generateNextRound, event);
  await playOutCurrentRound(t, tournamentId);
  const third = await owner.mutation(rounds.generateNextRound, event);
  const draw = await owner.query(rounds.listRoundPairings, { roundId: third });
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
  vi.useFakeTimers();
  try {
    expect(await owner.mutation(rounds.rewindLatestRound, event)).toBe(third);
    expect(await owner.mutation(rounds.rewindLatestRound, event)).toBe(second);
    const renamed = t.withIdentity({
      ...playerIdentity(registrationIds.indexOf(id) + 1),
      name: "Live",
    });
    await renamed.mutation(api.users.upsertMe, {});
    await organizerDrop(owner, id);
    expect(await row(third)).toEqual(stale);
    expect((await row(second))?.playerName).not.toBe("Live");
    expect(await row(first)).toMatchObject({
      playerName: "Live",
      participationStatus: "dropped",
    });
    const posted = await renamed.query(player.getLatestStandings, event);
    expect(posted?.roundNumber).toBe(1);
    expect(posted?.rows.find((r) => r.isMe)).toMatchObject({
      name: "Live",
      registrationStatus: "dropped",
    });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await row(third)).toBeNull();
    expect(await renamed.query(player.getLatestStandings, event)).toEqual(
      posted,
    );
  } finally {
    vi.useRealTimers();
  }
}, 120000);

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
    expect(await t.run((ctx) => ctx.db.get(first))).toBeNull();
    expect(await t.run((ctx) => ctx.db.get(loser))).toMatchObject({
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

test("a late admission and more than 1,024 Swiss byes rewind without leaving playable history", async () => {
  const t = createConvexTest(true);
  const owner = t.withIdentity(organizerIdentity);
  const { tournamentId, registrationIds } = await seedTournamentWithPlayers(t, {
    name: "Manual byes",
    playerCount: 1025,
    autoPublishPairings: false,
    phases: [{ phaseOrder: 1, phaseRoundMode: "fixed", phaseTotalRounds: 4 }],
  });
  const event = { tournamentId };
  await owner.mutation(api.tournaments.lifecycle.updateTournamentSetup, {
    ...event,
    playerCapacity: 1026,
  });
  const first = await owner.mutation(rounds.startTournament, event);
  await playOutCurrentRound(t, tournamentId);
  const second = await owner.mutation(rounds.generateNextRound, event);
  await playOutCurrentRound(t, tournamentId);
  const roundId = await owner.mutation(rounds.generateNextRound, event);
  const draw = await owner.query(rounds.listRoundPairings, { roundId });
  for (const { match, players } of draw) {
    if (players.length === 1) continue;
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
  if (admitted.kind !== "admitted") throw new Error("Expected late admission");
  const byes = await owner.query(rounds.listRoundPairings, { roundId });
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
    expect(await owner.mutation(rounds.rewindLatestRound, event)).toBe(second);
    expect(await t.run((ctx) => ctx.db.get(match._id))).not.toBeNull();
    await expect(
      owner.mutation(rounds.breakPairing, { matchId: match._id }),
    ).rejects.toThrow("Match not found");
    expect(await entrant.query(player.getMyMatchHistory, event)).toHaveLength(
      2,
    );
    // Force the match-history fallback while the retired bye still exists.
    const byeCount = await t.run(async (ctx) => {
      const [ranked] = await rankedRegistrationsForPairing(ctx, {
        registrations: [(await ctx.db.get(seat.playerId))!],
        previousRoundId: roundId,
      });
      return ranked.byeCount;
    });
    expect(byeCount).toBe(prior.byeCount);
    const promoted = await owner.query(rounds.listRoundStandings, {
      roundId: first,
    });
    expect(promoted).toHaveLength(1026);
    const published = await entrant.query(player.getLatestStandings, event);
    expect(published?.roundNumber).toBe(1);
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
    const latest = await entrant.query(player.getLatestStandings, event);
    expect(latest?.roundNumber).toBe(2);
    expect(latest?.rows).toHaveLength(1026);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(await entrant.query(player.getLatestStandings, event)).toEqual(
      latest,
    );
    expect(await t.run((ctx) => ctx.db.get(match._id))).toBeNull();
    expect(
      await t.run((ctx) => ctx.db.get(match.currentResultRevisionId!)),
    ).toBeNull();
    expect(
      await owner.query(rounds.listRoundPairings, { roundId: fresh }),
    ).toEqual(replacement);
  } finally {
    vi.useRealTimers();
  }
}, 120000);
