import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import {
  adjudicate,
  BRACKET_ONLY,
  currentPairings,
  seedStartedTournament,
} from "./adjudicationFixtures.runtime";
import { analyzeProgression } from "./model/progression";
import { standingsForKey } from "./model/publicResults";
import { standingsHistory, standingsInRankOrder } from "./model/standings";
import {
  organizerDrop,
  organizerIdentity,
  playerIdentity,
  playOutCurrentRound,
  rawSeed,
  seedTournamentWithPlayers,
  storedStandings,
} from "./specHelpers";
import {
  createConvexTest,
  expectOnlyCurrentStandings,
  expectTalliesMatch,
} from "./specHelpers.runtime";

// What a full field relies on: standings replaced as whole snapshots, round
// progress counted beside the matches, seats and standings deleted afterwards
// in batches, and round lists that load in parts.

const { draft, lifecycle, player, publicResults, rounds } = api.tournaments;

type T = ReturnType<typeof createConvexTest>;
type Pairings = Awaited<ReturnType<typeof currentPairings>>;

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const settle = (t: T) => t.finishAllScheduledFunctions(vi.runAllTimers);

const score = (
  { match, players }: Pairings[number],
  playerOneGameWins: number,
  playerTwoGameWins: number,
) => ({
  matchId: match._id,
  playerOneRegistrationId: players[0].playerId,
  playerTwoRegistrationId: players[1].playerId,
  playerOneGameWins,
  playerTwoGameWins,
});

test("every way a match changes keeps the round's tallies exact", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedTournamentWithPlayers(t, {
    name: "Tallied",
    playerCount: 13,
    autoPublishPairings: false,
    phases: [{ phaseOrder: 1, phaseRoundMode: "fixed", phaseTotalRounds: 3 }],
  });
  const owner = t.withIdentity(organizerIdentity);
  const args = { tournamentId };
  const exact = () => expectTalliesMatch(t, tournamentId);
  await owner.mutation(rounds.startTournament, args);
  await exact();

  // Hand-edited while held: break two tables, pair one, award the other byes.
  const held = (await currentPairings(t, tournamentId)).filter(
    ({ players }) => players.length === 2,
  );
  const roundId = held[0].match.tournamentRoundId;
  for (const { match } of held.slice(0, 2)) {
    await owner.mutation(rounds.breakPairing, { matchId: match._id });
    await exact();
  }
  const [[a, b], [c, d]] = held.map(({ players }) =>
    players.map(({ playerId }) => playerId),
  );
  // The board counts them without reading a match, so results never reach it.
  await t.run(async (ctx) => {
    const tournament = (await ctx.db.get("tournaments", tournamentId))!;
    const db = new Proxy(ctx.db, {
      get(target, name) {
        if (name !== "query") return Reflect.get(target, name);
        return (table: Parameters<typeof target.query>[0]) => {
          expect(table).not.toBe("tournamentMatches");
          expect(table).not.toBe("tournamentMatchPlayers");
          return target.query(table);
        };
      },
    });
    const { facts } = await analyzeProgression({ ...ctx, db }, tournament);
    expect(facts.unpairedActiveCount).toBe(4);
  });
  await owner.mutation(rounds.pairPlayers, {
    roundId,
    playerOneRegistrationId: a,
    playerTwoRegistrationId: c,
  });
  await exact();
  for (const registrationId of [b, d]) {
    await owner.mutation(rounds.assignBye, { roundId, registrationId });
    await exact();
  }
  await owner.mutation(rounds.publishPairings, { roundId });

  // Live: an empty table, results, a correction, a drop and penalties.
  const pairings = await currentPairings(t, tournamentId);
  const tables = pairings.filter(({ players }) => players.length === 2);
  const byes = pairings.filter(({ players }) => players.length === 1);
  const setEmpty = async (empty: boolean, expectedRevision: number) => {
    await owner.mutation(rounds.setTableEmpty, {
      roundId,
      matchId: tables[0].match._id,
      expectedRevision,
      empty,
    });
    await exact();
  };
  await setEmpty(true, 0);
  await owner.mutation(rounds.recordMatchResult, score(tables[0], 2, 0));
  await exact();
  await owner.mutation(rounds.recordMatchResult, score(tables[0], 1, 2));
  await exact();
  await organizerDrop(owner, tables[1].players[0].playerId);
  await exact();
  for (const decision of [
    {
      kind: "dq" as const,
      registrationId: tables[2].players[0].playerId,
      reason: "Private",
    },
    {
      kind: "dq" as const,
      registrationId: byes[0].players[0].playerId,
      reason: "Private",
    },
    {
      kind: "dq" as const,
      registrationId: tables[0].players[1].playerId,
      reason: "Private",
    },
    {
      kind: "forfeit" as const,
      matchId: tables[3].match._id,
      registrationId: tables[3].players[0].playerId,
    },
  ]) {
    await adjudicate(owner, decision);
    await exact();
  }

  await playOutCurrentRound(t, tournamentId);
  await owner.mutation(rounds.generateNextRound, args);
  await exact();
  await owner.mutation(rounds.rewindLatestRound, args);
  await exact();
  await settle(t);
  await exact();
  // The discarded round took its tallies with it.
  await t.run(async (ctx) => {
    const rows = await ctx.db.query("matchTallies").collect();
    expect(new Set(rows.map((row) => row.tournamentRoundId))).toEqual(
      new Set([roundId]),
    );
  });
});

