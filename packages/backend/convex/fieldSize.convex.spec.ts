import { expect, test } from "vitest";
import { api } from "./_generated/api";
import {
  organizerIdentity,
  playerIdentity,
  playOutCurrentRound,
  seedTournamentWithPlayers,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

const { rounds, player } = api.tournaments;

test("natural registration through a full cut, rewind and redraw preserves registration streams", async () => {
  const t = createConvexTest(true);
  const owner = t.withIdentity(organizerIdentity);
  const entrant = t.withIdentity(playerIdentity(1));
  const { tournamentId, registrationIds } = await seedTournamentWithPlayers(t, {
    name: "Full field",
    playerCount: 2048,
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
  });
  const event = { tournamentId };
  const roundId = await owner.mutation(rounds.startTournament, event);
  await playOutCurrentRound(t, tournamentId);
  const swiss = await owner.query(rounds.listRoundStandings, { roundId });
  const ranking = swiss.map((row) => row.standing.playerId);
  expect(ranking).toHaveLength(2048);
  async function cut() {
    const { advanceTarget } = await owner.query(rounds.getPairingsBoard, event);
    await owner.mutation(rounds.advance, {
      ...event,
      expectedTarget: advanceTarget,
    });
    const opener = await owner.query(rounds.getCurrentRound, event);
    // convex-test does not charge a query per patch/delete as the local
    // backend does. Assert that the bounded cut snapshot was used too.
    expect(
      await t.run(
        async (ctx) => (await ctx.db.get(roundId))?.cutEliminations?.length,
      ),
    ).toBe(2040);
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
    expect(released!.rows).toHaveLength(2048);
    expect(
      released!.rows.every(
        (r, i) => r.registrationStatus === (i < 8 ? "active" : "eliminated"),
      ),
    ).toBe(true);
    return seats;
  }
  const bracket = await cut();
  expect(await owner.mutation(rounds.rewindLatestRound, event)).toBe(roundId);
  const invalidated = await t.run((ctx) => ctx.db.get(roundId));
  expect(invalidated?.retainedStandings).toBe(true);
  expect(invalidated?.cutEliminations).toBeUndefined();
  expect(await owner.query(rounds.listRoundStandings, { roundId })).toEqual([]);
  expect(await entrant.query(player.getLatestStandings, event)).toBeNull();
  expect((await owner.query(rounds.getPairingsBoard, event)).field.active).toBe(
    2048,
  );
  await owner.mutation(rounds.completeRound, { roundId });
  expect(await cut()).toEqual(bracket);
  await t.run(async (ctx) => {
    const id = ranking.at(-1)!;
    const events = await ctx.db
      .query("domainEvents")
      .withIndex("by_stream_and_version", (q) => q.eq("stream", id))
      .take(5);
    expect(
      events.map((e) => [
        e.version,
        e.fact.kind === "participation_changed" ? e.fact.status : e.fact.kind,
      ]),
    ).toEqual([
      [1, "confirmed"],
      [2, "eliminated"],
      [3, "active"],
      [4, "eliminated"],
    ]);
    expect((await ctx.db.get(id))?.factVersion).toBe(4);
  });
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
  expect(promoted?.roundNumber).toBe(1);
  expect(promoted?.rows[0]).toMatchObject({
    name: "Changed name",
    registrationStatus: "dropped",
  });
  expect(promoted?.rows.at(-1)?.registrationStatus).toBe("eliminated");
}, 120000);
