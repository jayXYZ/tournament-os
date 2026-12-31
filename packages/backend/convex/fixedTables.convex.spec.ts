import type { FunctionReturnType } from "convex/server";
import { expect, test } from "vitest";
import { adjudicate } from "./adjudicationFixtures.runtime";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  organizerReinstate,
  organizerDrop,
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
    (ctx) =>
      ctx.db.patch("tournamentRegistrations", ids[0], { fixedTable: 37 }),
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
      await ctx.db.delete("tournamentMatchPlayers", seat!._id);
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
  await organizerDrop(staff, id);
  await expect(set(id, 2, 37)).rejects.toThrow(/no longer/);
  await staff.mutation(rounds.rewindLatestRound, event);
  await organizerReinstate(staff, id);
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
  await organizerDrop(staff, other);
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

type Pairing = FunctionReturnType<typeof rounds.listRoundPairings>[number];

function change(
  source: Pairing,
  target: Pairing | number,
  expectedRevision = 0,
) {
  return {
    roundId: source.match.tournamentRoundId,
    matchId: source.match._id,
    from: source.match.tableNumber!,
    to: typeof target === "number" ? target : target.match.tableNumber!,
    expectedOccupant: typeof target === "number" ? null : target.match._id,
    expectedRevision,
  };
}

test("future numbering leaves held tables, fixed displacement and Swiss re-pairing in the original range", async () => {
  const { t, staff, event, pairs, print, set } = await field();
  const startAt = (table: number, expectedTable: number | null = null) =>
    staff.mutation(lifecycle.setStartingTable, {
      ...event,
      table,
      expectedTable,
    });
  const board = await staff.query(rounds.getPairingsBoard, event);
  await startAt(101);
  await expect(
    staff.mutation(rounds.advance, {
      ...event,
      expectedTarget: board.advanceTarget,
    }),
  ).rejects.toThrow();
  await expect(startAt(202)).rejects.toThrow(/changed/);
  const first = await staff.mutation(rounds.startTournament, event);
  const [a, b, c] = await pairs(first);
  expect([a, b, c].map((row) => row.match.tableNumber)).toEqual([
    101, 102, 103,
  ]);
  const sheet = await print(first);
  await startAt(201, 101);
  expect(await print(first)).toEqual(sheet);
  await set(b.players[0].playerId, 101);
  expect((await pairs(first)).map((r) => r.match._id)).toEqual([
    b.match._id,
    a.match._id,
    c.match._id,
  ]);
  await staff.mutation(rounds.breakPairing, { matchId: c.match._id });
  await staff.mutation(rounds.pairPlayers, {
    roundId: first,
    playerOneRegistrationId: c.players[0].playerId,
    playerTwoRegistrationId: c.players[1].playerId,
  });
  expect((await pairs(first)).map((r) => r.match.tableNumber)).toEqual([
    101, 102, 104,
  ]);
  await playOutCurrentRound(t, event.tournamentId);
  const next = await staff.mutation(rounds.generateNextRound, event);
  expect((await pairs(next)).map((r) => r.match.tableNumber)).toEqual([
    101, 201, 202,
  ]);
});

test("standings review cannot unlock released tables or reveal the next held move", async () => {
  const { t, staff, event, pairs, ids } = await field();
  await staff.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    reviewStandings: true,
  });
  await staff.mutation(lifecycle.setStartingTable, {
    ...event,
    table: 101,
    expectedTable: null,
  });
  const first = await staff.mutation(rounds.startTournament, event);
  await playOutCurrentRound(t, event.tournamentId);
  const [played] = await pairs(first);
  const movePlayed = () =>
    staff.mutation(rounds.changeTable, change(played, 800));
  await expect(movePlayed()).rejects.toThrow(/published/);
  const next = await staff.mutation(rounds.generateNextRound, event);
  const [held] = await pairs(next);
  const entrant = t.withIdentity(
    playerIdentity(ids.indexOf(held.players[0].playerId) + 1),
  );
  const {
    tournament: { publicCode },
  } = await staff.query(rounds.getPairingsBoard, event);
  const publicMatches = () =>
    t.query(publicResults.getPublicMatches, { publicCode, roundId: next });
  const match = () => entrant.query(player.getMyCurrentMatch, event);
  await staff.mutation(rounds.changeTable, change(held, 800));
  const preview = await staff.query(rounds.previewStandings, {
    roundId: first,
  });
  expect(await entrant.query(player.getLatestStandings, event)).toBeNull();
  await staff.mutation(rounds.releaseStandings, {
    roundId: first,
    expectedToken: preview!.token,
  });
  const released = await entrant.query(player.getLatestStandings, event);
  expect(released?.roundNumber).toBe(1);
  expect(JSON.stringify(released)).not.toMatch(
    /tableNumber|startingTable|matchId/,
  );
  expect(await match()).toMatchObject({ kind: "pairings_pending" });
  expect(await publicMatches()).toEqual(
    await t.query(publicResults.getPublicMatches, {
      publicCode,
      roundId: first,
    }),
  );
  expect(JSON.stringify(await publicMatches())).not.toContain(next);
  await expect(movePlayed()).rejects.toThrow(/published/);
  await staff.mutation(rounds.publishPairings, { roundId: next });
  expect(await match()).toMatchObject({
    kind: "match",
    match: { tableNumber: 800 },
  });
  expect((await publicMatches())?.matches.map((m) => m.tableNumber)).toContain(
    800,
  );
  expect(await entrant.query(player.getLatestStandings, event)).toEqual(
    released,
  );
  await staff.mutation(rounds.rewindLatestRound, event);
  expect(await entrant.query(player.getLatestStandings, event)).toBeNull();
  await expect(movePlayed()).rejects.toThrow(/published/);
});

