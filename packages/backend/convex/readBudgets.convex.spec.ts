import { expect, test, vi } from "vitest";

import { api } from "./_generated/api";
import type { Doc, Id, TableNames } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { deleteTournamentOperationalDataBatch } from "./model/deletion";
import { playerTournaments, publicTournaments } from "./model/discovery";
import { opponentDecklist, playerViewWithRows } from "./model/playerView";
import { newestSession } from "./model/series";
import { singleEliminationSeatWinners } from "./model/singleElimination";
import { replaceStandingsForRound } from "./model/standings";
import { tablesInUseByOthers } from "./model/startingTable";
import {
  currentRound,
  organizerDrop,
  organizerIdentity,
  playerIdentity,
  playOutCurrentRound,
  rawSeed,
  registerPlayers,
  seedOrganizer,
  seedTournamentWithPlayers,
  specPublicCode,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

// How many documents and ranges the hot paths read. Behavior is covered by each
// feature's own suite. These fail when a read is repeated or unbounded again.

type T = ReturnType<typeof createConvexTest>;
const { rounds, lifecycle } = api.tournaments;

// Runs a model function and counts the tables it queries and the documents it
// gets by id.
async function reads<R>(t: T, run: (ctx: MutationCtx) => Promise<R>) {
  return await t.run(async (ctx) => {
    const query = vi.spyOn(ctx.db, "query");
    const get = vi.spyOn(ctx.db, "get");
    try {
      const result = await run(ctx);
      return {
        result,
        queried: query.mock.calls.map(([table]) => table as string),
        got: (get.mock.calls as unknown[][]).map((args) => args.join(":")),
      };
    } finally {
      query.mockRestore();
      get.mockRestore();
    }
  });
}
// Counts the rows a function reads from one table with take, in the index's
// own order.
async function rowsRead(
  ctx: MutationCtx,
  counted: TableNames,
  run: () => Promise<unknown>,
) {
  let rows = 0;
  const query = ctx.db.query.bind(ctx.db);
  const spy = vi.spyOn(ctx.db, "query").mockImplementation(((
    table: TableNames,
  ) => {
    const builder = query(table);
    if (table !== counted) return builder;
    const withIndex = builder.withIndex.bind(builder);
    builder.withIndex = ((...args: Parameters<typeof withIndex>) => {
      const range = withIndex(...args);
      const take = range.take.bind(range);
      range.take = async (n) => {
        const found = await take(n);
        rows += found.length;
        return found;
      };
      return range;
    }) as typeof builder.withIndex;
    return builder;
  }) as typeof ctx.db.query);
  try {
    await run();
  } finally {
    spy.mockRestore();
  }
  return rows;
}

const count = (names: string[], name: string) =>
  names.filter((each) => each === name).length;

async function bracket(playerCount: number) {
  const t = createConvexTest();
  const seeded = await seedTournamentWithPlayers(t, {
    name: "Bracket",
    playerCount,
    phases: [
      {
        phaseOrder: 1,
        phaseType: "single_elimination",
        phaseRoundMode: "dynamic",
      },
    ],
  });
  const organizer = t.withIdentity(organizerIdentity);
  const { tournamentId } = seeded;
  await organizer.mutation(rounds.startTournament, { tournamentId });
  await playOutCurrentRound(t, tournamentId);
  return { t, organizer, ...seeded };
}

test("a bracket round reads the previous standings once", async () => {
  const { t, organizer, tournamentId } = await bracket(8);
  await organizer.mutation(rounds.generateNextRound, { tournamentId });
  await playOutCurrentRound(t, tournamentId);
  const round = await currentRound(t, tournamentId);
  const rows = () =>
    t.run(async (ctx) =>
      (
        await ctx.db
          .query("roundStandings")
          .withIndex("by_tournamentRoundId_and_rank", (q) =>
            q.eq("tournamentRoundId", round._id),
          )
          .collect()
      ).map(({ _id, _creationTime, updatedAt: _updatedAt, ...row }) => row),
    );
  const before = await rows();
  const { queried } = await reads(t, async (ctx) => {
    await replaceStandingsForRound(
      ctx,
      (await ctx.db.get("tournaments", tournamentId))!,
      (await ctx.db.get("tournamentPhases", round.tournamentPhaseId))!,
      round,
    );
  });
  // The rows being replaced, then the previous round's.
  expect(count(queried, "roundStandings")).toBe(2);
  expect(await rows()).toEqual(before);
});

test("bracket seat winners come from one range, with a departed winner's seat left empty", async () => {
  const { t, organizer, tournamentId } = await bracket(16);
  const round = await currentRound(t, tournamentId);
  const winners = () =>
    reads(t, (ctx) => singleEliminationSeatWinners(ctx, round));
  const full = await winners();
  expect(full.result).toHaveLength(8);
  expect(full.result).not.toContain(null);
  expect(full.got).toEqual([]);
  expect(count(full.queried, "tournamentRegistrations")).toBe(1);

  await organizerDrop(organizer, full.result[2]!._id);
  const { result } = await winners();
  expect(result.map((player) => player?._id ?? null)).toEqual(
    full.result.map((player, seat) => (seat === 2 ? null : player!._id)),
  );
});

test("deletion doesn't read the whole round again on each pass", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedTournamentWithPlayers(t, {
    name: "Large",
    playerCount: 2,
  });
  await t
    .withIdentity(organizerIdentity)
    .mutation(rounds.startTournament, { tournamentId });
  await rawSeed(
    t,
    "a full field's matches, without signing in 2,048 players",
    async (ctx) => {
      const match = (await ctx.db.query("tournamentMatches").first())!;
      const seat = (await ctx.db.query("tournamentMatchPlayers").first())!;
      const copy = <D extends { _id: unknown; _creationTime: number }>({
        _id,
        _creationTime,
        ...fields
      }: D) => fields;
      for (let i = 0; i < 1023; i++) {
        const tournamentMatchId = await ctx.db.insert(
          "tournamentMatches",
          copy(match),
        );
        for (let n = 0; n < 2; n++)
          await ctx.db.insert("tournamentMatchPlayers", {
            ...copy(seat),
            tournamentMatchId,
          });
      }
    },
  );
  const left = () =>
    t.run(
      async (ctx) => (await ctx.db.query("tournamentMatches").collect()).length,
    );
  let matchesRead = 0;
  let passes = 0;
  for (let done = false; !done; passes += 1) {
    expect(passes).toBeLessThan(20);
    matchesRead += await t.run((ctx) =>
      rowsRead(ctx, "tournamentMatches", async () => {
        done = await deleteTournamentOperationalDataBatch(ctx, tournamentId);
      }),
    );
  }
  expect(await left()).toBe(0);
  // Each is read at least once. Reading the whole round on every pass would
  // total over 3,500.
  expect(matchesRead).toBeGreaterThanOrEqual(1024);
  expect(matchesRead).toBeLessThan(2 * 1024);
});

