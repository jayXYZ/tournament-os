import { expect, test } from "vitest";
import { adjudicate } from "./adjudicationFixtures.runtime";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  organizerIdentity,
  playerIdentity,
  playOutCurrentRound,
  rawSeed,
  seedTournamentWithPlayers,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

const { registrations, rounds, player, lifecycle, publicResults } =
  api.tournaments;

async function field(count = 6, bracket = false, auto = false) {
  const t = createConvexTest(true);
  const staff = t.withIdentity(organizerIdentity);
  const { tournamentId, registrationIds: ids } =
    await seedTournamentWithPlayers(t, {
      name: "Open",
      playerCount: count,
      autoPublishPairings: auto,
      tiebreak: "descending",
      phases: bracket
        ? [
            {
              phaseOrder: 1,
              phaseType: "single_elimination",
              phaseRoundMode: "dynamic",
            },
          ]
        : undefined,
    });
  const event = { tournamentId };
  const set = (
    registrationId: (typeof ids)[number],
    table: number | null,
    expectedTable: number | null = null,
  ) =>
    staff.mutation(registrations.setFixedTable, {
      registrationId,
      table,
      expectedTable,
    });
  const pairs = (roundId: Id<"tournamentRounds">) =>
    staff.query(rounds.listRoundPairings, { roundId });
  const print = (roundId: Id<"tournamentRounds">) =>
    staff.query(rounds.getRoundPrint, {
      ...event,
      roundId,
      kind: "pairings",
      requestKey: "preview",
    });
  return { t, staff, event, ids, set, pairs, print };
}

test("Swiss edits move only tables, supersede held paper, and keep requests out of released views", async () => {
  const { t, staff, event, ids, set, pairs, print } = await field();
  const roundId = await staff.mutation(rounds.startTournament, event);
  const [first, second, third] = await pairs(roundId);
  const [one, two] = second.players.map((p) => p.playerId);
  const entrant = t.withIdentity(playerIdentity(ids.indexOf(one) + 1));
  const view = () => entrant.query(player.getMyCurrentMatch, event);
  const before = await print(roundId);
  const board = await staff.query(rounds.getPairingsBoard, event);
  expect(await set(one, 1)).toBe(true);
  expect((await pairs(roundId)).map((p) => p.match._id)).toEqual([
    second.match._id,
    first.match._id,
    third.match._id,
  ]);
  expect(await print(roundId)).toMatchObject({ revision: 1, held: true });
  expect(before?.revision).toBe(0);
  await expect(
    staff.mutation(rounds.advance, {
      ...event,
      expectedTarget: board.advanceTarget,
    }),
  ).rejects.toThrow();
  await expect(set(two, 3)).rejects.toThrow(/opponents.*Registrations/);
  await expect(set(first.players[0].playerId, 1)).rejects.toThrow(
    /different matches.*Registrations/,
  );
  expect(await view()).toMatchObject({ kind: "pairings_pending" });
  expect(JSON.stringify(await view())).not.toMatch(/tableNumber|fixedTable/);
  expect(
    await entrant.query(registrations.getMyRegistration, event),
  ).not.toHaveProperty("fixedTable");

  await staff.mutation(rounds.breakPairing, { matchId: second.match._id });
  expect(await print(roundId)).toBeNull();
  await set(first.players[0].playerId, 1);
  const repair = () =>
    staff.mutation(rounds.pairPlayers, {
      roundId,
      playerOneRegistrationId: two,
      playerTwoRegistrationId: one,
    });
  await expect(repair()).rejects.toThrow(/different matches/);
  await set(first.players[0].playerId, null, 1);
  await repair();
  const sheet = await print(roundId);
  if (sheet?.kind !== "pairings") throw new Error("Missing sheet");
  expect(sheet.tables.map((row) => row.table)).toEqual([1, 2, 3]);
  expect(sheet.tables[0]).toEqual({
    table: 1,
    one: expect.objectContaining({ name: second.players[0].playerName }),
    two: expect.objectContaining({ name: second.players[1].playerName }),
  });
  await staff.mutation(rounds.publishPairings, { roundId });
  expect(await view()).toMatchObject({
    kind: "match",
    match: { tableNumber: 1 },
  });
  const {
    tournament: { publicCode },
  } = await staff.query(lifecycle.getTournamentSetup, event);
  const results = await t.query(publicResults.getPublicMatches, {
    publicCode,
    roundId,
  });
  expect(results?.matches.map((row) => row.tableNumber)).toEqual([1, 2, 3]);
  expect(JSON.stringify([sheet, results, await view()])).not.toMatch(
    /fixedTable|accessible|reservation/i,
  );
  await set(one, 37, 1);
  expect(await print(roundId)).toEqual({ ...sheet, held: false });
  expect(await view()).toMatchObject({ match: { tableNumber: 1 } });
  await playOutCurrentRound(t, event.tournamentId);
  const next = await staff.mutation(rounds.generateNextRound, event);
  const nextPairs = await pairs(next);
  expect(
    nextPairs.find((row) => row.players.some((p) => p.playerId === one))?.match
      .tableNumber,
  ).toBe(37);
  await staff.mutation(rounds.rewindLatestRound, event);
  expect(await print(next)).toBeNull();
  expect(await print(roundId)).toEqual({ ...sheet, held: false });
  await staff.mutation(rounds.completeRound, { roundId });
  const redraw = await staff.mutation(rounds.generateNextRound, event);
  const seats = (rows: typeof nextPairs) =>
    rows.map((row) => [
      row.match.tableNumber,
      ...row.players.map((p) => p.playerId),
    ]);
  expect(seats(await pairs(redraw))).toEqual(seats(nextPairs));
});

