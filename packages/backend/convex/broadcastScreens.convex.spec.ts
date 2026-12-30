import { expect, test } from "vitest";

import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { adjudicate } from "./adjudicationFixtures.runtime";
import {
  organizerDrop,
  organizerIdentity,
  playOutCurrentRound,
  rawSeed,
  rejection,
  seedTournamentWithPlayers,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

// The commentary, standings and bracket overlays (model/broadcastScreens.ts),
// driven through the public functions.

const { desk, outputs, setup } = api.broadcasts;
const { lifecycle, rounds } = api.tournaments;

type SeedOptions = Parameters<typeof seedTournamentWithPlayers>[1];
const swiss = {
  phaseOrder: 1,
  phaseType: "swiss" as const,
  phaseRoundMode: "fixed" as const,
  phaseTotalRounds: 1,
};
const elimination = {
  phaseType: "single_elimination" as const,
  phaseRoundMode: "dynamic" as const,
};
const topCut = (playerCount: number) => [
  { ...swiss, phaseCutoff: { kind: "top_X_players" as const, playerCount } },
  { ...elimination, phaseOrder: 2 },
];

async function stream(options: Partial<SeedOptions> = {}) {
  const t = createConvexTest();
  const { tournamentId, registrationIds: ids } =
    await seedTournamentWithPlayers(t, {
      name: "Regional",
      playerCount: 4,
      ...options,
    });
  const owner = t.withIdentity(organizerIdentity);
  const event = { tournamentId };
  const { organizationId } = (
    await owner.query(lifecycle.getTournamentSetup, event)
  ).tournament;
  const broadcastId = await owner.mutation(setup.create, {
    organizationId,
    name: "Main stream",
  });
  await owner.mutation(setup.follow, {
    broadcastId,
    ...event,
    expectedTournamentId: null,
  });
  const [{ outputs: sources }] = await owner.query(setup.list, {
    organizationId,
  });
  const source = (label: string) => {
    const { code, outputId } = sources.find((row) => row.label === label)!;
    return { code, args: { outputId, ...event } };
  };
  const onDesk = async (kind: "standings" | "bracket") =>
    (await owner.query(desk.listScreens, { broadcastId })).find(
      (row) => row.kind === kind,
    )!;
  const standings = source("Standings");
  const tree = source("Bracket");
  return {
    t,
    owner,
    event,
    ids,
    organizationId,
    broadcastId,
    source,
    onDesk,
    standings: {
      ...standings,
      onAir: async () =>
        (await t.query(outputs.standings, { code: standings.code }))!,
    },
    bracket: {
      ...tree,
      onAir: async () => (await t.query(outputs.bracket, { code: tree.code }))!,
    },
    playRound: () => playOutCurrentRound(t, tournamentId),
    next: () => owner.mutation(rounds.generateNextRound, event),
    release: async () => {
      const { _id: roundId } = (await owner.query(
        rounds.getCurrentRound,
        event,
      ))!;
      const review = await owner.query(rounds.previewStandings, { roundId });
      await owner.mutation(rounds.releaseStandings, {
        roundId,
        expectedToken: review!.token,
      });
    },
  };
}

test("commentary shows the names, the line under them and the current round", async () => {
  const { t, owner, event, broadcastId, source } = await stream();
  const commentators = [{ name: "Ada", detail: "@ada" }, { name: "Grace" }];
  await owner.mutation(desk.setCommentators, {
    ...event,
    broadcastId,
    commentators,
  });
  await owner.mutation(rounds.startTournament, event);
  for (const [label, layout] of [
    ["Commentary bar", "bar"],
    ["Commentary nameplates", "nameplates"],
  ])
    expect(
      await t.query(outputs.commentary, { code: source(label).code }),
    ).toEqual({
      palette: "dark",
      layout,
      event: "Regional",
      round: "Round 1",
      commentators: [
        { name: "Ada", detail: "@ada" },
        { name: "Grace", detail: null },
      ],
    });
  const save = (rows: { name: string; detail?: string }[]) =>
    owner.mutation(desk.setCommentators, {
      ...event,
      broadcastId,
      commentators: rows,
    });
  await expect(save([{ name: " ", detail: "@ada" }])).rejects.toThrow(
    "cannot be blank",
  );
  await expect(save([{ name: "Ada", detail: "a".repeat(61) }])).rejects.toThrow(
    "60 characters",
  );
});

test("standings show one page of ranks and nothing that identifies a record", async () => {
  const { t, owner, event, ids, standings, playRound, onDesk } = await stream({
    playerCount: 18,
    playerNames: Array.from({ length: 18 }, (_, index) =>
      index === 0 ? "ada@example.com" : `Player ${index + 1}`,
    ),
  });
  await rawSeed(
    t,
    "a deck name arrives with a submitted list, which this scenario does not need",
    async (ctx) => {
      for (const id of ids)
        await ctx.db.patch("tournamentRegistrations", id, { deckName: "Burn" });
    },
  );
  await owner.mutation(rounds.startTournament, event);
  expect(await standings.onAir()).toEqual({
    palette: "dark",
    event: "Regional",
    commentators: [],
    showDecks: true,
    standings: null,
  });
  expect((await onDesk("standings")).showing).toBeNull();
  await playRound();
  const { _id: roundId } = (await owner.query(rounds.getCurrentRound, event))!;
  const rows = (await owner.query(rounds.listRoundStandings, { roundId })).map(
    ({ playerName, standing }) => ({
      rank: standing.rank,
      name: playerName!.includes("@") ? null : playerName,
      deck: "Burn",
      record: `${standing.matchWins}-${standing.matchLosses}`,
    }),
  );
  expect(rows).toHaveLength(18);
  expect((await standings.onAir()).standings).toEqual({
    round: "Round 1",
    pages: [rows.slice(0, 16)],
    timer: null,
  });
  await owner.mutation(desk.setPage, { ...standings.args, page: 2 });
  await owner.mutation(desk.setShowDecks, {
    ...standings.args,
    showDecks: false,
  });
  expect(await standings.onAir()).toMatchObject({
    showDecks: false,
    standings: {
      pages: [rows.slice(16).map((row) => ({ ...row, deck: null }))],
    },
  });

  // Both pages at once, so the overlay turns them without a connection.
  await owner.mutation(desk.setTimedPages, {
    ...standings.args,
    pages: 4,
    seconds: 15,
  });
  const timed = (await standings.onAir()).standings!;
  expect(timed.pages.map((page) => page.length)).toEqual([16, 2]);
  expect(timed.timer).toEqual({ seconds: 15, startedAt: expect.any(Number) });

  // Nobody disqualified is shown, and their page goes with them.
  await owner.mutation(desk.setPage, { ...standings.args, page: 2 });
  const last = new Set(rows.slice(16).map((row) => row.name));
  for (const [index, id] of ids.entries())
    if (last.has(`Player ${index + 1}`))
      await rawSeed(
        t,
        "a disqualification needs a review that is beside the point here",
        async (ctx) => {
          const row = await ctx.db
            .query("roundStandings")
            .withIndex("by_tournamentRoundId_and_playerId", (q) =>
              q.eq("tournamentRoundId", roundId).eq("playerId", id),
            )
            .unique();
          await ctx.db.patch("roundStandings", row!._id, {
            participationStatus: "disqualified",
          });
        },
      );
  expect((await standings.onAir()).standings!.pages[0]).toHaveLength(16);
  expect(await onDesk("standings")).toMatchObject({
    page: 1,
    showing: { pageCount: 1 },
  });
});

test("a page of disqualified players is never counted", async () => {
  const { t, owner, event, standings, onDesk, playRound } = await stream({
    playerCount: 34,
  });
  await owner.mutation(rounds.startTournament, event);
  await playRound();
  const disqualifyFrom = (rank: number) =>
    rawSeed(
      t,
      "this many disqualifications would need a review each",
      async (ctx) => {
        for (const row of await ctx.db.query("roundStandings").take(100))
          if (row.rank >= rank)
            await ctx.db.patch("roundStandings", row._id, {
              participationStatus: "disqualified",
            });
      },
    );
  await disqualifyFrom(17);
  expect((await onDesk("standings")).showing).toMatchObject({ pageCount: 1 });
  await disqualifyFrom(1);
  expect((await standings.onAir()).standings).toBeNull();
});

test("the desk marks standings and a bracket the event has not shown", async () => {
  const { t, owner, event, bracket, onDesk, playRound, next, release } =
    await stream({
      playerCount: 4,
      phases: topCut(2),
    });
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    reviewStandings: true,
  });
  await owner.mutation(rounds.startTournament, event);
  await playRound();
  const held = async (kind: "standings" | "bracket") =>
    (await onDesk(kind)).showing?.held;
  expect(await held("standings")).toEqual(["standings"]);
  await release();
  expect(await held("standings")).toEqual([]);

  await owner.mutation(lifecycle.updatePairingsAutoPublish, {
    ...event,
    autoPublishPairings: false,
  });
  expect((await bracket.onAir()).bracket).toBeNull();
  await next();
  // Held pairings are on air as soon as they exist.
  expect((await bracket.onAir()).bracket!.pages[0][0][0].players).toHaveLength(
    2,
  );
  expect(await held("bracket")).toEqual(["pairings"]);
  const { _id: finals } = (await owner.query(rounds.getCurrentRound, event))!;
  await owner.mutation(rounds.publishPairings, { roundId: finals });
  expect(await held("bracket")).toEqual([]);

  await rawSeed(
    t,
    "a deletion takes its rounds away in batches, and this is between two",
    async (ctx) => {
      await ctx.db.patch("tournaments", event.tournamentId, {
        pendingCleanup: "delete",
      });
    },
  );
  expect((await bracket.onAir()).bracket).toBeNull();
});

