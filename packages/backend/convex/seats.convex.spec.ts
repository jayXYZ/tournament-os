import { expect, test, vi } from "vitest";

import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import * as clock from "./model/clock";
import * as eventDetails from "./model/eventDetails";
import {
  hasSeats,
  releaseSeats,
  resizeSeats,
  seatsTaken,
  spreadSeats,
  takeSeats,
} from "./model/seats";
import {
  organizerIdentity,
  playOutCurrentRound,
  playerIdentity,
  registerPlayers,
  seedOrganizer,
  seedTournamentWithPlayers,
} from "./specHelpers";
import { createConvexTest, lastSeatRowFirst } from "./specHelpers.runtime";

async function event(playerCapacity: number) {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t, 1000);
  const organizer = t.withIdentity(organizerIdentity);
  const tournamentId = await organizer.mutation(
    api.tournaments.lifecycle.createTournamentWithPhases,
    {
      organizationId,
      name: "Seats",
      startDate: Date.now(),
      playerCapacity,
      format: "standard",
      phases: [{ phaseOrder: 1, phaseRoundMode: "dynamic" }],
    },
  );
  await organizer.mutation(api.tournaments.lifecycle.publishTournament, {
    tournamentId,
  });
  const rows = () =>
    t.run((ctx) =>
      ctx.db
        .query("seatCounts")
        .withIndex("by_ownerId_and_shard", (q) => q.eq("ownerId", tournamentId))
        .collect(),
    );
  return { t, organizer, tournamentId, rows };
}

const owner = (_id: Id<"tournaments">, playerCapacity: number) => ({
  _id,
  playerCapacity,
});

// Around every change in the number of rows, and capacities that don't divide
// evenly between them.
test.each([2, 15, 16, 17, 33, 100, 255, 257, 2048])(
  "an event for %i fills exactly and refuses one more",
  async (capacity) => {
    const { t, tournamentId, rows } = await event(capacity);
    const seats = owner(tournamentId, capacity);
    // Each in a transaction of its own order, as separate players are.
    const step = Math.max(1, Math.floor(capacity / 40));
    let taken = 0;
    while (taken < capacity) {
      const count = Math.min(step, capacity - taken);
      await t.run(async (ctx) => {
        spreadSeats(ctx);
        expect(await hasSeats(ctx, seats, count)).toBe(true);
        await takeSeats(ctx, seats, count);
      });
      taken += count;
    }
    await t.run(async (ctx) => {
      expect(await seatsTaken(ctx, tournamentId)).toBe(capacity);
      expect(await hasSeats(ctx, seats)).toBe(false);
    });
    await expect(t.run((ctx) => takeSeats(ctx, seats, 1))).rejects.toThrow(
      "No seat left",
    );
    const shares = (await rows()).map((row) => row.taken);
    expect(Math.max(...shares) - Math.min(...shares)).toBeLessThanOrEqual(1);
    // A seat given back is the only one free.
    await t.run(async (ctx) => {
      spreadSeats(ctx);
      await releaseSeats(ctx, seats);
      expect(await hasSeats(ctx, seats)).toBe(true);
      expect(await hasSeats(ctx, seats, 2)).toBe(false);
    });
  },
);

test("changing the capacity keeps the count and moves the limit", async () => {
  const { t, tournamentId } = await event(200);
  await t.run(async (ctx) => {
    await takeSeats(ctx, owner(tournamentId, 200), 30);
    for (const capacity of [30, 31, 500, 30]) {
      const seats = owner(tournamentId, capacity);
      await resizeSeats(ctx, seats);
      expect(await seatsTaken(ctx, tournamentId)).toBe(30);
      const free = capacity - 30;
      if (free) expect(await hasSeats(ctx, seats, free)).toBe(true);
      expect(await hasSeats(ctx, seats, free + 1)).toBe(false);
    }
  });
});