test("walkovers and byes of a bracket are tallied", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedStartedTournament(t, 7, BRACKET_ONLY);
  const owner = t.withIdentity(organizerIdentity);
  await expectTalliesMatch(t, tournamentId);
  await playOutCurrentRound(t, tournamentId);
  await owner.mutation(rounds.generateNextRound, { tournamentId });
  await expectTalliesMatch(t, tournamentId);
  await owner.mutation(rounds.rewindLatestRound, { tournamentId });
  await settle(t);
  await expectTalliesMatch(t, tournamentId);
});

test("replaced standings keep their history and leave nothing behind", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedStartedTournament(t, 9);
  const owner = t.withIdentity(organizerIdentity);
  const args = { tournamentId };
  const read = (roundId: Id<"tournamentRounds">) =>
    t.run((ctx) => storedStandings(ctx, roundId));
  const roundOne = (await owner.query(rounds.getCurrentRound, args))!._id;
  await playOutCurrentRound(t, tournamentId);
  const first = await read(roundOne);
  expect(first.every(({ opponentIds }) => opponentIds.length <= 1)).toBe(true);

  // A disqualification only moves places, so the history follows unchanged,
  // both before and after the old snapshot is deleted.
  const leader = first[0].playerId;
  await adjudicate(owner, {
    kind: "dq",
    registrationId: leader,
    reason: "Private",
  });
  const history = (rows: typeof first) =>
    new Map(rows.map((row) => [row.playerId, row.opponentIds]));
  const moved = await read(roundOne);
  expect(moved.at(-1)?.playerId).toBe(leader);
  expect(history(moved)).toEqual(history(first));
  await settle(t);
  expect(await read(roundOne)).toEqual(moved);
  await expectOnlyCurrentStandings(t);

  // Reopening removes the table at once. Completing again writes a new one.
  await owner.mutation(rounds.generateNextRound, args);
  const roundTwo = (await owner.query(rounds.getCurrentRound, args))!._id;
  await playOutCurrentRound(t, tournamentId);
  const second = await read(roundTwo);
  await owner.mutation(rounds.generateNextRound, args);
  await owner.mutation(rounds.rewindLatestRound, args);
  expect(await read(roundTwo)).toEqual([]);
  expect(
    await owner.query(rounds.listRoundStandings, { roundId: roundTwo }),
  ).toEqual([]);
  // Completed before the retired rows are gone, which must not mix the two.
  await owner.mutation(rounds.completeRound, { roundId: roundTwo });
  const again = await read(roundTwo);
  const places = (rows: typeof first) =>
    rows.map(({ playerId, rank, matchPoints, opponentIds }) => ({
      playerId,
      rank,
      matchPoints,
      opponentIds,
    }));
  expect(places(again)).toEqual(places(second));
  await settle(t);
  expect(await read(roundTwo)).toEqual(again);
  await expectOnlyCurrentStandings(t);
});