test("the desk marks ranks and a champion that are not released", async () => {
  const { owner, event, bracket, onDesk, playRound, next, release } =
    await stream({
      phases: topCut(2),
    });
  const held = async () => (await onDesk("bracket")).showing!.held;
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    reviewStandings: true,
  });
  await owner.mutation(rounds.startTournament, event);
  await playRound();
  // Published pairings, from standings nobody has released.
  await next();
  expect(await held()).toEqual(["ranks"]);
  await playRound();
  expect((await bracket.onAir()).bracket!.champion).not.toBeNull();
  expect(await held()).toEqual(["ranks", "champion"]);
  // Only the release made after the event closes names the champion.
  await release();
  expect(await held()).toContain("champion");
  await owner.mutation(lifecycle.completeTournament, event);
  await release();
  expect(await held()).toEqual(["ranks"]);
});

test("a disqualification from released standings is marked", async () => {
  const { owner, event, ids, standings, onDesk, playRound, release } =
    await stream();
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    reviewStandings: true,
  });
  await owner.mutation(rounds.startTournament, event);
  await playRound();
  await release();
  // The last place, so nobody else's rank changes.
  const last = (await standings.onAir()).standings!.pages[0].at(-1)!.name!;
  await adjudicate(owner, {
    kind: "dq",
    registrationId: ids[Number(last.replace("Player ", "")) - 1],
    reason: "Test decision",
  });
  expect((await standings.onAir()).standings!.pages[0]).toHaveLength(3);
  expect((await onDesk("standings")).showing!.held).toEqual(["standings"]);
  await release();
  expect((await onDesk("standings")).showing!.held).toEqual([]);
});

