import { expect, test } from "vitest";
import { api } from "./_generated/api";
import {
  organizerDrop,
  organizerIdentity,
  playOutCurrentRound,
  playerIdentity,
  rawSeed,
  seedTournamentWithPlayers,
  playerStandings,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

const { rounds, player, publicResults } = api.tournaments;

async function heldField(playerCount = 17) {
  const t = createConvexTest(true);
  const { tournamentId } = await seedTournamentWithPlayers(t, {
    name: "Winter Open",
    playerCount,
    playerNames: [
      "Zoe Adams",
      "Alex Young",
      "Adams, Pat",
      "Éva O’Reilly",
      "Bo",
      "Bo",
      "person@host",
      "hidden @ example.org",
    ],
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
        bestOf: 5,
      },
    ],
  });
  const organizer = t.withIdentity(organizerIdentity);
  const roundId = await organizer.mutation(rounds.startTournament, {
    tournamentId,
  });
  const args = {
    tournamentId,
    roundId,
    kind: "pairings",
    requestKey: "preview",
  } as const;
  return { t, organizer, args };
}

test("17 held entrants keep eight tables through one and all results, with safe, stable names", async () => {
  const { organizer, args } = await heldField();
  const read = () => organizer.query(rounds.getRoundPrint, args);
  const sheet = await read();
  if (sheet?.kind !== "pairings") throw new Error("Missing pairings");
  expect(sheet.held).toBe(true);
  expect(sheet.tables.map((t) => t.table)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  expect(sheet.byes).toHaveLength(1);
  const players = sheet.tables
    .flatMap((t) => [t.one, t.two])
    .concat(sheet.byes);
  expect(new Set(players.map((p) => p.number)).size).toBe(17);
  expect(players.filter((p) => p.name === "Bo")).toHaveLength(2);
  expect(players.filter((p) => p.name === "Unnamed player")).toHaveLength(2);
  expect(JSON.stringify(sheet)).not.toMatch(
    /@|person|hidden|Id"|email|notes|invite/i,
  );
  expect(
    await organizer.query(rounds.getRoundPrint, { ...args, kind: "standings" }),
  ).toBeNull();

  const matches = await organizer.query(rounds.listRoundPairings, {
    roundId: args.roundId,
  });
  for (const { match, players } of matches) {
    if (!match.tableNumber) continue;
    await organizer.mutation(rounds.recordMatchResult, {
      matchId: match._id,
      playerOneRegistrationId: players[0].playerId,
      playerTwoRegistrationId: players[1].playerId,
      playerOneGameWins: 2,
      playerTwoGameWins: 0,
      note: "Private note",
    });
    if (match.tableNumber === 1) expect(await read()).toEqual(sheet);
  }
  expect(await read()).toEqual(sheet);
  await organizer.mutation(rounds.completeRound, { roundId: args.roundId });
  expect(await read()).toEqual({ ...sheet, held: false });
  const standings = await organizer.query(rounds.getRoundPrint, {
    ...args,
    kind: "standings",
  });
  if (standings?.kind !== "standings") throw new Error("Missing standings");
  expect(
    standings.rows.map((r) => r.player).sort((a, b) => a.number - b.number),
  ).toEqual(players.sort((a, b) => a.number - b.number));
  expect(standings.rows.map((r) => r.rank)).toEqual(
    Array.from({ length: 17 }, (_, i) => i + 1),
  );
  expect(JSON.stringify(standings)).not.toMatch(
    /@|Id"|playoff|status|eliminated|sortKey|Private note/i,
  );
});

test("a held Top 8 leaves Swiss sheets and player/public reads alone, then releases exactly those tables", async () => {
  const { t, organizer, args } = await heldField();
  const { tournamentId } = args;
  const {
    tournament: { publicCode },
  } = await organizer.query(api.tournaments.lifecycle.getTournamentSetup, {
    tournamentId,
  });
  await playOutCurrentRound(t, tournamentId);
  const standings = () =>
    organizer.query(rounds.getRoundPrint, { ...args, kind: "standings" });
  const before = await standings();
  const roundId = await organizer.mutation(rounds.generateNextRound, {
    tournamentId,
  });
  const entrant = t.withIdentity(playerIdentity(1));
  const visible = () =>
    Promise.all([
      t.query(publicResults.getPublicMatches, { publicCode, roundId }),
      t.query(publicResults.getPublicStandings, { publicCode }),
      entrant.query(player.getMyCurrentMatch, { tournamentId }),
      playerStandings(entrant, { tournamentId }),
      organizer.query(rounds.getPairingsBoard, { tournamentId }),
    ]);
  const prior = await visible();
  expect(prior[0]?.round?.roundId).toEqual(args.roundId);
  const sheet = await organizer.query(rounds.getRoundPrint, {
    ...args,
    roundId,
  });
  if (sheet?.kind !== "pairings") throw new Error("Missing Top 8");
  expect(sheet).toMatchObject({
    held: true,
    bestOf: 5,
    round: "Round 2 · Quarterfinals",
  });
  expect(sheet.tables).toHaveLength(4);
  expect(await standings()).toEqual(before);
  expect(await visible()).toEqual(prior);

  await organizer.mutation(rounds.publishPairings, { roundId });
  expect(
    await organizer.query(rounds.getRoundPrint, { ...args, roundId }),
  ).toEqual({ ...sheet, held: false });
  const released = await t.query(publicResults.getPublicMatches, {
    publicCode,
    roundId,
  });
  expect(
    released?.matches.map((m) => [
      m.tableNumber,
      ...m.players.map((p) => p.name ?? "Unnamed player"),
    ]),
  ).toEqual(sheet.tables.map((t) => [t.table, t.one.name, t.two.name]));
  expect(
    await organizer.query(rounds.getRoundPrint, {
      ...args,
      roundId,
      kind: "standings",
    }),
  ).toBeNull();
});

test("breaking, re-pairing and rewinding invalidate the original selection", async () => {
  const { organizer, args } = await heldField();
  const read = () => organizer.query(rounds.getRoundPrint, args);
  const original = await read();
  const table = (
    await organizer.query(rounds.listRoundPairings, { roundId: args.roundId })
  ).find((row) => row.match.tableNumber === 1)!;
  await organizer.mutation(rounds.breakPairing, { matchId: table.match._id });
  expect(await read()).toBeNull();
  await organizer.mutation(rounds.pairPlayers, {
    roundId: args.roundId,
    playerOneRegistrationId: table.players[0].playerId,
    playerTwoRegistrationId: table.players[1].playerId,
  });
  expect(original?.revision).toBe(0);
  expect((await read())?.revision).toBe(2);
  const board = await organizer.query(rounds.getPairingsBoard, {
    tournamentId: args.tournamentId,
  });
  expect(board.phases[0].rounds[0].pairingRevision).toBe(2);
  await organizer.mutation(rounds.rewindLatestRound, {
    tournamentId: args.tournamentId,
  });
  expect(await read()).toBeNull();
});

test("only active staff in this event's organization can preview or recheck", async () => {
  const { t, organizer, args } = await heldField();
  const expected = await organizer.query(rounds.getRoundPrint, args);
  const viewer = t.withIdentity(playerIdentity(1));
  await expect(t.query(rounds.getRoundPrint, args)).rejects.toThrow();
  const membership = await rawSeed(
    t,
    "Give an entrant a staff role in another organization",
    async (ctx) => {
      const user = await ctx.db
        .query("users")
        .withIndex("by_tokenIdentifier", (q) =>
          q.eq("tokenIdentifier", playerIdentity(1).tokenIdentifier),
        )
        .unique();
      const other = await ctx.db.insert("organizations", {
        name: "Other",
        slug: "other",
        createdBy: user!._id,
        status: "active",
        reviewStatus: "approved",
        updatedAt: Date.now(),
      });
      return await ctx.db.insert("organizationMemberships", {
        organizationId: other,
        userId: user!._id,
        email: playerIdentity(1).email,
        role: "staff",
        status: "active",
        updatedAt: Date.now(),
      });
    },
  );
  await expect(viewer.query(rounds.getRoundPrint, args)).rejects.toThrow(
    "Unauthorized",
  );
  const {
    tournament: { organizationId },
  } = await organizer.query(api.tournaments.lifecycle.getTournamentSetup, {
    tournamentId: args.tournamentId,
  });
  const otherTournament = await organizer.mutation(
    api.tournaments.lifecycle.createTournamentWithPhases,
    {
      organizationId,
      name: "Different event",
      startDate: Date.now(),
      playerCapacity: 16,
      format: "standard",
      phases: [{ phaseOrder: 1, phaseRoundMode: "fixed", phaseTotalRounds: 1 }],
    },
  );
  expect(
    await organizer.query(rounds.getRoundPrint, {
      ...args,
      tournamentId: otherTournament,
    }),
  ).toBeNull();
  expect(
    await organizer.query(rounds.getRoundPrint, {
      ...args,
      requestKey: "x".repeat(65),
    }),
  ).toBeNull();
  for (const role of ["staff", "admin", "owner"] as const) {
    await rawSeed(
      t,
      "Exercise membership roles independently of invitations",
      (ctx) =>
        ctx.db.patch("organizationMemberships", membership, {
          organizationId,
          role,
        }),
    );
    expect(await viewer.query(rounds.getRoundPrint, args)).toEqual(expected);
  }
  await rawSeed(t, "Revoke membership between preview and printing", (ctx) =>
    ctx.db.patch("organizationMemberships", membership, { status: "inactive" }),
  );
  await expect(
    viewer.query(rounds.getRoundPrint, { ...args, requestKey: "recheck" }),
  ).rejects.toThrow("Unauthorized");
});

test("a short Top 8 opens with a seeded bye and a departed winner gives a subsequent walkover", async () => {
  const { t, organizer, args } = await heldField(7);
  const { tournamentId } = args;
  await playOutCurrentRound(t, tournamentId);
  const quarterfinal = await organizer.mutation(rounds.generateNextRound, {
    tournamentId,
  });
  const opener = await organizer.query(rounds.getRoundPrint, {
    ...args,
    roundId: quarterfinal,
  });
  if (opener?.kind !== "pairings") throw new Error("Missing quarterfinal");
  expect(opener.byeLabel).toBe("Bye");
  expect(opener.byes).toHaveLength(1);
  expect(opener.tables).toHaveLength(3);

  const [bye] = await organizer.query(rounds.listRoundPairings, {
    roundId: quarterfinal,
  });
  expect(bye.players[0].isBye).toBe(true);
  await organizerDrop(organizer, bye.players[0].playerId);
  await playOutCurrentRound(t, tournamentId);
  const semifinal = await organizer.mutation(rounds.generateNextRound, {
    tournamentId,
  });
  const next = await organizer.query(rounds.getRoundPrint, {
    ...args,
    roundId: semifinal,
  });
  if (next?.kind !== "pairings") throw new Error("Missing semifinal");
  expect(next.byeLabel).toBe("Walkover");
  expect(next.byes).toHaveLength(1);
  expect(next.tables).toHaveLength(1);
});