test("automatic release refuses conflicts atomically and compatible opponents share a table", async () => {
  const { staff, ids, event, set, pairs, print } = await field(4, true, true);
  await set(ids[0], 37);
  await set(ids[3], 2);
  const start = () => staff.mutation(rounds.startTournament, event);
  await expect(start()).rejects.toThrow(/#\w+ and #\w+ are opponents/);
  expect(await staff.query(rounds.getCurrentRound, event)).toBeNull();
  await set(ids[3], 37, 2);
  await set(ids[2], 37);
  await expect(start()).rejects.toThrow(/different matches/);
  await set(ids[2], null, 37);
  const roundId = await start();
  expect(await print(roundId)).toMatchObject({ held: false });
  expect(
    (await pairs(roundId)).map((r) => [
      r.match.bracketSeat,
      r.match.tableNumber,
    ]),
  ).toEqual([
    [2, 1],
    [1, 37],
  ]);
});

test("bracket seats, byes and winners advance independently of physical order", async () => {
  const { staff, ids, event, set, pairs } = await field(7, true);
  await set(ids[0], 37);
  await set(ids[3], 1);
  await set(ids[1], 3);
  const first = await staff.mutation(rounds.startTournament, event);
  const rows = await pairs(first);
  expect(rows.map((r) => [r.match.bracketSeat, r.match.tableNumber])).toEqual([
    [1, undefined],
    [2, 1],
    [4, 2],
    [3, 3],
  ]);
  expect(rows[0].players[0]).toMatchObject({ playerId: ids[0], isBye: true });
  for (const { match, players } of rows) {
    if (players.length === 1) continue;
    const [winner, loser] = players
      .map((p) => p.playerId)
      .sort((a, b) => ids.indexOf(a) - ids.indexOf(b));
    await staff.mutation(rounds.recordMatchResult, {
      matchId: match._id,
      playerOneRegistrationId: winner,
      playerTwoRegistrationId: loser,
      playerOneGameWins: 2,
      playerTwoGameWins: 0,
    });
  }
  await staff.mutation(rounds.completeRound, { roundId: first });
  await expect(staff.mutation(rounds.generateNextRound, event)).rejects.toThrow(
    /opponents/,
  );
  await set(ids[3], null, 1);
  const next = await staff.mutation(rounds.generateNextRound, event);
  const expected = [
    [2, 3, [1, 2]],
    [1, 37, [0, 3]],
  ];
  const seats = async (id: typeof first) =>
    (await pairs(id)).map((r) => [
      r.match.bracketSeat,
      r.match.tableNumber,
      r.players.map((p) => ids.indexOf(p.playerId)).sort(),
    ]);
  expect(await seats(next)).toEqual(expected);
  await staff.mutation(rounds.rewindLatestRound, event);
  await staff.mutation(rounds.completeRound, { roundId: first });
  expect(
    await seats(await staff.mutation(rounds.generateNextRound, event)),
  ).toEqual(expected);
});

test("staff only, valid numbers, stale edits, frozen event and tableless Swiss byes", async () => {
  const { t, staff, event, ids, set, pairs, print } = await field(5);
  const id = ids[4];
  await expect(
    t.withIdentity(playerIdentity(5)).mutation(registrations.setFixedTable, {
      registrationId: id,
      table: 1,
      expectedTable: null,
    }),
  ).rejects.toThrow();
  for (const invalid of [-1, 0, 1.25, 10000, NaN, Infinity])
    await expect(set(id, invalid)).rejects.toThrow(/table number/);
  await set(id, 1);
  await expect(set(id, 2)).rejects.toThrow(/changed/);
  const roundId = await staff.mutation(rounds.startTournament, event);
  const rows = await pairs(roundId);
  expect(rows[0].players[0]).toMatchObject({ playerId: id, isBye: true });
  expect(rows.map((r) => r.match.tableNumber)).toEqual([undefined, 1, 2]);
  expect(await print(roundId)).toMatchObject({ byes: [{ name: "Player 5" }] });
  await staff.mutation(lifecycle.cancelTournament, event);
  await expect(set(id, 2, 1)).rejects.toThrow(/no longer/);
  const frozen = await print(roundId);
  expect(await set(id, null, 1)).toBe(false);
  expect(await print(roundId)).toEqual(frozen);
  await expect(set(id, 2)).rejects.toThrow(/no longer/);
});

test("an inconsistent held round cannot print, publish or release on completion", async () => {
  const { t, staff, event, ids, set, print } = await field(4);
  const roundId = await staff.mutation(rounds.startTournament, event);
  await rawSeed(
    t,
    "Simulate inconsistent held seating that public writes reject",
    (ctx) => ctx.db.patch(ids[0], { fixedTable: 37 }),
  );
  expect(await print(roundId)).toBeNull();
  await expect(
    staff.mutation(rounds.publishPairings, { roundId }),
  ).rejects.toThrow(/fixed tables/);
  await expect(playOutCurrentRound(t, event.tournamentId)).rejects.toThrow(
    /fixed tables/,
  );
  await set(ids[0], null, 37);
  await staff.mutation(rounds.completeRound, { roundId });
  expect(await print(roundId)).toMatchObject({ held: false });
});

test("a sparse reservation never sets the numbering for ordinary manual pairings", async () => {
  const { staff, event, ids, set, pairs } = await field();
  await set(ids[0], 9999);
  const roundId = await staff.mutation(rounds.startTournament, event);
  const [first] = await pairs(roundId);
  await staff.mutation(rounds.breakPairing, { matchId: first.match._id });
  await staff.mutation(rounds.pairPlayers, {
    roundId,
    playerOneRegistrationId: first.players[0].playerId,
    playerTwoRegistrationId: first.players[1].playerId,
  });
  expect((await pairs(roundId)).map((row) => row.match.tableNumber)).toEqual([
    2, 4, 9999,
  ]);
});

test("a recorded result locks the table against both direct and displaced moves", async () => {
  const { staff, event, set, pairs, print } = await field();
  const roundId = await staff.mutation(rounds.startTournament, event);
  const [first, second] = await pairs(roundId);
  await staff.mutation(rounds.recordMatchResult, {
    matchId: first.match._id,
    playerOneRegistrationId: first.players[0].playerId,
    playerTwoRegistrationId: first.players[1].playerId,
    playerOneGameWins: 2,
    playerTwoGameWins: 0,
  });
  const sheet = await print(roundId);
  await expect(set(first.players[0].playerId, 37)).rejects.toThrow(
    /recorded result cannot move/,
  );
  await expect(set(second.players[0].playerId, 1)).rejects.toThrow(
    /recorded result cannot move/,
  );
  expect(await print(roundId)).toEqual(sheet);
  await staff.mutation(rounds.breakPairing, { matchId: second.match._id });
  const [one, two] = second.players.map((p) => p.playerId);
  await set(one, 1);
  const repair = () =>
    staff.mutation(rounds.pairPlayers, {
      roundId,
      playerOneRegistrationId: one,
      playerTwoRegistrationId: two,
    });
  await expect(repair()).rejects.toThrow(/recorded result/);
  await set(one, 37, 1);
  await repair();
  expect((await pairs(roundId)).map((row) => row.match.tableNumber)).toEqual([
    1, 3, 37,
  ]);
});

test("held bracket reseating preserves the draw and invalidates the old sheet", async () => {
  const { staff, ids, event, set, pairs, print } = await field(4, true);
  const roundId = await staff.mutation(rounds.startTournament, event);
  const [first, second] = await pairs(roundId);
  await set(ids[0], 2);
  const after = await pairs(roundId);
  expect(
    after.map((row) => [row.match._id, row.match.bracketSeat, row.players]),
  ).toEqual([
    [second.match._id, 2, second.players],
    [first.match._id, 1, first.players],
  ]);
  expect(await print(roundId)).toMatchObject({ held: true, revision: 1 });
});

test("a numbered match with a missing seat cannot print or release", async () => {
  const { t, staff, event, pairs, print } = await field(4, true);
  const roundId = await staff.mutation(rounds.startTournament, event);
  const [first] = await pairs(roundId);
  await rawSeed(
    t,
    "A manual edit cannot leave only one seat on a numbered match",
    async (ctx) => {
      const seat = await ctx.db
        .query("tournamentMatchPlayers")
        .withIndex("by_tournamentMatchId_and_playerId", (q) =>
          q.eq("tournamentMatchId", first.match._id),
        )
        .first();
      await ctx.db.delete(seat!._id);
    },
  );
  expect(await print(roundId)).toBeNull();
  await expect(
    staff.mutation(rounds.publishPairings, { roundId }),
  ).rejects.toThrow(/fixed tables/);
});

test("Swiss winner keeps their request through the cut, rewind and fresh bracket draw", async () => {
  const t = createConvexTest(true);
  const staff = t.withIdentity(organizerIdentity);
  const { tournamentId } = await seedTournamentWithPlayers(t, {
    name: "Cut",
    playerCount: 8,
    autoPublishPairings: false,
    phases: [
      {
        phaseOrder: 1,
        phaseRoundMode: "fixed",
        phaseTotalRounds: 1,
        phaseCutoff: { kind: "top_X_players", playerCount: 4 },
      },
      {
        phaseOrder: 2,
        phaseType: "single_elimination",
        phaseRoundMode: "dynamic",
      },
    ],
  });
  const event = { tournamentId };
  const roundId = await staff.mutation(rounds.startTournament, event);
  const [first] = await staff.query(rounds.listRoundPairings, { roundId });
  const registrationId = first.players[0].playerId;
  await staff.mutation(registrations.setFixedTable, {
    registrationId,
    table: 37,
    expectedTable: null,
  });
  await playOutCurrentRound(t, tournamentId);
  const draw = async () => {
    const bracket = await staff.mutation(rounds.generateNextRound, event);
    const rows = await staff.query(rounds.listRoundPairings, {
      roundId: bracket,
    });
    expect(rows).toHaveLength(2);
    const row = rows.find((r) =>
      r.players.some((p) => p.playerId === registrationId),
    )!;
    expect(row.match.tableNumber).toBe(37);
    return [row.match.bracketSeat, ...row.players.map((p) => p.playerId)];
  };
  const original = await draw();
  await staff.mutation(rounds.rewindLatestRound, event);
  await staff.mutation(rounds.completeRound, { roundId });
  expect(await draw()).toEqual(original);
});

test("departures keep a request for reinstatement or permit private removal", async () => {
  const { staff, ids, event, set, pairs } = await field();
  const id = ids[0];
  await set(id, 37);
  await staff.mutation(rounds.startTournament, event);
  await staff.mutation(registrations.dropRegistration, { registrationId: id });
  await expect(set(id, 2, 37)).rejects.toThrow(/no longer/);
  await staff.mutation(rounds.rewindLatestRound, event);
  await staff.mutation(registrations.reinstateRegistration, {
    registrationId: id,
  });
  const roundId = await staff.mutation(rounds.startTournament, event);
  expect(
    (await pairs(roundId)).find((r) => r.players.some((p) => p.playerId === id))
      ?.match.tableNumber,
  ).toBe(37);
  await adjudicate(staff, { kind: "dq", registrationId: id, reason: "Test" });
  await expect(set(id, 2, 37)).rejects.toThrow(/no longer/);
  await set(id, null, 37);
  const other = (await pairs(roundId)).find((r) => r.match.tableNumber !== 37)!
    .players[0].playerId;
  await set(other, 38);
  await staff.mutation(registrations.dropRegistration, {
    registrationId: other,
  });
  await set(other, null, 38);
  expect((await pairs(roundId)).map((row) => row.match.tableNumber)).toContain(
    37,
  );
});

test("completed events allow only erasure, without changing paper", async () => {
  const { t, staff, ids, event, set, print } = await field(2, true);
  await set(ids[0], 37);
  const roundId = await staff.mutation(rounds.startTournament, event);
  await playOutCurrentRound(t, event.tournamentId);
  await staff.mutation(lifecycle.completeTournament, event);
  const before = await print(roundId);
  await expect(set(ids[0], 38, 37)).rejects.toThrow(/no longer/);
  await set(ids[0], null, 37);
  expect(await print(roundId)).toEqual(before);
  await expect(set(ids[0], 37)).rejects.toThrow(/no longer/);
});