test("a draft can be seated again before its old seats are deleted", async () => {
  const t = createConvexTest();
  const { tournamentId, registrationIds } = await seedTournamentWithPlayers(t, {
    name: "Seated twice",
    format: "draft",
    playerCount: 8,
  });
  const owner = t.withIdentity(organizerIdentity);
  const args = { tournamentId };
  const board = () => owner.query(rounds.getPairingsBoard, args);
  const advance = async () =>
    await owner.mutation(rounds.advance, {
      ...args,
      expectedTarget: (await board()).advanceTarget,
    });
  const [{ phase }] = (await board()).phases;
  const seats = async () =>
    (await owner.query(draft.listDraftSeats, { phaseId: phase._id })).seats;
  const stored = () =>
    t.run(async (ctx) => (await ctx.db.query("draftSeats").collect()).length);

  await advance();
  await owner.mutation(draft.undoDraft, {
    phaseId: phase._id,
    expectedRevision: (await board()).tournament.progressionRevision ?? 0,
  });
  expect(await seats()).toEqual([]);
  expect(await stored()).toBe(8);

  await organizerDrop(owner, registrationIds[0]);
  await advance();
  const second = await seats();
  expect(second).toHaveLength(7);
  expect(await stored()).toBe(15);
  expect(second.map(({ registrationId }) => registrationId)).not.toContain(
    registrationIds[0],
  );

  await settle(t);
  expect(await stored()).toBe(7);
  expect(await seats()).toEqual(second);
});

test("only an entrant gets the key to a private table, and it stops working once the table changes", async () => {
  const t = createConvexTest();
  const { tournamentId, registrationIds } = await seedTournamentWithPlayers(t, {
    name: "Private table",
    playerCount: 6,
  });
  const owner = t.withIdentity(organizerIdentity);
  const args = { tournamentId };
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...args,
    standingsAudience: "registered",
  });
  await owner.mutation(rounds.startTournament, args);
  await playOutCurrentRound(t, tournamentId);
  const entrant = t.withIdentity(playerIdentity(1));
  const stranger = t.withIdentity(playerIdentity(40));
  await stranger.mutation(api.users.upsertMe, {});
  for (const viewer of [t, stranger])
    await expect(viewer.query(player.getStandingsKey, args)).rejects.toThrow();

  const grant = (await entrant.query(player.getStandingsKey, args))!;
  const { key } = grant;
  expect(grant.roundNumber).toBe(1);
  expect(
    await t.withIdentity(playerIdentity(2)).query(player.getStandingsKey, args),
  ).toEqual(grant);
  const open = (with_: string) =>
    entrant.query(player.getStandingsTable, { ...args, key: with_ });
  const table = await open(key);
  expect(table?.rows).toHaveLength(6);
  for (const wrong of ["", "guess", tournamentId])
    expect(await open(wrong)).toBeNull();

  // Every entrant shares one cached result only while it never asks who reads.
  await t.run(async (ctx) => {
    const anonymous: QueryCtx = {
      ...ctx,
      auth: {
        getUserIdentity: () => {
          throw new Error("Read the viewer");
        },
      },
    };
    expect(await standingsForKey(anonymous, tournamentId, key)).toEqual(table);
  });

  await adjudicate(owner, {
    kind: "dq",
    registrationId: registrationIds[0],
    reason: "Private",
  });
  expect(await open(key)).toBeNull();
  const { key: next } = (await t
    .withIdentity(playerIdentity(3))
    .query(player.getStandingsKey, args))!;
  expect(next).not.toBe(key);
  expect((await open(next))?.rows).toHaveLength(5);

  // A rewind hands back the earlier round's key and shuts the later table.
  const current = () => entrant.query(player.getStandingsKey, args);
  await owner.mutation(rounds.generateNextRound, args);
  await playOutCurrentRound(t, tournamentId);
  const later = (await current())!;
  expect(later.roundNumber).toBe(2);
  await owner.mutation(rounds.generateNextRound, args);
  await owner.mutation(rounds.rewindLatestRound, args);
  const back = (await current())!;
  expect(back.roundNumber).toBe(1);
  expect(await open(later.key)).toBeNull();
  expect((await open(back.key))?.roundNumber).toBe(1);

  // Its rows go in batches once the event is being deleted.
  await rawSeed(t, "the moment between asking and the first batch", (ctx) =>
    ctx.db.patch("tournaments", tournamentId, { pendingCleanup: "delete" }),
  );
  await t.run(async (ctx) => {
    expect(await standingsForKey(ctx, tournamentId, back.key)).toBeNull();
  });
});