test("held Swiss swaps and moves invalidate paper and review, stay private until release and survive reopening", async () => {
  const { t, staff, event, pairs, print, ids } = await field();
  const roundId = await staff.mutation(rounds.startTournament, event);
  const [a, b, c] = await pairs(roundId);
  const {
    tournament: { publicCode },
    advanceTarget,
  } = await staff.query(rounds.getPairingsBoard, event);
  const view = (row: Pairing) =>
    t
      .withIdentity(playerIdentity(ids.indexOf(row.players[0].playerId) + 1))
      .query(player.getMyCurrentMatch, event);
  const spectator = () =>
    t.query(publicResults.getPublicMatches, { publicCode, roundId });
  await staff.mutation(rounds.changeTable, change(a, b));
  await expect(
    staff.mutation(rounds.advance, { ...event, expectedTarget: advanceTarget }),
  ).rejects.toThrow();
  expect((await pairs(roundId)).map((r) => r.match._id)).toEqual([
    b.match._id,
    a.match._id,
    c.match._id,
  ]);
  expect(await print(roundId)).toMatchObject({ revision: 1, held: true });
  await staff.mutation(rounds.changeTable, change(c, 123, 1));
  expect(await print(roundId)).toMatchObject({
    revision: 2,
    held: true,
    tables: [{ table: 1 }, { table: 2 }, { table: 123 }],
  });
  expect(await spectator()).toMatchObject({ round: null, matches: [] });
  for (const row of [a, b, c]) {
    expect(await view(row)).toMatchObject({ kind: "pairings_pending" });
    expect(JSON.stringify(await view(row))).not.toMatch(
      /tableNumber|startingTable/,
    );
  }
  await expect(
    staff.mutation(rounds.recordMatchResult, {
      matchId: a.match._id,
      expectedTable: 1,
      playerOneRegistrationId: a.players[0].playerId,
      playerTwoRegistrationId: a.players[1].playerId,
      playerOneGameWins: 2,
      playerTwoGameWins: 0,
    }),
  ).rejects.toThrow(/moved/);
  const log = await t.run((ctx) =>
    ctx.db
      .query("tournamentAuditEvents")
      .withIndex("by_tournamentId", (q) =>
        q.eq("tournamentId", event.tournamentId),
      )
      .order("desc")
      .take(2),
  );
  expect(log.map((row) => row.event)).toMatchObject([
    { type: "table_changed", from: 3, to: 123, swappedMatchId: null },
    { type: "table_changed", from: 1, to: 2, swappedMatchId: b.match._id },
  ]);
  await staff.mutation(rounds.publishPairings, { roundId });
  expect((await spectator())?.matches.map((row) => row.tableNumber)).toEqual([
    1, 2, 123,
  ]);
  for (const [row, tableNumber] of [
    [a, 2],
    [b, 1],
    [c, 123],
  ] as const)
    expect(await view(row)).toMatchObject({
      kind: "match",
      match: { _id: row.match._id, tableNumber },
    });
  const released = await print(roundId);
  const move = () =>
    staff.mutation(
      rounds.changeTable,
      change({ ...c, match: { ...c.match, tableNumber: 123 } }, 55, 2),
    );
  await expect(move()).rejects.toThrow(/published/);
  await playOutCurrentRound(t, event.tournamentId);
  const next = await staff.mutation(rounds.generateNextRound, event);
  const [newMatch] = await pairs(next);
  await staff.mutation(rounds.changeTable, change(newMatch, 77));
  await staff.mutation(rounds.rewindLatestRound, event);
  await expect(
    staff.mutation(rounds.changeTable, change(newMatch, 99)),
  ).rejects.toThrow(/removed/);
  await expect(move()).rejects.toThrow(/published/);
  expect(await print(roundId)).toEqual(released);
  await staff.mutation(rounds.completeRound, { roundId });
  const redraw = await staff.mutation(rounds.generateNextRound, event);
  expect((await pairs(redraw)).map((r) => r.match.tableNumber)).toEqual([
    1, 2, 3,
  ]);
});