test("a page reads each shared organizer, convention and series once", async () => {
  const t = createConvexTest();
  const { organizationId, userId } = await seedOrganizer(t);
  const base = {
    organizationId,
    createdBy: userId,
    visibility: "public",
    isTestEvent: false,
    playerCapacity: 32,
    confirmedRegistrationCount: 0,
    updatedAt: 1,
    timeZone: "UTC",
  } as const;
  const parents = await rawSeed(
    t,
    "a page of sessions sharing every parent",
    async (ctx) => {
      const conventionId = await ctx.db.insert("conventions", {
        ...base,
        name: "Fest",
        publicCode: specPublicCode(100),
        lifecycle: "registration",
        startDate: 1,
        endDate: 500,
        availableTicketWindows: [],
        badgeRequiredForChildEvents: false,
      });
      const seriesId = await ctx.db.insert("eventSeries", {
        organizationId,
        createdBy: userId,
        publicCode: specPublicCode(101),
        repeats: false,
        updatedAt: 1,
      });
      const participantId = await ctx.db.insert("participants", {
        userId,
        updatedAt: 1,
      });
      for (let i = 0; i < 20; i++) {
        const tournamentId = await ctx.db.insert("tournaments", {
          ...base,
          name: "Draft",
          publicCode: specPublicCode(i),
          conventionId,
          seriesId,
          startDate: 1,
          lifecycle: "upcoming",
          registration: "open",
          seed: 1,
          format: "standard",
          autoPublishPairings: false,
          decklistRequired: false,
          enforceDecklistLegality: true,
          registrationRequiresApproval: false,
        });
        await ctx.db.insert("tournamentRegistrations", {
          tournamentId,
          participantId,
          entryStatus: "confirmed",
          participationStatus: "active",
          createdAt: 1,
          updatedAt: 1,
          tiebreakRandom: 1,
          tournamentStartDate: 1,
        });
      }
      return { conventionId, seriesId };
    },
  );
  const paginationOpts = { cursor: null, numItems: 25 };
  const listed = await reads(t, (ctx) =>
    publicTournaments(ctx, { today: 1, paginationOpts }),
  );
  expect(listed.result.page).toHaveLength(20);
  expect(listed.result.page[19]).toMatchObject({
    conventionId: parents.conventionId,
    series: { publicCode: specPublicCode(101) },
  });
  expect(listed.got.sort()).toEqual(
    [
      "conventions:" + parents.conventionId,
      "eventSeries:" + parents.seriesId,
      "organizations:" + organizationId,
    ].sort(),
  );

  const mine = await reads(t.withIdentity(organizerIdentity) as T, (ctx) =>
    playerTournaments(ctx, { paginationOpts }),
  );
  expect(mine.result.page).toHaveLength(20);
  expect(count(mine.got, "organizations:" + organizationId)).toBe(1);
});