test("releasing reviewed standings writes them as one new snapshot", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedTournamentWithPlayers(t, {
    name: "Reviewed",
    playerCount: 6,
  });
  const owner = t.withIdentity(organizerIdentity);
  const args = { tournamentId };
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...args,
    reviewStandings: true,
  });
  const roundId = await owner.mutation(rounds.startTournament, args);
  await playOutCurrentRound(t, tournamentId);
  await settle(t);
  const read = () =>
    t.run(async (ctx) => {
      const round = (await ctx.db.get("tournamentRounds", roundId))!;
      return {
        id: round.standingsId,
        rows: await standingsInRankOrder(ctx, round),
        history: [...(await standingsHistory(ctx, round)).values()],
      };
    });
  const before = await read();
  const preview = await owner.query(rounds.previewStandings, { roundId });
  await owner.mutation(rounds.releaseStandings, {
    roundId,
    expectedToken: preview!.token,
  });
  const after = await read();
  expect(after.id).not.toBe(before.id);
  expect(after.history).toEqual(before.history);
  expect(after.rows.map(({ playerId, rank }) => [playerId, rank])).toEqual(
    before.rows.map(({ playerId, rank }) => [playerId, rank]),
  );
  expect(after.rows.map(({ released }) => released?.rank)).toEqual([
    1, 2, 3, 4, 5, 6,
  ]);
  // Nothing is left to approve, and the old version goes.
  expect(await owner.query(rounds.previewStandings, { roundId })).toBeNull();
  await settle(t);
  await expectOnlyCurrentStandings(t);
});

test("an undone draft larger than one batch loses every seat and no others", async () => {
  const t = createConvexTest();
  const { tournamentId, registrationIds } = await seedTournamentWithPlayers(t, {
    name: "Large draft",
    format: "draft",
    playerCount: 2,
  });
  const phaseId = await rawSeed(
    t,
    "two drafts' worth of seats",
    async (ctx) => {
      const phase = (await ctx.db
        .query("tournamentPhases")
        .withIndex("by_tournamentId_and_phaseOrder", (q) =>
          q.eq("tournamentId", tournamentId),
        )
        .first())!;
      for (let index = 0; index < 1100; index++)
        await ctx.db.insert("draftSeats", {
          tournamentId,
          tournamentPhaseId: phase._id,
          seating: index < 1090 ? 1 : 2,
          registrationId: registrationIds[0],
          podNumber: Math.floor(index / 8) + 1,
          seatNumber: (index % 8) + 1,
        });
      return phase._id;
    },
  );
  await t.mutation(internal.tournaments.draft.drainDraftSeats, {
    phaseId,
    seating: 1,
  });
  const left = () =>
    t.run(async (ctx) => (await ctx.db.query("draftSeats").collect()).length);
  expect(await left()).toBe(1100 - 512);
  await settle(t);
  expect(await left()).toBe(10);
});