test("table changes preserve bracket seats, tableless byes, winners and fixed requests", async () => {
  const { staff, event, ids, pairs, set, print } = await field(7, true);
  await staff.mutation(lifecycle.setStartingTable, {
    ...event,
    table: 101,
    expectedTable: null,
  });
  await set(ids[1], 101);
  const roundId = await staff.mutation(rounds.startTournament, event);
  const [bye, fixed, a, b] = await pairs(roundId);
  expect(bye.match.tableNumber).toBeUndefined();
  expect(fixed.match.bracketSeat).toBe(3);
  const sheet = await print(roundId);
  for (const args of [change(a, fixed), change(fixed, 55)])
    await expect(staff.mutation(rounds.changeTable, args)).rejects.toThrow(
      /fixed/,
    );
  await expect(
    staff.mutation(rounds.changeTable, {
      ...change(a, b),
      matchId: bye.match._id,
    }),
  ).rejects.toThrow(/changed/);
  expect(await print(roundId)).toEqual(sheet);
  await staff.mutation(rounds.changeTable, change(a, b));
  const after = await pairs(roundId);
  expect(
    after.map((r) => [r.match._id, r.match.bracketSeat, r.players]),
  ).toEqual(
    [bye, fixed, b, a].map((r) => [
      r.match._id,
      r.match.bracketSeat,
      r.players,
    ]),
  );
  for (const { match, players } of after.slice(1)) {
    const [winner, loser] = players
      .map((p) => p.playerId)
      .sort((x, y) => ids.indexOf(x) - ids.indexOf(y));
    await staff.mutation(rounds.recordMatchResult, {
      matchId: match._id,
      playerOneRegistrationId: winner,
      playerTwoRegistrationId: loser,
      playerOneGameWins: 2,
      playerTwoGameWins: 0,
    });
  }
  await staff.mutation(rounds.completeRound, { roundId });
  const next = await staff.mutation(rounds.generateNextRound, event);
  expect(
    (await pairs(next)).map((r) => [
      r.match.bracketSeat,
      r.match.tableNumber,
      r.players.map((p) => ids.indexOf(p.playerId)).sort(),
    ]),
  ).toEqual([
    [2, 101, [1, 2]],
    [1, 102, [0, 3]],
  ]);
});

test.each(["played", "forfeit", "no_show", "dq", "concession"] as const)(
  "a %s result blocks both sides of a move without changing paper or the award",
  async (kind) => {
    const { staff, event, pairs, print, set } = await field();
    const roundId = await staff.mutation(rounds.startTournament, event);
    const [a, b] = await pairs(roundId);
    const matchId = a.match._id;
    const registrationId = a.players[0].playerId;
    switch (kind) {
      case "played":
        await staff.mutation(rounds.recordMatchResult, {
          matchId,
          playerOneRegistrationId: registrationId,
          playerTwoRegistrationId: a.players[1].playerId,
          playerOneGameWins: 2,
          playerTwoGameWins: 0,
        });
        break;
      case "concession":
        await organizerDrop(staff, registrationId);
        break;
      case "dq":
        await adjudicate(staff, { kind, registrationId, reason: "Test" });
        break;
      case "forfeit":
        await adjudicate(staff, { kind, matchId, registrationId });
        break;
      case "no_show":
        await adjudicate(staff, {
          kind,
          matchId,
          absent: a.players.map((p) => ({
            registrationId: p.playerId,
            drop: false,
          })),
        });
        break;
    }
    const before = await pairs(roundId);
    const paper = await print(roundId);
    for (const args of [change(a, 42), change(b, a)])
      await expect(staff.mutation(rounds.changeTable, args)).rejects.toThrow(
        /result or award/,
      );
    await expect(set(b.players[0].playerId, 1)).rejects.toThrow(
      /recorded result/,
    );
    expect(await pairs(roundId)).toEqual(before);
    expect(await print(roundId)).toEqual(paper);
  },
);

