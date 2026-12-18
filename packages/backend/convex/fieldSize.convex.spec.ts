import { expect, test } from "vitest";
import { api } from "./_generated/api";
import { finalStandingForRegistration } from "./model/playerResults";
import {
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
    // Reopen the quarterfinal. Rename and drop a qualifier while the
    // invalidated snapshot is still newer than the promoted Swiss standings.
    await playOutCurrentRound(t, tournamentId);
    await owner.mutation(rounds.generateNextRound, event);
    await owner.mutation(rounds.rewindLatestRound, event);
    const leader = ranking[0];
    const renamed = t.withIdentity({
      ...playerIdentity(registrationIds.indexOf(leader) + 1),
      name: "Changed name",
    });
    await renamed.mutation(api.users.upsertMe, {});
    await owner.mutation(api.tournaments.registrations.dropRegistration, {
      registrationId: leader,
    });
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