test("a player's match view reads each document once", async () => {
  const t = createConvexTest();
  const { tournamentId, registrationIds } = await seedTournamentWithPlayers(t, {
    name: "Match",
    playerCount: 2,
  });
  await t
    .withIdentity(organizerIdentity)
    .mutation(rounds.startTournament, { tournamentId });
  // A released list adds the link to the opponent's.
  await rawSeed(t, "a list without the card catalog", async (ctx) => {
    await ctx.db.patch("tournaments", tournamentId, {
      decklistRequired: true,
      decklistPublication: "start",
    });
    const [, registrationId] = registrationIds;
    const decklistId = await ctx.db.insert("tournamentDecklists", {
      tournamentId,
      registrationId,
      maindeck: [{ name: "Island", catalogName: "Island", quantity: 60 }],
      sideboard: [],
      verdict: {
        revision: 1,
        format: "standard",
        enforceDecklistLegality: true,
        dataVersion: "1",
        status: "legal",
      },
      updatedAt: 1,
    });
    await ctx.db.patch("tournamentRegistrations", registrationId, {
      decklistId,
      decklistCode: "ABCDEFGHJK",
      decklistRevision: 1,
    });
  });
  const { result, got, queried } = await reads(t, async (ctx) => {
    const tournament = (await ctx.db.get("tournaments", tournamentId))!;
    const me = (await ctx.db.get(
      "tournamentRegistrations",
      registrationIds[0],
    ))!;
    return await playerViewWithRows(ctx, tournament, me);
  });
  expect(result.rows).toMatchObject({
    match: { tournamentId },
    round: { roundNumber: 1 },
    players: [{ isBye: false }, { isBye: false }],
    opponent: { _id: registrationIds[1] },
  });
  expect(got).toHaveLength(new Set(got).size);
  expect(count(queried, "tournamentPhases")).toBe(1);
  const link = result.kind === "match" && result.opponent?.decklist;
  if (!link) throw new Error("Expected a link to the opponent's list");

  // Following it builds the same view, then reads the one list.
  const list = await reads(t.withIdentity(playerIdentity(1)) as T, (ctx) =>
    opponentDecklist(ctx, link),
  );
  expect(list.result).toMatchObject({ maindeck: [{ name: "Island" }] });
  expect(count(list.got, "tournamentRegistrations:" + registrationIds[1])).toBe(
    1,
  );

  // The documents never reach the player.
  const view = await t
    .withIdentity(playerIdentity(1))
    .query(api.tournaments.player.getMyCurrentMatch, { tournamentId });
  expect(view.kind).toBe("match");
  expect(view).not.toHaveProperty("rows");
});