test("staff access, occupied destinations, stale revisions, number limits and cancellation", async () => {
  const { t, staff, event, pairs, print } = await field(4);
  const player = t.withIdentity(playerIdentity(1));
  const args = { ...event, table: 9999, expectedTable: null };
  await expect(
    player.mutation(lifecycle.setStartingTable, args),
  ).rejects.toThrow();
  for (const table of [0, 1.5, 10000, NaN, Infinity])
    await expect(
      staff.mutation(lifecycle.setStartingTable, { ...args, table }),
    ).rejects.toThrow(/table number/);
  await staff.mutation(lifecycle.setStartingTable, args);
  await expect(staff.mutation(rounds.startTournament, event)).rejects.toThrow(
    /9999/,
  );
  await staff.mutation(lifecycle.setStartingTable, {
    ...args,
    table: 9998,
    expectedTable: 9999,
  });
  const roundId = await staff.mutation(rounds.startTournament, event);
  const [a, b] = await pairs(roundId);
  await expect(
    player.mutation(rounds.changeTable, change(a, 1)),
  ).rejects.toThrow();
  for (const table of [0, 1.5, 10000, NaN, Infinity])
    await expect(
      staff.mutation(rounds.changeTable, change(a, table)),
    ).rejects.toThrow(/table number/);
  await expect(
    staff.mutation(rounds.changeTable, change(a, 9998)),
  ).rejects.toThrow(/different/);
  for (const invalid of [
    change(a, 9999),
    change(a, b, 1),
    { ...change(a, b), to: 2 },
    { ...change(a, b), matchId: b.match._id },
  ])
    await expect(staff.mutation(rounds.changeTable, invalid)).rejects.toThrow(
      /changed/,
    );
  expect(await print(roundId)).toMatchObject({ revision: 0 });
  await staff.mutation(rounds.breakPairing, { matchId: a.match._id });
  await staff.mutation(rounds.pairPlayers, {
    roundId,
    playerOneRegistrationId: a.players[0].playerId,
    playerTwoRegistrationId: a.players[1].playerId,
  });
  expect((await pairs(roundId)).map((r) => r.match.tableNumber)).toEqual([
    9998, 9999,
  ]);
  await staff.mutation(lifecycle.cancelTournament, event);
  await expect(
    staff.mutation(rounds.changeTable, change(b, 2, 2)),
  ).rejects.toThrow(/active round/);
  await expect(
    staff.mutation(lifecycle.setStartingTable, {
      ...args,
      expectedTable: 9998,
    }),
  ).rejects.toThrow(/ended/);
});

test("meeting seats and automatically released matches use the configured numbers", async () => {
  const t = createConvexTest(true);
  const staff = t.withIdentity(organizerIdentity);
  const { tournamentId } = await seedTournamentWithPlayers(t, {
    name: "Hall",
    playerCount: 4,
    phases: [{ phaseOrder: 1, phaseRoundMode: "dynamic", playerMeeting: true }],
  });
  const event = { tournamentId };
  await staff.mutation(lifecycle.setStartingTable, {
    ...event,
    table: 101,
    expectedTable: null,
  });
  const { tournament, phases } = await staff.query(
    lifecycle.getTournamentSetup,
    event,
  );
  expect(tournament.startingTable).toBe(101);
  const phase = { phaseId: phases[0]._id };
  const meeting = api.tournaments.playerMeeting;
  await staff.mutation(meeting.startPlayerMeeting, phase);
  const { seats } = await staff.query(meeting.listPlayerMeetingSeats, phase);
  expect(seats.map((seat) => seat.tableNumber)).toEqual([101, 101, 102, 102]);
  const roundId = await staff.mutation(rounds.startTournament, event);
  const results = await t.query(publicResults.getPublicMatches, {
    publicCode: tournament.publicCode,
  });
  expect(results?.matches.map((row) => row.tableNumber)).toEqual([101, 102]);
  const [first] = await staff.query(rounds.listRoundPairings, { roundId });
  await expect(
    staff.mutation(rounds.changeTable, change(first, 55)),
  ).rejects.toThrow(/published/);
});
