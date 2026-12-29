import type { FunctionArgs } from "convex/server";
import { expect, test } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  organizerDrop,
  organizerIdentity,
  playOutCurrentRound,
  rawSeed,
  registerPlayers,
  seedOrganizer,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

const { rounds, lifecycle, registrations } = api.tournaments;

const swiss = (phaseTotalRounds: number) => ({
  phaseOrder: 1,
  phaseRoundMode: "fixed" as const,
  phaseTotalRounds,
});
const bracket = {
  phaseOrder: 1,
  phaseType: "single_elimination" as const,
  phaseRoundMode: "dynamic" as const,
};

type Phases = FunctionArgs<
  typeof lifecycle.createTournamentWithPhases
>["phases"];

async function hall() {
  const t = createConvexTest(true);
  const { organizationId } = await seedOrganizer(t);
  const staff = t.withIdentity(organizerIdentity);
  const startDate = Date.now();
  const conventionId = await staff.mutation(
    api.conventions.lifecycle.createConvention,
    {
      organizationId,
      name: "Winter Gathering",
      startDate,
      endDate: startDate + 86_400_000,
      playerCapacity: 100,
      isTestEvent: false,
    },
  );
  await staff.mutation(api.conventions.lifecycle.publishConvention, {
    conventionId,
  });

  // An event open for registration with its field already seated.
  async function event(
    playerCount: number,
    options: {
      standalone?: boolean;
      phases?: Phases;
    } = {},
  ) {
    const tournamentId = await staff.mutation(
      lifecycle.createTournamentWithPhases,
      {
        organizationId,
        name: "Draft",
        startDate,
        playerCapacity: 16,
        format: "standard",
        phases: options.phases ?? [swiss(3)],
      },
    );
    if (!options.standalone)
      await staff.mutation(api.conventions.events.attachTournament, {
        conventionId,
        tournamentId,
      });
    await staff.mutation(lifecycle.publishTournament, { tournamentId });
    const ids = await registerPlayers(t, tournamentId, playerCount);
    return { tournamentId, ids };
  }
  const board = ({ tournamentId }: { tournamentId: Id<"tournaments"> }) =>
    staff.query(rounds.getPairingsBoard, { tournamentId });
  const tables = async (roundId: Id<"tournamentRounds">) =>
    (await staff.query(rounds.listRoundPairings, { roundId })).flatMap(
      ({ match }) => match.tableNumber ?? [],
    );
  const start = async ({ tournamentId }: { tournamentId: Id<"tournaments"> }) =>
    await tables(
      await staff.mutation(rounds.startTournament, { tournamentId }),
    );
  const nextRound = async (target: { tournamentId: Id<"tournaments"> }) => {
    await playOutCurrentRound(t, target.tournamentId);
    return await tables(
      await staff.mutation(rounds.generateNextRound, {
        tournamentId: target.tournamentId,
      }),
    );
  };
  return { t, staff, event, board, tables, start, nextRound };
}

test("convention events start after tables in use, then keep their numbers", async () => {
  const { staff, event, board, start, nextRound } = await hall();
  const [first, second, third, standalone] = [
    await event(7),
    await event(4),
    await event(4),
    await event(4, { standalone: true }),
  ];
  // Nothing is running, so everyone would start at the first table.
  expect((await board(second)).nextStartingTable).toBe(1);
  // The seventh player has a bye. Table 4 is spare for one late entry.
  expect(await start(first)).toEqual([1, 2, 3]);

  const reviewed = await board(third);
  expect(reviewed.nextStartingTable).toBe(5);
  expect(await start(second)).toEqual([5, 6]);
  expect(await start(standalone)).toEqual([1, 2]);

  // The review showed table 5. Another event has taken it since.
  await expect(
    staff.mutation(rounds.advance, {
      tournamentId: third.tournamentId,
      expectedTarget: reviewed.advanceTarget,
    }),
  ).rejects.toThrow(/Review the next step/);
  expect((await board(third)).nextStartingTable).toBe(7);
  expect(await start(third)).toEqual([7, 8]);

  await staff.mutation(lifecycle.cancelTournament, {
    tournamentId: first.tournamentId,
  });
  expect(await nextRound(second)).toEqual([5, 6]);
  expect((await board(second)).tournament.startingTable).toBeUndefined();
});

test("a later event reuses the first gap it fits", async () => {
  const { t, event, start } = await hall();
  const over = await event(4, { phases: [swiss(1)] });
  expect(await start(over)).toEqual([1, 2]);
  expect(await start(await event(4))).toEqual([3, 4]);
  // The final round is in. Nobody has to mark the event complete.
  await playOutCurrentRound(t, over.tournamentId);
  expect(await start(await event(6))).toEqual([5, 6, 7]);
  expect(await start(await event(4))).toEqual([1, 2]);
});