type Drawn = NonNullable<
  Awaited<ReturnType<Awaited<ReturnType<typeof stream>>["bracket"]["onAir"]>>
>["bracket"];

// Every seat holds the winner of the match that feeds it, upper match on top,
// and nobody is drawn before their round is paired.
function checkPaths(drawn: NonNullable<Drawn>, paired: number) {
  for (const page of drawn.pages)
    for (const [column, matches] of page.entries()) {
      expect(matches).toHaveLength(2 ** (page.length - 1 - column));
      for (const [seat, match] of matches.entries())
        for (const side of [0, 1]) {
          const player = match.players[side];
          if (column >= paired) expect(player).toBeNull();
          else if (column > 0)
            expect(player?.name).toBe(
              page[column - 1][seat * 2 + side].players.find((row) => row?.won)
                ?.name,
            );
        }
    }
}

test.each([2, 3, 6, 8, 11])(
  "a top %i is drawn from its first round to the champion",
  async (size) => {
    const { owner, event, bracket, playRound, next } = await stream({
      playerCount: 12,
      phases: topCut(size),
    });
    await owner.mutation(rounds.startTournament, event);
    await playRound();
    const { _id: roundId } = (await owner.query(
      rounds.getCurrentRound,
      event,
    ))!;
    const finish = new Map(
      (await owner.query(rounds.listRoundStandings, { roundId })).map(
        ({ playerName, standing }) => [playerName, standing.rank],
      ),
    );
    const total = Math.ceil(Math.log2(size));
    for (let round = 1; round <= total; round++) {
      await next();
      const drawn = (await bracket.onAir()).bracket!;
      expect(drawn.rounds).toEqual(
        ["Round of 16", "Quarterfinals", "Semifinals", "Finals"].slice(-total),
      );
      checkPaths(drawn, round);
      if (round === 1) {
        const field = drawn.pages[0][0];
        const players = field.flatMap((match) => match.players);
        expect(players.filter(Boolean)).toHaveLength(size);
        // Byes go to the players who finished highest.
        expect(field.filter((match) => match.bye)).toHaveLength(
          2 ** total - size,
        );
        for (const { bye, players: seats } of field) {
          for (const player of seats)
            if (player) expect(player.rank).toBe(finish.get(player.name!));
          expect(seats[0]!.rank).toBeLessThan(seats[1]?.rank ?? Infinity);
          expect(seats[0]).toMatchObject({
            gamesWon: null,
            won: bye || null,
          });
        }
      }
      expect(drawn.champion).toBeNull();
      await playRound();
    }
    const { champion, pages } = (await bracket.onAir()).bracket!;
    const [final] = pages[0].at(-1)!;
    const winner = final.players.find((player) => player!.won)!;
    expect(champion).toEqual({ name: winner.name, deck: null });
    expect(final.players.map((player) => player!.gamesWon).sort()).toEqual([
      0, 2,
    ]);
  },
);