test("a large round loads in parts that add up to the whole", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedTournamentWithPlayers(t, {
    name: "In parts",
    playerCount: 300,
    autoPublishPairings: false,
  });
  const owner = t.withIdentity(organizerIdentity);
  const args = { tournamentId };
  await owner.mutation(rounds.startTournament, args);
  const round = (await owner.query(rounds.getCurrentRound, args))!;
  const roundId = round._id;
  expect(round.matchSlices).toBe(3);
  const whole = () => owner.query(rounds.listRoundPairings, { roundId });
  const sliced = async () =>
    await Promise.all(
      [0, 1, 2].map((slice) =>
        owner.query(rounds.listRoundPairings, { roundId, slice }),
      ),
    );
  const ids = (rows: Pairings) => rows.map(({ match }) => match._id);
  const all = await whole();
  expect(all).toHaveLength(150);
  expect((await sliced()).map((rows) => rows.length)).toEqual([64, 64, 22]);
  expect(ids((await sliced()).flat())).toEqual(ids(all));

  // A pairing made by hand lands in one of them.
  const [one, two] = [all[0], all[1]];
  for (const { match } of [one, two])
    await owner.mutation(rounds.breakPairing, { matchId: match._id });
  const made = await owner.mutation(rounds.pairPlayers, {
    roundId,
    playerOneRegistrationId: one.players[0].playerId,
    playerTwoRegistrationId: two.players[0].playerId,
  });
  await owner.mutation(rounds.pairPlayers, {
    roundId,
    playerOneRegistrationId: one.players[1].playerId,
    playerTwoRegistrationId: two.players[1].playerId,
  });
  // The one with the fewest players, both times.
  expect((await sliced()).map((rows) => rows.length)).toEqual([62, 64, 24]);
  const edited = ids((await sliced()).flat());
  expect(edited).toContain(made);
  expect([...edited].sort()).toEqual([...ids(await whole())].sort());

  // Asking for a part says nothing about a round still held.
  const { tournament } = await owner.query(lifecycle.getTournamentSetup, args);
  const page = { publicCode: tournament.publicCode };
  for (const slice of [0, 1])
    for (const query of [{ slice }, { slice, roundId }]) {
      const held = await t.query(publicResults.getPublicMatches, {
        ...page,
        ...query,
      });
      expect(JSON.stringify(held)).not.toContain(roundId);
      expect(held?.round ?? null).toBeNull();
    }
  await owner.mutation(rounds.publishPairings, { roundId });
  const shared = await t.query(publicResults.getPublicMatches, page);
  const parts = await Promise.all(
    [0, 1, 2].map((slice) =>
      t.query(publicResults.getPublicMatches, { ...page, roundId, slice }),
    ),
  );
  expect(shared?.round?.slices).toBe(3);
  expect(
    parts.flatMap((part) => part!.matches.map((match) => match.matchId)).sort(),
  ).toEqual(shared!.matches.map((match) => match.matchId).sort());
  expect(parts.map((part) => part!.phases.length)).toEqual([1, 0, 0]);

  // Staff standings too, closing the gaps later disqualifications leave.
  await playOutCurrentRound(t, tournamentId);
  const first = await owner.query(rounds.listRoundStandings, { roundId });
  await owner.mutation(rounds.generateNextRound, args);
  await playOutCurrentRound(t, tournamentId);
  for (const index of [3, 270])
    await adjudicate(owner, {
      kind: "dq",
      registrationId: first[index].standing.playerId,
      reason: "Private",
    });
  const table = await owner.query(rounds.listRoundStandings, { roundId });
  expect(table.map(({ standing }) => standing.rank)).toEqual(
    Array.from({ length: 298 }, (_, index) => index + 1),
  );
  const chunks = await Promise.all(
    [0, 1].map((chunk) =>
      owner.query(rounds.listRoundStandings, { roundId, chunk }),
    ),
  );
  expect(chunks.map((rows) => rows.length)).toEqual([255, 43]);
  expect(chunks.flat()).toEqual(table);
  for (const chunk of [2, -1, 0.5])
    expect(
      await owner.query(rounds.listRoundStandings, { roundId, chunk }),
    ).toEqual([]);
}, 60_000);

test("deleting a tournament takes its snapshots, histories and tallies", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedStartedTournament(t, 6);
  await playOutCurrentRound(t, tournamentId);
  await rawSeed(
    t,
    "only a test event can be deleted once it has been played",
    (ctx) => ctx.db.patch("tournaments", tournamentId, { isTestEvent: true }),
  );
  await t
    .withIdentity(organizerIdentity)
    .mutation(lifecycle.deleteTournament, { tournamentId });
  await settle(t);
  for (const table of [
    "matchTallies",
    "roundSeatings",
    "standingsSnapshots",
    "standingsHistories",
    "roundStandings",
  ] as const)
    expect(await t.run((ctx) => ctx.db.query(table).first())).toBeNull();
});