test("fixed and moved tables and a table whose player dropped stay in use", async () => {
  const { staff, event, board, start } = await hall();
  const running = await event(6);
  const waiting = await event(4);
  await staff.mutation(registrations.setFixedTable, {
    registrationId: running.ids[0],
    table: 5,
    expectedTable: null,
  });
  expect(await start(running)).toEqual([1, 2, 5]);
  // Tables 1 to 3 stay with the running event for its next round.
  expect((await board(waiting)).nextStartingTable).toBe(6);

  const roundId = (await board(running)).liveRound!.roundId;
  const pairings = await staff.query(rounds.listRoundPairings, { roundId });
  await staff.mutation(rounds.changeTable, {
    roundId,
    matchId: pairings[1].match._id,
    from: 2,
    to: 7,
    expectedOccupant: null,
    expectedRevision: 0,
  });
  expect((await board(waiting)).nextStartingTable).toBe(8);

  for (const { players } of pairings.slice(0, 2))
    await organizerDrop(staff, players[0].playerId);
  // Four players need two tables, but the current round still holds 5 and 7.
  expect((await board(waiting)).nextStartingTable).toBe(3);
  expect((await board(await event(6))).nextStartingTable).toBe(8);
});

test("a shrinking bracket frees its tables after the next draw", async () => {
  const { event, board, start, nextRound } = await hall();
  const running = await event(8, { phases: [bracket] });
  const waiting = await event(4);
  expect(await start(running)).toEqual([1, 2, 3, 4]);
  expect((await board(waiting)).nextStartingTable).toBe(5);
  expect(await nextRound(running)).toEqual([1, 2]);
  expect((await board(waiting)).nextStartingTable).toBe(3);
});

test("staff can choose table 1 or return to the automatic number", async () => {
  const { staff, event, board, start, nextRound } = await hall();
  const running = await event(4);
  const waiting = await event(4);
  await start(running);
  const set = (
    { tournamentId }: { tournamentId: Id<"tournaments"> },
    table: number | null,
    expectedTable: number | null,
  ) =>
    staff.mutation(lifecycle.setStartingTable, {
      tournamentId,
      table,
      expectedTable,
    });
  await set(waiting, 1, null);
  expect((await board(waiting)).nextStartingTable).toBe(1);
  await expect(set(waiting, 9, null)).rejects.toThrow(/changed/);
  await set(waiting, null, 1);
  expect((await board(waiting)).nextStartingTable).toBe(3);

  // The running event moves for its next round. Both blocks are reserved
  // until then.
  await set(running, 3, null);
  expect((await board(waiting)).nextStartingTable).toBe(5);
  expect(await nextRound(running)).toEqual([3, 4]);
  expect((await board(waiting)).nextStartingTable).toBe(1);
});

test("a re-paired match skips the next event's tables", async () => {
  const { staff, event, board, tables, start } = await hall();
  const held = await event(6);
  const next = await event(4);
  expect(await start(held)).toEqual([1, 2, 3]);
  expect(await start(next)).toEqual([4, 5]);
  const roundId = (await board(held)).liveRound!.roundId;
  const [{ match, players }] = await staff.query(rounds.listRoundPairings, {
    roundId,
  });
  await staff.mutation(rounds.breakPairing, { matchId: match._id });
  await staff.mutation(rounds.pairPlayers, {
    roundId,
    playerOneRegistrationId: players[0].playerId,
    playerTwoRegistrationId: players[1].playerId,
  });
  expect(await tables(roundId)).toEqual([2, 3, 6]);
  expect((await board(await event(4))).nextStartingTable).toBe(7);
});

test("held edits still skip other events after staff number later rounds", async () => {
  const { t, staff, event, board, tables, start } = await hall();
  const held = await event(4);
  expect(await start(held)).toEqual([1, 2]);
  const other = await event(4);
  expect(await start(other)).toEqual([3, 4]);
  await staff.mutation(lifecycle.setStartingTable, {
    tournamentId: held.tournamentId,
    table: 101,
    expectedTable: null,
  });
  const roundId = (await board(held)).liveRound!.roundId;
  const [{ match, players }] = await staff.query(rounds.listRoundPairings, {
    roundId,
  });
  await staff.mutation(rounds.breakPairing, { matchId: match._id });
  const repair = () =>
    staff.mutation(rounds.pairPlayers, {
      roundId,
      playerOneRegistrationId: players[0].playerId,
      playerTwoRegistrationId: players[1].playerId,
    });
  const extra = await rawSeed(t, "199 more running events", async (ctx) => {
    const { _id, _creationTime, ...copy } = (await ctx.db.get(
      other.tournamentId,
    ))!;
    const ids = [];
    for (let i = 0; i < 199; i++)
      ids.push(await ctx.db.insert("tournaments", copy));
    return ids;
  });
  await expect(repair()).rejects.toThrow(/Mark finished/);
  await rawSeed(t, "the extra events finish", async (ctx) => {
    for (const id of extra) await ctx.db.patch(id, { lifecycle: "completed" });
  });
  await repair();
  expect(await tables(roundId)).toEqual([2, 5]);
});