test("a disqualification takes the rank and the title but moves nobody", async () => {
  const { owner, event, ids, bracket, playRound, next } = await stream({
    playerCount: 8,
    phases: topCut(4),
  });
  const disqualify = (name: string) =>
    adjudicate(owner, {
      kind: "dq",
      registrationId: ids[Number(name.replace("Player ", "")) - 1],
      reason: "Test decision",
    });
  await owner.mutation(rounds.startTournament, event);
  await playRound();
  await next();
  const seats = async () => (await bracket.onAir()).bracket!.pages[0][0][0];
  const [first, fourth] = (await seats()).players;
  expect([first!.rank, fourth!.rank]).toEqual([1, 4]);
  await disqualify(first!.name!);
  // Everyone below moves up a place, as in the standings.
  expect((await seats()).players).toMatchObject([
    { name: first!.name, rank: null, won: false },
    { name: fourth!.name, rank: 3, won: true },
  ]);

  await playRound();
  await next();
  await playRound();
  const { champion } = (await bracket.onAir()).bracket!;
  await disqualify(champion!.name!);
  const after = (await bracket.onAir()).bracket!;
  expect(after.champion).toBeNull();
  // The Swiss standings stay as they were by now, and the gap still closes.
  const places = after.pages[0][0].flatMap((match) =>
    match.players.flatMap((player) => player?.rank ?? []),
  );
  expect(places.sort()).toEqual([1, 2]);
  expect(after.pages[0][1][0].players.find((row) => row!.won)!.name).toBe(
    champion!.name,
  );
});