test("a line holds more than one session, and gives a session's seats back together", async () => {
  const { t, tournamentId, rows } = await event(8);
  const line = {
    ...owner(tournamentId, 8),
    onDemand: { opensAt: 0, closesAt: 1 },
  };
  await t.run(async (ctx) => {
    await takeSeats(ctx, line, 500);
    expect(await hasSeats(ctx, line)).toBe(false);
  });
  expect((await rows()).length).toBeGreaterThan(1);
  await t.run(async (ctx) => {
    // More than any one row has.
    await releaseSeats(ctx, line, 64);
    expect(await seatsTaken(ctx, tournamentId)).toBe(436);
    expect(await hasSeats(ctx, line, 64)).toBe(true);
    expect(await hasSeats(ctx, line, 65)).toBe(false);
  });
});

test("the organizer's capacity edit applies to the next player", async () => {
  const { t, organizer, tournamentId } = await event(40);
  await registerPlayers(t, tournamentId, 20);
  const resize = (playerCapacity: number) =>
    organizer.mutation(api.tournaments.lifecycle.updateTournamentSetup, {
      tournamentId,
      playerCapacity,
    });
  const join = (n: number) =>
    t
      .withIdentity(playerIdentity(n))
      .mutation(api.tournaments.registrations.registerSelf, { tournamentId });
  await expect(resize(19)).rejects.toThrow();
  await resize(20);
  await expect(join(21)).rejects.toThrow("Tournament is at capacity");
  await resize(21);
  await join(21);
  await expect(join(22)).rejects.toThrow("Tournament is at capacity");
  expect(await t.run((ctx) => seatsTaken(ctx, tournamentId))).toBe(21);
});

test("players registering together never oversell the event", async () => {
  const { t, tournamentId, rows } = await event(40);
  const results = await Promise.allSettled(
    Array.from({ length: 48 }, (_, n) =>
      t
        .withIdentity(playerIdentity(n + 1))
        .mutation(api.tournaments.registrations.registerSelf, { tournamentId }),
    ),
  );
  expect(results.filter((row) => row.status === "fulfilled")).toHaveLength(40);
  expect((await rows()).map((row) => row.taken)).toEqual([14, 13, 13]);
});

test("players registering and cancelling together use different rows", async () => {
  const { t, tournamentId, rows } = await event(40);
  const shares = async () =>
    (await rows()).map(({ shard, taken }) => [shard, taken]);
  await t.run((ctx) => takeSeats(ctx, owner(tournamentId, 40), 1));
  const player = t.withIdentity(playerIdentity(1));
  const random = lastSeatRowFirst();
  try {
    const args = { tournamentId };
    await player.mutation(api.tournaments.registrations.registerSelf, args);
    expect(await shares()).toEqual([
      [0, 1],
      [2, 1],
    ]);
    await player.mutation(
      api.tournaments.registrations.cancelMyRegistration,
      args,
    );
    expect(await shares()).toEqual([
      [0, 1],
      [2, 0],
    ]);
  } finally {
    random.mockRestore();
  }
});

// What the split is for: nearly every query of an event reads its document, so
// that stays as it was while players register and the clock runs.
test("registering and editing the details never write the event itself", async () => {
  const { t, organizer, tournamentId } = await event(8);
  const stored = () => t.run((ctx) => ctx.db.get("tournaments", tournamentId));
  const before = await stored();
  await registerPlayers(t, tournamentId, 4);
  await t
    .withIdentity(playerIdentity(4))
    .mutation(api.tournaments.registrations.cancelMyRegistration, {
      tournamentId,
    });
  await organizer.mutation(api.tournaments.lifecycle.updateTournamentDetails, {
    tournamentId,
    detailsMarkdown: "Doors at ten.",
  });
  expect(await stored()).toEqual(before);
});