test("a running standalone event can return to table 1", async () => {
  const { staff, event, board, start, nextRound } = await hall();
  const solo = await event(4, { standalone: true });
  const set = (table: number | null, expectedTable: number | null) =>
    staff.mutation(lifecycle.setStartingTable, {
      tournamentId: solo.tournamentId,
      table,
      expectedTable,
    });
  await set(101, null);
  expect(await start(solo)).toEqual([101, 102]);
  // Settings clears the number when staff enter 1.
  await set(null, 101);
  expect((await board(solo)).nextStartingTable).toBe(1);
  expect(await nextRound(solo)).toEqual([1, 2]);
});

test("one late entry to an odd field stays clear of the next event", async () => {
  const { staff, event, start, nextRound } = await hall();
  const odd = await event(3);
  expect(await start(odd)).toEqual([1]);
  expect(await start(await event(4))).toEqual([3, 4]);
  const candidate = {
    tournamentId: odd.tournamentId,
    player: { displayName: "Late" },
  };
  await staff.mutation(registrations.admitLatePlayer, {
    ...candidate,
    reason: "Delay",
    expected: await staff.query(registrations.previewLateEntry, candidate),
  });
  expect(await nextRound(odd)).toEqual([1, 2]);
});

test("rewinding round one releases the number, and a playoff keeps it", async () => {
  const { t, staff, event, board, start, nextRound } = await hall();
  const early = await event(4);
  const main = await event(8, {
    phases: [
      { ...swiss(1), phaseCutoff: { kind: "top_X_players", playerCount: 4 } },
      { ...bracket, phaseOrder: 2 },
    ],
  });
  const waiting = await event(4);
  expect(await start(early)).toEqual([1, 2]);
  expect(await start(main)).toEqual([3, 4, 5, 6]);
  await staff.mutation(lifecycle.cancelTournament, {
    tournamentId: early.tournamentId,
  });
  await staff.mutation(rounds.rewindLatestRound, {
    tournamentId: main.tournamentId,
  });
  expect((await board(main)).nextStartingTable).toBe(1);
  expect(await start(waiting)).toEqual([1, 2]);
  expect(await start(main)).toEqual([3, 4, 5, 6]);

  await playOutCurrentRound(t, main.tournamentId);
  const last = await event(4);
  // Swiss is over, but the playoff field is not drawn yet.
  expect((await board(last)).nextStartingTable).toBe(7);
  await staff.mutation(rounds.generateNextRound, {
    tournamentId: main.tournamentId,
  });
  expect((await board(last)).nextStartingTable).toBe(5);
  expect(await nextRound(main)).toEqual([3]);
});

test("a full hall refuses an automatic start until staff enter a table", async () => {
  const { t, staff, event, board, start } = await hall();
  const running = await event(4);
  const waiting = await event(4);
  await staff.mutation(lifecycle.setStartingTable, {
    tournamentId: running.tournamentId,
    table: 2,
    expectedTable: null,
  });
  await start(running);
  // Fill every remaining number with one running event's later block.
  await rawSeed(t, "a field no real event reaches", (ctx) =>
    ctx.db.patch(running.tournamentId, { confirmedRegistrationCount: 19_994 }),
  );
  expect(await board(waiting)).toMatchObject({
    nextStartingTable: null,
    nextStep: { ready: false, reason: expect.stringMatching(/enter a start/) },
  });
  await expect(start(waiting)).rejects.toThrow(/enter a starting table/);
  await staff.mutation(lifecycle.setStartingTable, {
    tournamentId: waiting.tournamentId,
    table: 500,
    expectedTable: null,
  });
  expect(await start(waiting)).toEqual([500, 501]);
});

test("too many running events refuse an automatic start instead of guessing", async () => {
  const { t, event, board, start } = await hall();
  const over = await event(4, { phases: [swiss(1)] });
  const waiting = await event(4);
  await start(over);
  await playOutCurrentRound(t, over.tournamentId);
  expect((await board(waiting)).nextStartingTable).toBe(1);
  await rawSeed(
    t,
    "200 more events that finished but were never marked complete",
    async (ctx) => {
      const { _id, _creationTime, ...copy } = (await ctx.db.get(
        over.tournamentId,
      ))!;
      for (let i = 0; i < 200; i++) await ctx.db.insert("tournaments", copy);
    },
  );
  await expect(start(waiting)).rejects.toThrow(/Mark finished/);
});