test("a bracket too large for one screen is shown eight matches at a time", async () => {
  const { t, owner, event, bracket, onDesk, playRound, next } = await stream({
    playerCount: 20,
    phases: [{ ...elimination, phaseOrder: 1 }],
  });
  await owner.mutation(rounds.startTournament, event);
  const first = (await bracket.onAir()).bracket!;
  expect(first.rounds).toEqual([
    "Round of 32",
    "Round of 16",
    "Quarterfinals",
    "Semifinals",
  ]);
  checkPaths(first, 1);
  expect(await onDesk("bracket")).toMatchObject({
    showing: { pageCount: 2, round: "Round of 32" },
  });
  const names = (drawn: NonNullable<Drawn>) =>
    drawn.pages.flatMap((page) =>
      page[0].flatMap((match) =>
        match.players.flatMap((player) => player?.name ?? []),
      ),
    );
  await owner.mutation(desk.setPage, { ...bracket.args, page: 2 });
  const second = (await bracket.onAir()).bracket!;
  expect(new Set([...names(first), ...names(second)]).size).toBe(20);
  await owner.mutation(desk.setTimedPages, {
    ...bracket.args,
    pages: 8,
    seconds: 20,
  });
  const both = (await bracket.onAir()).bracket!;
  expect(names(both)).toEqual([...names(first), ...names(second)]);
  expect(both.timer).toMatchObject({ seconds: 20 });

  // From the round of 16 the whole bracket fits, and players keep the place
  // their first match gave them.
  await playRound();
  await next();
  const whole = (await bracket.onAir()).bracket!;
  expect(whole).toMatchObject({ timer: null });
  expect(whole.rounds.at(-1)).toBe("Finals");
  checkPaths(whole, 1);
  const seatBefore = await t.run(async (ctx) => {
    const seats: Record<string, number> = {};
    for (const row of await ctx.db.query("tournamentMatchPlayers").take(100)) {
      const match = await ctx.db.get(
        "tournamentMatches",
        row.tournamentMatchId,
      );
      const round = await ctx.db.get("tournamentRounds", row.tournamentRoundId);
      if (round!.roundNumber === 1)
        seats[row.playerName!] = match!.bracketSeat!;
    }
    return seats;
  });
  expect(
    whole.pages[0][0].flatMap((match) =>
      match.players.map((player) => seatBefore[player!.name!]),
    ),
  ).toEqual(Array.from({ length: 16 }, (_, index) => index + 1));
});

test("a walkover keeps its half of the bracket", async () => {
  const { t, owner, event, ids, bracket, playRound, next } = await stream({
    playerCount: 8,
    phases: topCut(8),
  });
  await owner.mutation(rounds.startTournament, event);
  await playRound();
  await next();
  await playRound();
  const winners = (await bracket.onAir()).bracket!.pages[0][0].map(
    (match) => match.players.find((player) => player!.won)!.name!,
  );
  // The upper quarterfinal's winner leaves, so the lower one's has a bye.
  const leaving: Id<"tournamentRegistrations"> =
    ids[Number(winners[0].replace("Player ", "")) - 1];
  await organizerDrop(t.withIdentity(organizerIdentity), leaving);
  await next();
  const [, semifinals] = (await bracket.onAir()).bracket!.pages[0];
  expect(semifinals[0]).toMatchObject({
    bye: true,
    players: [null, { name: winners[1], won: true, gamesWon: null }],
  });
  expect(semifinals[1].players.map((player) => player!.name)).toEqual(
    winners.slice(2),
  );
});

test("screen controls refuse a late press and values that do not fit", async () => {
  const { t, owner, event, organizationId, broadcastId, standings, bracket } =
    await stream();
  const { args } = standings;
  const refused = async (call: Promise<unknown>) =>
    String(await rejection(call));
  for (const page of [0, 1.5, 129])
    expect(
      await refused(owner.mutation(desk.setPage, { ...args, page })),
    ).toContain("Choose a page");
  const timed = (pages: number, seconds: number) =>
    refused(owner.mutation(desk.setTimedPages, { ...args, pages, seconds }));
  expect(await timed(1, 10)).toContain("2 to 8 pages");
  expect(await timed(9, 10)).toContain("2 to 8 pages");
  expect(await timed(2, 4)).toContain("5 to 120 seconds");
  expect(
    await refused(
      owner.mutation(desk.setShowDecks, { ...bracket.args, showDecks: false }),
    ),
  ).toContain("Only standings");
  await owner.mutation(desk.setPage, { ...args, page: 3 });
  await owner.mutation(desk.setTimedPages, { ...args, pages: 2, seconds: 5 });

  const other = await owner.mutation(lifecycle.createTournamentWithPhases, {
    organizationId,
    name: "Side event",
    startDate: Date.now(),
    playerCapacity: 8,
    format: "standard",
    phases: [swiss],
  });
  await owner.mutation(setup.follow, {
    broadcastId,
    tournamentId: other,
    expectedTournamentId: event.tournamentId,
  });
  expect(
    await refused(owner.mutation(desk.setPage, { ...args, page: 2 })),
  ).toContain("moved to another event");
  // The next event starts on its first page and stays there.
  const saved = await t.run((ctx) =>
    ctx.db.get("broadcastOutputs", args.outputId),
  );
  expect(saved!.content).toMatchObject({ page: 1, timed: null });
});