test("the clock never writes the event, and lists and standings never read it", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedTournamentWithPlayers(t, {
    name: "Clock",
    playerCount: 4,
    autoPublishPairings: true,
  });
  const organizer = t.withIdentity(organizerIdentity);
  const player = t.withIdentity(playerIdentity(1));
  const args = { tournamentId };
  const stored = () => t.run((ctx) => ctx.db.get("tournaments", tournamentId));
  await organizer.mutation(api.tournaments.rounds.startTournament, args);
  await playOutCurrentRound(t, tournamentId);
  const roundId = await organizer.mutation(
    api.tournaments.rounds.generateNextRound,
    args,
  );
  const before = await stored();
  const { startTimer, pauseTimer, resumeTimer, clearTimer } =
    api.tournaments.timer;
  for (const control of [startTimer, pauseTimer, resumeTimer, clearTimer])
    await organizer.mutation(control, args);
  expect(await stored()).toEqual(before);

  const clockRead = vi.spyOn(clock, "tournamentClock");
  const detailsRead = vi.spyOn(eventDetails, "detailsMarkdown");
  const paginationOpts = { numItems: 10, cursor: null };
  try {
    const { getStandingsKey, getStandingsTable } = api.tournaments.player;
    const { key } = (await player.query(getStandingsKey, args))!;
    const standings = await player.query(getStandingsTable, { ...args, key });
    expect(standings?.rows).toHaveLength(4);
    await player.query(api.tournaments.player.getMyCurrentMatch, args);
    await player.query(api.tournaments.player.getMyAlerts, {});
    await organizer.query(api.tournaments.lifecycle.getTournamentSetup, args);
    const { page } = await organizer.query(
      api.tournaments.lifecycle.listForOrganization,
      {
        organizationId: before!.organizationId,
        lifecycle: "in_progress",
        paginationOpts,
      },
    );
    expect(page).toHaveLength(1);
    await player.query(api.tournaments.registrations.listMyTournaments, {
      paginationOpts,
    });
    const pairings = await organizer.query(
      api.tournaments.rounds.listRoundPairings,
      { roundId },
    );
    expect(pairings).toHaveLength(2);
    expect(clockRead).not.toHaveBeenCalled();
    expect(detailsRead).not.toHaveBeenCalled();
    const publicCode = before!.publicCode;
    const { getPublicTournament } = api.tournaments.lifecycle;
    await player.query(getPublicTournament, { publicCode });
    expect(clockRead).toHaveBeenCalled();
    clockRead.mockClear();
    // The board is where an organizer runs the clock.
    await organizer.query(api.tournaments.rounds.getPairingsBoard, args);
    expect(clockRead).toHaveBeenCalled();
  } finally {
    clockRead.mockRestore();
    detailsRead.mockRestore();
  }
});

test("the event's page reads the clock only in play, for those shown the pairings", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedTournamentWithPlayers(t, {
    name: "Players only",
    playerCount: 2,
  });
  await t
    .withIdentity(organizerIdentity)
    .mutation(api.tournaments.lifecycle.updateTournamentSetup, {
      tournamentId,
      pairingsAudience: "registered",
    });
  const { publicCode } = (await t.run((ctx) =>
    ctx.db.get("tournaments", tournamentId),
  ))!;
  const { getPublicTournament } = api.tournaments.lifecycle;
  const player = t.withIdentity(playerIdentity(1));
  const clockRead = vi.spyOn(clock, "tournamentClock");
  try {
    // Discovery lists only events still to start.
    const listed = await t.query(api.tournaments.lifecycle.listPublic, {
      today: 0,
      paginationOpts: { numItems: 10, cursor: null },
    });
    expect(listed.page).toHaveLength(1);
    await player.query(getPublicTournament, { publicCode });
    expect(clockRead).not.toHaveBeenCalled();
    await t
      .withIdentity(organizerIdentity)
      .mutation(api.tournaments.rounds.startTournament, { tournamentId });
    clockRead.mockClear();
    await t.query(getPublicTournament, { publicCode });
    expect(clockRead).not.toHaveBeenCalled();
    await player.query(getPublicTournament, { publicCode });
    expect(clockRead).toHaveBeenCalledTimes(1);
  } finally {
    clockRead.mockRestore();
  }
});