test("checking a sibling event's tables skips ranges that can't hold any", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const staff = t.withIdentity(organizerIdentity);
  const startDate = Date.now();
  const conventionId = await staff.mutation(
    api.conventions.lifecycle.createConvention,
    {
      organizationId,
      name: "Hall",
      startDate,
      endDate: startDate + 86_400_000,
      playerCapacity: 100,
      isTestEvent: false,
    },
  );
  const event = async (playerMeeting: boolean) => {
    const tournamentId = await staff.mutation(
      lifecycle.createTournamentWithPhases,
      {
        organizationId,
        name: "Event",
        startDate,
        playerCapacity: 16,
        format: "standard",
        phases: [
          {
            phaseOrder: 1,
            phaseRoundMode: "fixed",
            phaseTotalRounds: 3,
            playerMeeting,
          },
        ],
      },
    );
    await staff.mutation(api.conventions.events.attachTournament, {
      conventionId,
      tournamentId,
    });
    await staff.mutation(lifecycle.publishTournament, { tournamentId });
    await registerPlayers(t, tournamentId, 4);
    return tournamentId;
  };
  await staff.mutation(api.conventions.lifecycle.publishConvention, {
    conventionId,
  });
  const inUse = (id: Id<"tournaments">) =>
    reads(t, async (ctx) => {
      const tournament = await ctx.db.get("tournaments", id);
      return await tablesInUseByOthers(ctx, tournament as Doc<"tournaments">);
    });
  const waiting = await event(false);

  const playing = await event(false);
  await staff.mutation(rounds.startTournament, { tournamentId: playing });
  const first = await inUse(waiting);
  // No spare table for an even field: tables 1 and 2.
  expect(first.result).toEqual([{ from: 1, to: 2 }]);
  // Nothing sits below table 1.
  expect(count(first.queried, "tournamentMatches")).toBe(1);

  const meeting = await event(true);
  const { phases } = await staff.query(rounds.getPairingsBoard, {
    tournamentId: meeting,
  });
  await staff.mutation(api.tournaments.playerMeeting.startPlayerMeeting, {
    phaseId: phases[0].phase._id,
  });
  const second = await inUse(waiting);
  expect(second.result).toEqual([
    { from: 1, to: 2 },
    { from: 3, to: 4 },
  ]);
  // The meeting needs only its last seat, and no count of its field.
  expect(count(second.queried, "playerMeetingSeats")).toBe(1);
  expect(count(second.queried, "participationCounts")).toBe(1);
});

test("the newest session is looked for among the latest hundred only", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const tournamentId = await t
    .withIdentity(organizerIdentity)
    .mutation(lifecycle.createTournamentWithPhases, {
      organizationId,
      name: "Weekly",
      startDate: Date.now(),
      playerCapacity: 8,
      format: "standard",
      phases: [{ phaseOrder: 1, phaseRoundMode: "dynamic" }],
    });
  const addDeleting = (sessions: number) =>
    rawSeed(t, "sessions all being deleted at once", async (ctx) => {
      const { _id, _creationTime, ...event } = (await ctx.db.get(
        "tournaments",
        tournamentId,
      ))!;
      for (let i = 0; i < sessions; i++)
        await ctx.db.insert("tournaments", {
          ...event,
          pendingCleanup: "delete",
        });
    });
  const seriesId = await rawSeed(t, "a series of its own", async (ctx) => {
    const event = (await ctx.db.get("tournaments", tournamentId))!;
    const id = await ctx.db.insert("eventSeries", {
      organizationId,
      createdBy: event.createdBy,
      publicCode: specPublicCode(1),
      repeats: false,
      updatedAt: 1,
    });
    await ctx.db.patch("tournaments", tournamentId, { seriesId: id });
    return id;
  });
  const newest = () => t.run((ctx) => newestSession(ctx, seriesId));
  await addDeleting(99);
  expect((await newest())?._id).toBe(tournamentId);
  await addDeleting(1);
  expect(await newest()).toBeNull();
});
