import { expect, test } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  organizerDrop,
  organizerIdentity,
  playOutCurrentRound,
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
      phase?: ReturnType<typeof swiss> | typeof bracket;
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
        phases: [options.phase ?? swiss(3)],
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
  expect(await start(first)).toEqual([1, 2, 3]);

  const reviewed = await board(third);
  expect(reviewed.nextStartingTable).toBe(4);
  expect(await start(second)).toEqual([4, 5]);
  expect(await start(standalone)).toEqual([1, 2]);

  // The review showed table 4. Another event has taken it since.
  await expect(
    staff.mutation(rounds.advance, {
      tournamentId: third.tournamentId,
      expectedTarget: reviewed.advanceTarget,
    }),
  ).rejects.toThrow(/Review the next step/);
  expect((await board(third)).nextStartingTable).toBe(6);
  expect(await start(third)).toEqual([6, 7]);

  await staff.mutation(lifecycle.cancelTournament, {
    tournamentId: first.tournamentId,
  });
  expect(await nextRound(second)).toEqual([4, 5]);
  expect((await board(second)).tournament.startingTable).toBeUndefined();
});

test("a later event reuses the first gap it fits", async () => {
  const { t, event, start } = await hall();
  const over = await event(4, { phase: swiss(1) });
  expect(await start(over)).toEqual([1, 2]);
  expect(await start(await event(4))).toEqual([3, 4]);
  // The final round is in. Nobody has to mark the event complete.
  await playOutCurrentRound(t, over.tournamentId);
  expect(await start(await event(6))).toEqual([5, 6, 7]);
  expect(await start(await event(5))).toEqual([1, 2]);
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
  const running = await event(8, { phase: bracket });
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
