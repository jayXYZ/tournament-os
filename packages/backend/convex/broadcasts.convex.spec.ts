import type { FunctionArgs } from "convex/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  currentRound,
  matchForPlayer,
  organizerDrop,
  organizerIdentity,
  playOutCurrentRound,
  playerIdentity,
  rawSeed,
  rejection,
  seedTournamentWithPlayers,
  pressedClock,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

// Broadcasts (CONTEXT.md "Broadcast", ADR 0005), driven through the public
// functions: what OBS receives, and what a producer can change.

const { cards, desk, outputs, setup, tracker } = api.broadcasts;
const { lifecycle, rounds, testing, timer } = api.tournaments;
const MINUTE = 60_000;
const NOW = 1_800_000_000_000;

type SeedOptions = Partial<Parameters<typeof seedTournamentWithPlayers>[1]>;

async function stream(options: SeedOptions = {}) {
  const t = createConvexTest();
  const { tournamentId, registrationIds: ids } =
    await seedTournamentWithPlayers(t, {
      name: "Regional",
      playerCount: 4,
      ...options,
    });
  const owner = t.withIdentity(organizerIdentity);
  const event = { tournamentId };
  const { tournament } = await owner.query(lifecycle.getTournamentSetup, event);
  const { organizationId } = tournament;
  const broadcastId = await owner.mutation(setup.create, {
    organizationId,
    name: "Main stream",
  });
  await owner.mutation(setup.follow, {
    broadcastId,
    ...event,
    expectedTournamentId: null,
  });
  const sources = async () => {
    const row = await owner.query(setup.get, { broadcastId });
    const labelled = (label: string) =>
      row!.outputs.find((output) => output.label === label)!;
    return {
      a: labelled("Table A match"),
      clock: labelled("Round clock"),
      card: labelled("Card"),
    };
  };
  const { a, clock } = await sources();
  const table = async (index = 0) => {
    const { tables } = await owner.query(desk.get, { broadcastId });
    const found = tables[index];
    const { featureTableId, assignmentRevision } = found;
    return { ...found, args: { featureTableId, assignmentRevision } };
  };
  const game = async () => {
    const { args, match } = await table();
    return { ...args, gameNumber: match!.gameNumber };
  };
  // OBS has no account.
  const onAir = () => t.query(outputs.match, { code: a.code });
  const onClock = () => t.query(outputs.timer, { code: clock.code });
  const assign = async (left = ids[0], index = 0) => {
    const choices = await owner.query(desk.matchChoices, event);
    const match = choices!.matches.find(({ players }) =>
      players.some((player) => player.registrationId === left),
    )!;
    await owner.mutation(desk.assign, {
      ...(await table(index)).args,
      matchId: match.matchId,
      leftRegistrationId: left,
    });
    return {
      matchId: match.matchId,
      right: match.players.find((row) => row.registrationId !== left)!,
    };
  };
  return {
    t,
    owner,
    event,
    ids,
    organizationId,
    broadcastId,
    sources,
    table,
    game,
    onAir,
    onClock,
    assign,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

test("an overlay receives one exact object and nothing that identifies a record", async () => {
  const { owner, event, onAir, assign, broadcastId } = await stream();
  expect(await onAir()).toEqual({
    palette: "dark",
    event: "Regional",
    commentators: [],
    match: null,
  });
  await owner.mutation(desk.setCommentators, {
    ...event,
    broadcastId,
    commentators: [
      { name: " Ada ", detail: " she/her " },
      { name: "", detail: "" },
      { name: "Grace", detail: " " },
    ],
  });
  await owner.mutation(rounds.startTournament, event);
  const { right } = await assign();
  expect(await onAir()).toEqual({
    palette: "dark",
    event: "Regional",
    commentators: ["Ada", "Grace"],
    match: {
      round: "Round 1",
      bestOf: 3,
      clock: null,
      extensionMs: null,
      players: [
        { name: "Player 1", deck: null, record: null, life: 20, gamesWon: 0 },
        { name: right.name, deck: null, record: null, life: 20, gamesWon: 0 },
      ],
    },
  });
});

test("held pairings and unreleased standings go on air while public results stay hidden", async () => {
  const { t, owner, event, ids, onAir, assign, table } = await stream({
    autoPublishPairings: false,
  });
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    reviewStandings: true,
  });
  await owner.mutation(rounds.startTournament, event);
  await assign();
  expect((await onAir())!.match).not.toBeNull();
  expect((await table()).match).toMatchObject({ held: true });
  const { publicCode } = (await owner.query(
    lifecycle.getTournamentSetup,
    event,
  ))!.tournament;
  const publicRound = () =>
    t.query(api.tournaments.publicResults.getPublicMatches, { publicCode });
  expect(await publicRound()).toMatchObject({ matches: [] });

  await playOutCurrentRound(t, event.tournamentId);
  await owner.mutation(rounds.generateNextRound, event);
  await assign();
  const winner = await t.run(async (ctx) => {
    const rows = await ctx.db
      .query("roundStandings")
      .withIndex("by_playerId", (q) => q.eq("playerId", ids[0]))
      .take(1);
    return `${rows[0].matchWins}-${rows[0].matchLosses}`;
  });
  expect((await onAir())!.match!.players[0].record).toBe(winner);
  // The desk says viewers will learn something the event has not shown.
  expect((await table()).match).toMatchObject({ recordsHeld: true });
  const standings = await t.query(
    api.tournaments.publicResults.getPublicStandings,
    { publicCode },
  );
  expect(standings?.standings ?? []).toEqual([]);
});

test("the desk marks a record staff have not released, including a late entrant's", async () => {
  const { t, owner, event, ids, assign, table } = await stream();
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    reviewStandings: true,
  });
  await owner.mutation(rounds.startTournament, event);
  const { _id: roundId } = await currentRound(t, event.tournamentId);
  await playOutCurrentRound(t, event.tournamentId);
  const release = async () => {
    const review = await owner.query(rounds.previewStandings, { roundId });
    await owner.mutation(rounds.releaseStandings, {
      roundId,
      expectedToken: review!.token,
    });
  };
  await release();
  const late = [];
  for (const displayName of ["Late one", "Late two"]) {
    const args = { ...event, player: { displayName } };
    const { registrations } = api.tournaments;
    await owner.mutation(registrations.admitLatePlayer, {
      ...args,
      expected: await owner.query(registrations.previewLateEntry, args),
      reason: "Delayed train",
    });
  }
  await owner.mutation(rounds.generateNextRound, event);
  const { matches } = (await owner.query(desk.matchChoices, event))!;
  for (const { players } of matches)
    for (const { name, registrationId } of players)
      if (name?.startsWith("Late")) late.push(registrationId);
  await assign(late[0]);
  expect((await table()).match).toMatchObject({ recordsHeld: true });
  // Text typed over every record leaves nothing unreleased on air.
  const { args, match } = await table();
  const type = async (record: string | null) => {
    for (const { registrationId } of match!.players)
      await owner.mutation(desk.setPlayerDisplay, {
        ...args,
        registrationId,
        changes: { record },
      });
  };
  await type("");
  expect((await table()).match).toMatchObject({ recordsHeld: false });
  await type(null);
  expect((await table()).match).toMatchObject({ recordsHeld: true });
  await release();
  expect((await table()).match).toMatchObject({ recordsHeld: false });
  await assign(ids[0]);
  expect((await table()).match).toMatchObject({ recordsHeld: false });
});

test("an email-shaped name is withheld until a producer types one", async () => {
  const { t, owner, event, ids, onAir, assign, table } = await stream();
  await owner.mutation(rounds.startTournament, event);
  const { matchId } = await assign();
  await rawSeed(
    t,
    "account setup refuses an address as a name; older and imported stamps can still carry one",
    async (ctx) => {
      const rows = await ctx.db
        .query("tournamentMatchPlayers")
        .withIndex("by_tournamentMatchId_and_playerId", (q) =>
          q.eq("tournamentMatchId", matchId).eq("playerId", ids[0]),
        )
        .take(1);
      await ctx.db.patch("tournamentMatchPlayers", rows[0]._id, {
        playerName: "jo@example.test",
      });
    },
  );
  const left = async () => (await onAir())!.match!.players[0];
  expect(await left()).toMatchObject({ name: null });
  const display = async (value: {
    name?: string;
    deck?: string | null;
    record?: string;
  }) =>
    await owner.mutation(desk.setPlayerDisplay, {
      ...(await table()).args,
      registrationId: ids[0],
      changes: value,
    });
  await display({ name: " Jo ", deck: "Burn" });
  expect(await left()).toMatchObject({ name: "Jo", deck: "Burn" });
  // Blank hides a field. One left out keeps what another producer typed, and
  // null goes back to the live value.
  await display({ name: "" });
  expect(await left()).toMatchObject({ name: null, deck: "Burn" });
  await display({ deck: null });
  expect(await left()).toMatchObject({ name: null, deck: null });
  expect(await rejection(display({ name: "x".repeat(81) }))).toMatchObject({
    data: expect.stringContaining("80 characters"),
  });
});

test("swapping sides moves the players and leaves life and games with them", async () => {
  const { owner, event, ids, onAir, assign, game, table } = await stream();
  await owner.mutation(rounds.startTournament, event);
  const { right } = await assign();
  await owner.mutation(desk.changeLife, {
    ...(await game()),
    registrationId: ids[0],
    change: -7,
  });
  await owner.mutation(desk.setGamesWon, {
    ...(await game()),
    registrationId: ids[0],
    gamesWon: 1,
  });
  const swap = async () =>
    await owner.mutation(desk.setLeftPlayer, {
      ...(await table()).args,
      registrationId: right.registrationId,
    });
  await swap();
  await swap();
  expect((await onAir())!.match!.players).toMatchObject([
    { name: right.name, life: 20, gamesWon: 0 },
    { name: "Player 1", life: 13, gamesWon: 1 },
  ]);
});

test("a repeated or late press never changes a fresh game or another match", async () => {
  const { t, owner, event, ids, onAir, assign, game, table } = await stream();
  await owner.mutation(rounds.startTournament, event);
  const { matchId } = await assign();
  const first = await game();
  const life = (args: typeof first, change = -3) =>
    owner.mutation(desk.changeLife, {
      ...args,
      registrationId: ids[0],
      change,
    });
  const finish = (args: typeof first) =>
    owner.mutation(desk.finishGame, { ...args, winner: ids[0] });
  await life(first);
  await finish(first);
  expect((await onAir())!.match!.players[0]).toMatchObject({
    life: 20,
    gamesWon: 1,
  });
  await expect(finish(first)).rejects.toThrow("The game changed");
  await expect(life(first)).rejects.toThrow("The game changed");

  // A drawn game moves on without a win.
  const second = await game();
  await owner.mutation(desk.finishGame, { ...second, winner: null });
  const third = await game();
  expect(third.gameNumber).toBe(3);
  await life(third, -20);
  await finish(third);
  // The deciding game stays on screen, and the match cannot be won twice.
  expect((await onAir())!.match!.players[0]).toMatchObject({
    life: 0,
    gamesWon: 2,
  });
  await expect(finish(third)).rejects.toThrow("already has a winner");
  // Corrections follow the match's length too: nobody reaches 2-2.
  const { players } = (await table()).match!;
  const wins = (index: number, gamesWon: number) =>
    owner.mutation(desk.setGamesWon, {
      ...third,
      registrationId: players[index].registrationId,
      gamesWon,
    });
  await wins(1, 1);
  await expect(wins(1, 2)).rejects.toThrow("0 to 1 game wins");
  await expect(wins(0, 3)).rejects.toThrow("0 to 2 game wins");
  await wins(0, 1);
  await wins(1, 2);

  await assign(ids[0]);
  await expect(life(third)).rejects.toThrow("The match on this table changed");
  expect((await onAir())!.match!.players[0]).toMatchObject({
    life: 20,
    gamesWon: 0,
  });
  await expect(life(await game(), 0.5)).rejects.toThrow("whole number");
  await expect(
    owner.mutation(desk.setPlayerDisplay, {
      ...(await table()).args,
      registrationId: ids.find(
        (id) => !players.some((player) => player.registrationId === id),
      )!,
      changes: { name: "Someone else" },
    }),
  ).rejects.toThrow("The match on this table changed");

  // A choice made just before the next round was paired. The match on the
  // table stays, for an interview.
  await playOutCurrentRound(t, event.tournamentId);
  await owner.mutation(rounds.generateNextRound, event);
  await expect(
    owner.mutation(desk.assign, {
      ...(await table()).args,
      matchId,
      leftRegistrationId: ids[0],
    }),
  ).rejects.toThrow("The next round was paired");
  expect((await table()).state).toBe("assigned");
});

test("an official result replaces the score on screen without ending the live game", async () => {
  const { owner, event, ids, onAir, assign, table } = await stream();
  await owner.mutation(rounds.startTournament, event);
  const { matchId, right } = await assign();
  await owner.mutation(rounds.recordMatchResult, {
    matchId,
    playerOneRegistrationId: ids[0],
    playerTwoRegistrationId: right.registrationId,
    playerOneGameWins: 1,
    playerTwoGameWins: 2,
  });
  expect((await onAir())!.match!.players).toMatchObject([
    { gamesWon: 1 },
    { gamesWon: 2 },
  ]);
  // The desk sees both, so it can point out the difference.
  expect((await table()).match!.players).toMatchObject([
    { gamesWon: 0, officialGamesWon: 1 },
    { gamesWon: 0, officialGamesWon: 2 },
  ]);
});

test("a match shows the clock only while it times that match's round", async () => {
  const { t, owner, event, onAir, onClock, assign, table } = await stream();
  await owner.mutation(rounds.startTournament, event);
  const { matchId } = await assign();
  expect(await onClock()).toEqual({
    palette: "dark",
    label: null,
    clock: null,
  });
  await owner.mutation(timer.startTimer, { ...event, durationMs: 50 * MINUTE });
  await owner.mutation(timer.setMatchTimeExtension, { matchId, minutes: 5 });
  const endsAt = async () => {
    const { tournament } = await owner.query(
      lifecycle.getTournamentSetup,
      event,
    );
    if (tournament.roundTimer?.kind !== "running")
      throw new Error("Expected a running clock");
    return tournament.roundTimer.endsAt;
  };
  const roundEnd = await endsAt();
  expect((await onAir())!.match).toMatchObject({
    clock: { kind: "running", endsAt: roundEnd + 5 * MINUTE },
    extensionMs: 5 * MINUTE,
  });
  expect(await onClock()).toMatchObject({
    label: "Round 1",
    clock: { kind: "running", endsAt: roundEnd },
  });
  vi.setSystemTime(roundEnd + 2 * MINUTE);
  await owner.mutation(
    timer.pauseTimer,
    await pressedClock(t, event.tournamentId),
  );
  const paused = (await onAir())!.match!.clock;
  if (paused?.kind !== "paused") throw new Error("Expected a paused clock");
  // The round is two minutes over, and this match still has three.
  expect(Math.round(paused.remainingMs / 1000)).toBe(180);

  await playOutCurrentRound(t, event.tournamentId);
  await owner.mutation(rounds.generateNextRound, event);
  await owner.mutation(timer.startTimer, { ...event, durationMs: 50 * MINUTE });
  // The first match stays up for its interview without round two's clock.
  expect((await onAir())!.match).toMatchObject({
    round: "Round 1",
    clock: null,
    extensionMs: null,
  });
  expect((await table()).match).toMatchObject({ isCurrentRound: false });
});

test("a later draft hides the old deck and labels the deck building clock", async () => {
  const swiss = (phaseOrder: number) => ({
    phaseOrder,
    phaseType: "swiss" as const,
    phaseRoundMode: "fixed" as const,
    phaseTotalRounds: 1,
  });
  const { t, owner, event, ids, onAir, onClock, assign, table } = await stream({
    format: "draft",
    playerCount: 8,
    phases: [swiss(1), swiss(2)],
  });
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    decklistRequired: true,
    enforceDecklistLegality: false,
  });
  const advance = async () =>
    await owner.mutation(rounds.advance, {
      ...event,
      expectedTarget: (await owner.query(rounds.getPairingsBoard, event))
        .advanceTarget,
    });
  await rawSeed(
    t,
    "a deck name arrives with a submitted list, which this scenario does not need",
    async (ctx) => {
      await ctx.db.patch("tournamentRegistrations", ids[0], {
        deckName: "Azorius Fliers",
      });
    },
  );
  await advance();
  await advance();
  expect(await onClock()).toMatchObject({ label: "Deck building" });
  await advance();
  await assign();
  const deck = async () => (await onAir())!.match!.players[0].deck;
  expect(await deck()).toBe("Azorius Fliers");
  await playOutCurrentRound(t, event.tournamentId);
  await advance();
  await advance();
  await advance();
  await assign();
  expect(await deck()).toBeNull();
  expect((await table()).match).toMatchObject({ decksOutdated: true });
});

test("a rewind or a manual edit blanks the players and tells the desk", async () => {
  const { t, owner, event, ids, onAir, assign, table } = await stream({
    autoPublishPairings: false,
  });
  await owner.mutation(rounds.startTournament, event);
  const { matchId, right } = await assign();
  const blank = async () => {
    expect(await onAir()).toMatchObject({ event: "Regional", match: null });
    expect(await table()).toMatchObject({ state: "gone", match: null });
  };
  await owner.mutation(rounds.breakPairing, { matchId });
  await blank();
  const roundId = (await owner.query(rounds.getCurrentRound, event))!._id;
  await owner.mutation(rounds.pairPlayers, {
    roundId,
    playerOneRegistrationId: ids[0],
    playerTwoRegistrationId: right.registrationId,
  });
  await assign();
  expect(await table()).toMatchObject({ state: "assigned" });

  await playOutCurrentRound(t, event.tournamentId);
  await owner.mutation(rounds.generateNextRound, event);
  await assign();
  await owner.mutation(rounds.rewindLatestRound, event);
  await blank();
  // The reopened round's match can go straight back on the table.
  await assign();
  expect((await onAir())!.match).toMatchObject({ round: "Round 1" });
});

test("a drop keeps the assigned match and its awarded score on screen", async () => {
  const { t, owner, event, ids, onAir, assign } = await stream();
  await owner.mutation(rounds.startTournament, event);
  const { right } = await assign();
  await organizerDrop(owner, ids[0]);
  const match = await matchForPlayer(t, event.tournamentId, 1, ids[0]);
  expect(match.currentResultKind).toBe("concession");
  expect((await onAir())!.match!.players).toMatchObject([
    { name: "Player 1", gamesWon: 0 },
    { name: right.name, gamesWon: 2 },
  ]);
});

test("moving to another event, a reset and a deletion all clear the tables", async () => {
  const { t, owner, organizationId, broadcastId, onAir, sources } =
    await stream();
  const tournamentId = await owner.mutation(testing.createTestTournament, {
    organizationId,
    name: "Practice",
    startDate: Date.now(),
    dummyPlayerCount: 4,
  });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  const practice = { tournamentId };
  const following = (await owner.query(setup.list, { organizationId }))[0]
    .tournament!.tournamentId;
  await owner.mutation(setup.follow, {
    broadcastId,
    tournamentId,
    expectedTournamentId: following,
  });
  const putOnTable = async () => {
    const choices = await owner.query(desk.matchChoices, practice);
    const { tables } = await owner.query(desk.get, { broadcastId });
    const { assignmentRevision, featureTableId } = tables[0];
    await owner.mutation(desk.assign, {
      featureTableId,
      assignmentRevision,
      matchId: choices!.matches[0].matchId,
      leftRegistrationId: choices!.matches[0].players[0].registrationId,
    });
  };
  const liveGames = () => t.run((ctx) => ctx.db.query("liveGames").take(5));
  const start = async () => {
    const state = await owner.query(lifecycle.getTournamentSetup, practice);
    if (state.tournament.lifecycle === "setup")
      await owner.mutation(lifecycle.publishTournament, practice);
    if (state.tournament.lifecycle !== "in_progress")
      await owner.mutation(rounds.startTournament, practice);
  };
  await start();
  await putOnTable();
  expect(await liveGames()).toHaveLength(1);
  // A press from before the move does not clear the new event's match, and
  // repeating the move changes nothing.
  await expect(
    owner.mutation(setup.follow, {
      broadcastId,
      tournamentId: null,
      expectedTournamentId: following,
    }),
  ).rejects.toThrow("event just changed");
  await expect(
    owner.mutation(desk.setCommentators, {
      broadcastId,
      tournamentId: following,
      commentators: [{ name: "Ada" }],
    }),
  ).rejects.toThrow("event just changed");
  await owner.mutation(setup.follow, {
    broadcastId,
    tournamentId,
    expectedTournamentId: following,
  });
  expect(await liveGames()).toHaveLength(1);
  await owner.mutation(testing.resetTestTournament, practice);
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(await liveGames()).toEqual([]);
  expect(await onAir()).toMatchObject({ event: "Practice", match: null });

  await start();
  await putOnTable();
  const before = await sources();
  await owner.mutation(lifecycle.deleteTournament, practice);
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(await liveGames()).toEqual([]);
  // OBS keeps its URLs.
  expect(await sources()).toEqual(before);
  expect(await onAir()).toMatchObject({ event: null, match: null });
});

test("a broadcast works without an event and several can share one", async () => {
  const { t, owner, event, organizationId, broadcastId, sources, table } =
    await stream();
  await owner.mutation(rounds.startTournament, event);
  await owner.mutation(setup.follow, {
    broadcastId,
    tournamentId: null,
    expectedTournamentId: event.tournamentId,
  });
  expect(await table()).toMatchObject({ state: "empty", match: null });
  const save = (tournamentId: typeof event.tournamentId | null) =>
    owner.mutation(desk.setCommentators, {
      broadcastId,
      tournamentId,
      commentators: [{ name: "Ada" }],
    });
  await expect(save(event.tournamentId)).rejects.toThrow("event just changed");
  await save(null);
  const outputs = (await owner.query(setup.get, { broadcastId }))!.outputs;
  const { code } = outputs.find(({ kind }) => kind === "commentary")!;
  expect(
    await t.query(api.broadcasts.outputs.commentary, { code }),
  ).toMatchObject({
    event: null,
    round: null,
    commentators: [{ name: "Ada" }],
  });

  const side = await owner.mutation(setup.create, {
    organizationId,
    name: "Side stream",
  });
  for (const id of [broadcastId, side])
    await owner.mutation(setup.follow, {
      broadcastId: id,
      ...event,
      expectedTournamentId: null,
    });
  const list = await owner.query(setup.list, { organizationId });
  expect(list.map(({ name, tournament }) => [name, tournament?.name])).toEqual([
    ["Main stream", "Regional"],
    ["Side stream", "Regional"],
  ]);
  const { a } = await sources();
  const theirs = (await owner.query(setup.get, { broadcastId: side }))!;
  expect(theirs.outputs.map((output) => output.code)).not.toContain(a.code);

  await owner.mutation(setup.create, { organizationId, name: "Third" });
  await expect(
    owner.mutation(setup.create, { organizationId, name: "Fourth" }),
  ).rejects.toThrow("can have 3 broadcasts");
  expect(await owner.query(setup.get, { broadcastId: "nonsense" })).toBeNull();
});

const typed = (name: string, deck = "", record = "") => ({
  name,
  deck,
  record,
});

test("a match typed in runs every overlay without an event", async () => {
  const { t, owner, event, organizationId, broadcastId, ...rest } =
    await stream();
  const { table, game, onAir, onClock } = rest;
  await owner.mutation(setup.follow, {
    broadcastId,
    tournamentId: null,
    expectedTournamentId: event.tournamentId,
  });
  const manualEvent = async () =>
    (await owner.query(desk.get, { broadcastId })).manualEvent;
  expect(await manualEvent()).toEqual({
    name: "",
    round: "",
    bestOf: 3,
    timer: null,
  });
  await owner.mutation(desk.setManualEvent, {
    broadcastId,
    name: " Store Championship ",
    round: "Round 4",
    bestOf: 3,
  });
  const enter = async (...players: ReturnType<typeof typed>[]) =>
    owner.mutation(desk.enterMatch, { ...(await table()).args, players });
  await expect(enter(typed("Ada"), typed(" "))).rejects.toThrow(
    "cannot be blank",
  );
  await expect(enter(typed("Ada"), typed("x".repeat(81)))).rejects.toThrow(
    "80 characters",
  );
  await expect(enter(typed("Ada"))).rejects.toThrow("two players");
  const late = (await table()).args;
  await enter(typed(" Ada ", "Burn", "3-0"), typed("Grace"));
  await expect(
    owner.mutation(desk.enterMatch, {
      ...late,
      players: [typed("Eve"), typed("Mallory")],
    }),
  ).rejects.toThrow("match on this table changed");
  expect(await onAir()).toEqual({
    palette: "dark",
    event: "Store Championship",
    commentators: [],
    match: {
      round: "Round 4",
      bestOf: 3,
      clock: null,
      extensionMs: null,
      players: [
        { name: "Ada", deck: "Burn", record: "3-0", life: 20, gamesWon: 0 },
        { name: "Grace", deck: null, record: null, life: 20, gamesWon: 0 },
      ],
    },
  });

  // The desk and a tracker count for it as for any other match.
  const { args, match } = await table();
  const [ada, grace] = match!.players.map((row) => row.registrationId);
  expect(match).toMatchObject({ isCurrentRound: true, tableNumber: null });
  await owner.mutation(desk.changeLife, {
    ...(await game()),
    registrationId: ada,
    change: -3,
  });
  await owner.mutation(desk.setLeftPlayer, { ...args, registrationId: grace });
  await owner.mutation(desk.setPlayerDisplay, {
    ...args,
    registrationId: grace,
    changes: { deck: "Control" },
  });
  expect((await onAir())!.match!.players).toMatchObject([
    { name: "Grace", deck: "Control", life: 20 },
    { name: "Ada", deck: "Burn", life: 17 },
  ]);
  const trackerId = await owner.mutation(tracker.connect, {
    featureTableId: args.featureTableId,
    replacing: null,
  });
  await owner.mutation(tracker.send, {
    ...{ trackerId, sequence: 1, gameNumber: 1 },
    assignmentRevision: args.assignmentRevision,
    action: { kind: "finish", winner: ada },
  });
  expect(await owner.query(tracker.state, { trackerId })).toMatchObject({
    match: {
      bestOf: 3,
      gameNumber: 2,
      players: [
        { registrationId: grace, name: "Grace", life: 20, gamesWon: 0 },
        { registrationId: ada, name: "Ada", life: 20, gamesWon: 1 },
      ],
    },
  });
  expect(await owner.query(tracker.tables, {})).toMatchObject([
    { event: "Store Championship" },
  ]);
  // There is no list behind a typed deck.
  expect(await owner.query(cards.decks, { broadcastId })).toEqual([]);
  expect(await owner.query(setup.list, { organizationId })).toMatchObject([
    { tournament: null, manualEvent: { name: "Store Championship" } },
  ]);

  // The clock typed in is the only one, so every overlay shows it.
  const clock = (
    action: FunctionArgs<typeof desk.changeManualClock>["action"],
  ) => owner.mutation(desk.changeManualClock, { broadcastId, action });
  const startedAt = async () => (await manualEvent())!.timer!.startedAt;
  await expect(clock({ kind: "pause", startedAt: NOW })).rejects.toThrow(
    "clock changed",
  );
  await expect(clock({ kind: "start", durationMs: 1 })).rejects.toThrow(
    "Invalid round duration",
  );
  expect((await onClock())!.label).toBeNull();
  await clock({ kind: "start", durationMs: 50 * MINUTE });
  await expect(
    clock({ kind: "start", durationMs: 50 * MINUTE }),
  ).rejects.toThrow("already started");
  await clock({
    kind: "adjust",
    startedAt: await startedAt(),
    deltaMs: -MINUTE,
  });
  const running = (await onAir())!.match!.clock;
  if (running?.kind !== "running") throw new Error("Expected a running clock");
  // The test database moves time on by a few milliseconds.
  const minutes = (ms: number) => Math.round(ms / MINUTE);
  expect(minutes(running.endsAt - NOW)).toBe(49);
  expect(await onClock()).toEqual({
    palette: "dark",
    label: "Round 4",
    clock: running,
  });
  vi.setSystemTime(NOW + 10 * MINUTE);
  await clock({ kind: "pause", startedAt: await startedAt() });
  const paused = (await onClock())!.clock;
  if (paused?.kind !== "paused") throw new Error("Expected a paused clock");
  expect(minutes(paused.remainingMs)).toBe(39);
  vi.setSystemTime(NOW + 20 * MINUTE);
  // Saving the round leaves the clock alone.
  await owner.mutation(desk.setManualEvent, {
    broadcastId,
    name: "",
    round: "Final",
    bestOf: 5,
  });
  await clock({ kind: "resume", startedAt: await startedAt() });
  expect(await onAir()).toMatchObject({
    event: null,
    match: {
      round: "Final",
      bestOf: 5,
      clock: { kind: "running" },
    },
  });
  const resumed = (await onClock())!.clock;
  if (resumed?.kind !== "running") throw new Error("Expected a running clock");
  expect(minutes(resumed.endsAt - NOW)).toBe(59);
  const { outputs: links } = (await owner.query(setup.get, { broadcastId }))!;
  const { code } = links.find(({ kind }) => kind === "commentary")!;
  expect(await t.query(outputs.commentary, { code })).toMatchObject({
    event: null,
    round: "Final",
  });
  // A press made for this clock never reaches the next one.
  const old = await startedAt();
  await clock({ kind: "clear", startedAt: old });
  await clock({ kind: "clear", startedAt: old });
  expect((await onClock())!.clock).toBeNull();
  await clock({ kind: "start", durationMs: 50 * MINUTE });
  for (const late of [
    { kind: "pause", startedAt: old },
    { kind: "adjust", startedAt: old, deltaMs: MINUTE },
    { kind: "clear", startedAt: old },
  ] as const)
    await expect(clock(late)).rejects.toThrow("clock changed");
  expect((await onClock())!.clock).toMatchObject({ kind: "running" });
});

test("shorter matches never leave a game win that cannot be taken away", async () => {
  const { owner, event, broadcastId, table, game } = await stream();
  await owner.mutation(setup.follow, {
    broadcastId,
    tournamentId: null,
    expectedTournamentId: event.tournamentId,
  });
  const length = (bestOf: 1 | 5) =>
    owner.mutation(desk.setManualEvent, {
      ...{ broadcastId, name: "", round: "" },
      bestOf,
    });
  await length(5);
  await owner.mutation(desk.enterMatch, {
    ...(await table()).args,
    players: [typed("Ada"), typed("Grace")],
  });
  const win = async (registrationId: "first" | "second", gamesWon: number) =>
    owner.mutation(desk.setGamesWon, {
      ...(await game()),
      registrationId,
      gamesWon,
    });
  await win("second", 2);
  await win("first", 3);
  // Both would have won.
  await expect(length(1)).rejects.toThrow("wins on Table A do not fit");
  await win("second", 0);
  await length(1);
  await expect(win("first", 4)).rejects.toThrow("0 to 1 game wins");
  await win("first", 1);
  await win("first", 0);
});

test("a finished match made longer goes on with its next game", async () => {
  const { owner, event, broadcastId, table, game } = await stream();
  await owner.mutation(setup.follow, {
    broadcastId,
    tournamentId: null,
    expectedTournamentId: event.tournamentId,
  });
  const length = (bestOf: 1 | 3 | 5) =>
    owner.mutation(desk.setManualEvent, { broadcastId, bestOf });
  await owner.mutation(desk.setManualEvent, { broadcastId, round: "Final" });
  await length(1);
  await owner.mutation(desk.enterMatch, {
    ...(await table()).args,
    players: [typed("Ada"), typed("Grace")],
  });
  const first = await game();
  await owner.mutation(desk.changeLife, {
    ...{ ...first, registrationId: "second" },
    change: -20,
  });
  const finish = { ...first, winner: "first" } as const;
  await owner.mutation(desk.finishGame, finish);
  expect((await table()).match).toMatchObject({ gameNumber: 1 });
  await length(3);
  // Only what changed is saved.
  expect(await owner.query(desk.get, { broadcastId })).toMatchObject({
    manualEvent: { round: "Final", bestOf: 3 },
  });
  await expect(owner.mutation(desk.finishGame, finish)).rejects.toThrow();
  const next = {
    gameNumber: 2,
    players: [
      { life: 20, gamesWon: 1 },
      { life: 20, gamesWon: 0 },
    ],
  };
  expect((await table()).match).toMatchObject(next);
  // A match still being played keeps its game, whatever is tried.
  await length(5);
  await expect(length(1)).rejects.toThrow("wins on Table A do not fit");
  await length(3);
  expect((await table()).match).toMatchObject(next);
});

test("something typed in is discarded only by a producer who saw it", async () => {
  const { owner, event, organizationId, broadcastId, table } = await stream();
  const follow = (
    tournamentId: typeof event.tournamentId | null,
    expectedTournamentId: typeof event.tournamentId | null,
    discardManualEvent?: boolean,
  ) =>
    owner.mutation(setup.follow, {
      ...{ broadcastId, tournamentId, expectedTournamentId },
      discardManualEvent,
    });
  const summary = async () =>
    (await owner.query(setup.list, { organizationId }))[0].manualEvent;
  await follow(null, event.tournamentId);
  expect(await summary()).toBeNull();
  // A match alone counts, though the event has no name.
  await owner.mutation(desk.enterMatch, {
    ...(await table()).args,
    players: [typed("Ada"), typed("Grace")],
  });
  expect(await summary()).toEqual({ name: null });
  const remove = (discardManualEvent: boolean) =>
    owner.mutation(setup.remove, {
      ...{ broadcastId, expectedTournamentId: null },
      discardManualEvent,
    });
  await expect(follow(event.tournamentId, null)).rejects.toThrow("typed in");
  await expect(remove(false)).rejects.toThrow("typed in");
  expect((await table()).match).not.toBeNull();
  await owner.mutation(desk.clear, (await table()).args);
  expect(await summary()).toBeNull();
  await owner.mutation(desk.setManualEvent, { broadcastId, round: "Final" });
  expect(await summary()).toEqual({ name: null });
  await follow(event.tournamentId, null, true);
  expect(await summary()).toBeNull();
  await expect(
    owner.mutation(desk.changeManualClock, {
      broadcastId,
      action: { kind: "pause", startedAt: NOW },
    }),
  ).rejects.toThrow("event just changed");
  await follow(null, event.tournamentId);
  await owner.mutation(desk.setManualEvent, { broadcastId, bestOf: 5 });
  expect(await summary()).toEqual({ name: null });
  await remove(true);
  expect(await owner.query(setup.list, { organizationId })).toEqual([]);
});

test("choosing an event clears what was typed in, and only one can be used", async () => {
  const { t, owner, event, broadcastId, table, onAir } = await stream();
  const follow = (
    tournamentId: typeof event.tournamentId | null,
    expectedTournamentId: typeof event.tournamentId | null,
  ) =>
    owner.mutation(setup.follow, {
      broadcastId,
      tournamentId,
      expectedTournamentId,
      discardManualEvent: true,
    });
  const enter = async () =>
    owner.mutation(desk.enterMatch, {
      ...(await table()).args,
      players: [typed("Ada"), typed("Grace")],
    });
  const name = () =>
    owner.mutation(desk.setManualEvent, {
      ...{ broadcastId, name: "Elsewhere", round: "Round 1" },
      bestOf: 3,
    });
  const start = () =>
    owner.mutation(desk.changeManualClock, {
      broadcastId,
      action: { kind: "start", durationMs: 50 * MINUTE },
    });
  for (const change of [enter, name, start])
    await expect(change()).rejects.toThrow("event just changed");
  expect((await owner.query(desk.get, { broadcastId })).manualEvent).toBeNull();
  await follow(null, event.tournamentId);
  for (const change of [enter, name, start]) await change();
  await follow(event.tournamentId, null);
  expect(await table()).toMatchObject({ state: "empty", match: null });
  expect(await t.run((ctx) => ctx.db.query("liveGames").take(5))).toEqual([]);
  expect(await onAir()).toMatchObject({ event: "Regional", match: null });
  await follow(null, event.tournamentId);
  expect(await onAir()).toMatchObject({ event: null, match: null });
});

test("every member role runs a broadcast and nobody else can", async () => {
  const {
    t,
    owner,
    event,
    ids,
    organizationId,
    broadcastId,
    sources,
    assign,
    game,
    table,
  } = await stream();
  await owner.mutation(rounds.startTournament, event);
  const { matchId } = await assign();
  const life = { registrationId: ids[0], change: -1 };
  const { a, card } = await sources();
  const { featureTableId } = await table();
  const [standings] = await owner.query(desk.listScreens, { broadcastId });
  const screen = { ...event, outputId: standings.outputId };
  const trackerId = await owner.mutation(tracker.connect, {
    featureTableId,
    replacing: null,
  });
  // Changes nothing, so every allowed account can run the list in turn.
  const attempts = (client: Pick<typeof owner, "query" | "mutation">) => [
    () => client.query(setup.list, { organizationId }),
    () => client.query(setup.connections, { broadcastId }),
    () => client.query(desk.get, { broadcastId }),
    () => client.query(desk.matchChoices, event),
    () => client.query(desk.trackers, { broadcastId }),
    () => client.query(desk.listScreens, { broadcastId }),
    () => client.mutation(desk.setPage, { ...screen, page: 1 }),
    () =>
      client.mutation(desk.setTimedPages, { ...screen, pages: 2, seconds: 10 }),
    () => client.mutation(desk.setShowDecks, { ...screen, showDecks: true }),
    () => client.query(cards.list, { broadcastId }),
    () => client.query(cards.decks, { broadcastId }),
    () =>
      client.mutation(cards.set, {
        ...event,
        outputId: card.outputId,
        card: null,
        replaces: null,
      }),
    () => client.query(tracker.state, { trackerId }),
    () => client.mutation(tracker.reportConnected, { trackerId }),
    async () =>
      await client.mutation(tracker.send, {
        assignmentRevision: (await game()).assignmentRevision,
        gameNumber: 1,
        trackerId,
        sequence: 0,
        action: { kind: "life", changes: [] },
      }),
    () => client.mutation(setup.rename, { broadcastId, name: "Main stream" }),
    () =>
      client.mutation(desk.setCommentators, {
        ...event,
        broadcastId,
        commentators: [],
      }),
    () =>
      client.mutation(setup.follow, {
        broadcastId,
        ...event,
        expectedTournamentId: event.tournamentId,
      }),
    async () =>
      await client.mutation(desk.changeLife, { ...(await game()), ...life }),
  ];
  // These would take the match or the link away from the next account.
  const destructive = (client: Pick<typeof owner, "query" | "mutation">) => [
    () => client.mutation(setup.create, { organizationId, name: "Mine" }),
    () =>
      client.mutation(setup.replaceCode, {
        outputId: a.outputId,
        code: a.code,
      }),
    () =>
      client.mutation(setup.remove, {
        broadcastId,
        expectedTournamentId: null,
      }),
    () => client.mutation(tracker.disconnect, { trackerId }),
    () =>
      client.mutation(tracker.connect, {
        featureTableId,
        replacing: trackerId,
      }),
    async () => await client.mutation(desk.clear, (await table()).args),
    async () =>
      await client.mutation(desk.enterMatch, {
        ...(await table()).args,
        players: [typed("Ada"), typed("Grace")],
      }),
    () =>
      client.mutation(desk.setManualEvent, {
        ...{ broadcastId, name: "", round: "" },
        bestOf: 3,
      }),
    () =>
      client.mutation(desk.changeManualClock, {
        broadcastId,
        action: { kind: "clear", startedAt: 0 },
      }),
    async () =>
      await client.mutation(desk.assign, {
        ...(await table()).args,
        matchId,
        leftRegistrationId: ids[0],
      }),
    async () =>
      await client.mutation(desk.setLeftPlayer, {
        ...(await table()).args,
        registrationId: ids[0],
      }),
    async () =>
      await client.mutation(desk.setPlayerDisplay, {
        ...(await table()).args,
        registrationId: ids[0],
        changes: {},
      }),
    async () =>
      await client.mutation(desk.setGamesWon, {
        ...(await game()),
        registrationId: ids[0],
        gamesWon: 0,
      }),
    async () =>
      await client.mutation(desk.finishGame, {
        ...(await game()),
        winner: null,
      }),
  ];
  for (const [role, number] of [
    ["admin", 20],
    ["staff", 21],
  ] as const) {
    const { email } = playerIdentity(number);
    const member = t.withIdentity(playerIdentity(number));
    await owner.mutation(api.organizations.inviteMember, {
      organizationId,
      email,
      role,
    });
    await member.mutation(api.users.upsertMe, {});
    for (const attempt of attempts(member)) await attempt();
    expect(await member.query(setup.get, { broadcastId })).not.toBeNull();
    expect(await member.query(tracker.tables, {})).toHaveLength(1);
  }
  await rawSeed(t, "no public function ends a membership yet", async (ctx) => {
    const rows = await ctx.db
      .query("organizationMemberships")
      .withIndex("by_organizationId_and_userId_and_status", (q) =>
        q.eq("organizationId", organizationId),
      )
      .take(5);
    const staff = rows.find(({ role }) => role === "staff")!;
    await ctx.db.patch("organizationMemberships", staff._id, {
      status: "inactive",
    });
  });

  // A visiting Coverage helper reads one event's tables and nothing here.
  const visitor = t.withIdentity(playerIdentity(22));
  await visitor.mutation(api.users.upsertMe, {});
  const { issueCode, assign: assignStaff } = api.tournaments.eventStaff;
  await owner.mutation(assignStaff, {
    ...event,
    code: await visitor.mutation(issueCode, {}),
    role: "coverage",
  });
  const refused = [1, 21, 22].map((number) =>
    t.withIdentity(playerIdentity(number)),
  );
  for (const client of refused)
    await expect(
      client.action(cards.printings, { broadcastId, name: "Island" }),
    ).rejects.toThrow("Unauthorized");
  for (const client of [...refused, t]) {
    expect(await client.query(tracker.tables, {})).toEqual([]);
    // Closes the page rather than breaking it.
    expect(await client.query(setup.get, { broadcastId })).toBeNull();
  }
  for (const client of refused)
    for (const attempt of [...attempts(client), ...destructive(client)])
      await expect(attempt()).rejects.toThrow("Unauthorized");
  for (const attempt of [...attempts(t), ...destructive(t)])
    await expect(attempt()).rejects.toThrow();
});

test("a broadcast refuses another organization's event and matches", async () => {
  const { t, owner, event, ids, broadcastId, table } = await stream();
  await owner.mutation(rounds.startTournament, event);
  const rival = t.withIdentity(playerIdentity(30));
  await rival.mutation(api.users.upsertMe, {});
  const { organizationId } = await rival.mutation(
    api.organizations.createOrganizerOrganization,
    { name: "Rival" },
  );
  const theirs = await rival.mutation(setup.create, {
    organizationId,
    name: "Rival stream",
  });
  await expect(
    rival.mutation(setup.follow, {
      broadcastId: theirs,
      ...event,
      expectedTournamentId: null,
    }),
  ).rejects.toThrow("Unauthorized");
  await expect(
    rival.mutation(setup.follow, {
      broadcastId,
      tournamentId: null,
      expectedTournamentId: event.tournamentId,
    }),
  ).rejects.toThrow("Unauthorized");

  // A match from the same organization's other event is refused too.
  const match = await matchForPlayer(t, event.tournamentId, 1, ids[0]);
  const { args } = await table();
  await owner.mutation(setup.follow, {
    broadcastId,
    tournamentId: null,
    expectedTournamentId: event.tournamentId,
  });
  await expect(
    owner.mutation(desk.assign, {
      ...args,
      matchId: match._id,
      leftRegistrationId: ids[0],
    }),
  ).rejects.toThrow("Unauthorized");
});

test("a replaced code, another kind and an archived organization show nothing", async () => {
  const { t, owner, organizationId, onAir, sources } = await stream();
  const { a, clock } = await sources();
  expect(a.code).toMatch(/^[0-9A-HJKMNP-TV-Z]{20}$/);
  expect(await t.query(outputs.match, { code: clock.code })).toBeNull();
  expect(await t.query(outputs.timer, { code: a.code })).toBeNull();
  expect(await t.query(outputs.match, { code: "" })).toBeNull();

  await t.mutation(outputs.reportConnected, { kind: "match", code: a.code });
  const replace = () =>
    owner.mutation(setup.replaceCode, { outputId: a.outputId, code: a.code });
  await replace();
  expect(await onAir()).toBeNull();
  const { a: replaced } = await sources();
  // Someone else confirming the same dialog leaves the new link alone.
  await expect(replace()).rejects.toThrow("already replaced");
  expect((await sources()).a.code).toBe(replaced.code);
  expect(await t.query(outputs.match, { code: replaced.code })).not.toBeNull();
  await rawSeed(
    t,
    "archiving needs every event finished, which is beside the point here",
    async (ctx) => {
      await ctx.db.patch("organizations", organizationId, {
        status: "archived",
      });
    },
  );
  expect(await t.query(outputs.match, { code: replaced.code })).toBeNull();
});

test("check-ins are kept per output, at most once a minute", async () => {
  const { t, owner, broadcastId, sources } = await stream();
  const { a } = await sources();
  const seen = () => owner.query(setup.connections, { broadcastId });
  const report = (code = a.code) =>
    t.mutation(outputs.reportConnected, { kind: "match", code });
  await report("nonsense");
  expect(await seen()).toEqual([]);
  await report();
  vi.setSystemTime(NOW + 10_000);
  await report();
  const [first] = await seen();
  expect(first.outputId).toBe(a.outputId);
  expect(first.seenAt).toBeLessThan(NOW + 10_000);
  vi.setSystemTime(NOW + MINUTE);
  await report();
  const [second] = await seen();
  expect(second.seenAt).toBeGreaterThanOrEqual(NOW + MINUTE);
  await owner.mutation(setup.replaceCode, {
    outputId: a.outputId,
    code: a.code,
  });
  expect(await seen()).toEqual([]);
});

test("deleting a broadcast removes everything it owned", async () => {
  const show = await stream();
  const { t, owner, event, broadcastId, assign, sources, table } = show;
  await owner.mutation(rounds.startTournament, event);
  await assign();
  const { a } = await sources();
  await t.mutation(outputs.reportConnected, { kind: "match", code: a.code });
  await owner.mutation(tracker.connect, {
    featureTableId: (await table()).featureTableId,
    replacing: null,
  });
  // Someone who opened the dialog before the event was chosen.
  await expect(
    owner.mutation(setup.remove, { broadcastId, expectedTournamentId: null }),
  ).rejects.toThrow("event just changed");
  await owner.mutation(setup.remove, {
    broadcastId,
    expectedTournamentId: event.tournamentId,
  });
  const left = await t.run(async (ctx) => {
    const counts: Record<string, number> = {};
    for (const table of [
      "broadcasts",
      "broadcastOutputs",
      "broadcastConnections",
      "featureTables",
      "liveGames",
      "tableTrackers",
    ] as const)
      counts[table] = (await ctx.db.query(table).take(5)).length;
    return counts;
  });
  expect(new Set(Object.values(left))).toEqual(new Set([0]));
});

// The device at the table. `send` numbers each change as the app does.
async function connected(options: SeedOptions = {}) {
  const show = await stream(options);
  const { owner, event, table } = show;
  await owner.mutation(rounds.startTournament, event);
  const featureTableId = (await table()).featureTableId;
  const connect = (replacing: Id<"tableTrackers"> | null) =>
    owner.mutation(tracker.connect, { featureTableId, replacing });
  const trackerId = await connect(null);
  const state = async () => (await owner.query(tracker.state, { trackerId }))!;
  const target = async () => {
    const { assignmentRevision, match } = await state();
    return { trackerId, assignmentRevision, gameNumber: match!.gameNumber };
  };
  const life = (
    registrationId: Id<"tournamentRegistrations">,
    change: number,
  ) => ({ kind: "life" as const, changes: [{ registrationId, change }] });
  return { ...show, connect, featureTableId, life, state, target, trackerId };
}

test("a tracker's changes apply once, in order, and add to the desk's", async () => {
  const { owner, ids, assign, game, life, onAir, state, target } =
    await connected();
  expect(await state()).toMatchObject({ lastSequence: 0, match: null });
  const { right } = await assign();
  const now = await target();
  const other = right.registrationId;
  await owner.mutation(tracker.send, {
    ...now,
    sequence: 1,
    action: {
      kind: "life",
      changes: [
        { registrationId: ids[0], change: -3 },
        { registrationId: other, change: 2 },
      ],
    },
  });
  const again = { ...now, sequence: 1, action: life(ids[0], -3) };
  await owner.mutation(tracker.send, again);
  await expect(
    owner.mutation(tracker.send, { ...again, sequence: 3 }),
  ).rejects.toThrow("An earlier change is missing");
  await owner.mutation(desk.changeLife, {
    ...(await game()),
    registrationId: ids[0],
    change: -5,
  });
  await owner.mutation(tracker.send, { ...again, sequence: 2 });
  expect(await state()).toEqual({
    lastSequence: 2,
    assignmentRevision: now.assignmentRevision,
    match: {
      bestOf: 3,
      gameNumber: 1,
      players: [
        { registrationId: ids[0], name: "Player 1", life: 9, gamesWon: 0 },
        { registrationId: other, name: right.name, life: 22, gamesWon: 0 },
      ],
    },
  });
  expect((await onAir())!.match!.players).toMatchObject([
    { life: 9 },
    { life: 22 },
  ]);
  await expect(
    owner.mutation(tracker.send, {
      ...again,
      sequence: 3,
      action: life(ids[0], 0.5),
    }),
  ).rejects.toThrow("whole number");
  // Any size is taken, so a long outage cannot hold up what follows it.
  await owner.mutation(tracker.send, {
    ...again,
    sequence: 3,
    action: life(ids[0], -1_050),
  });
  expect((await state()).match!.players[0].life).toBe(-99);
});

test("a tracker's late change is dropped without holding up the next one", async () => {
  const { owner, ids, assign, game, life, onAir, state, table, target } =
    await connected();
  await assign();
  const first = await target();
  // The desk ends game one while the device is offline and still counting.
  await owner.mutation(desk.finishGame, { ...(await game()), winner: ids[0] });
  let sequence = 0;
  const send = (args: typeof first, action: ReturnType<typeof life>) =>
    owner.mutation(tracker.send, { ...args, action, sequence: ++sequence });
  const finish = { kind: "finish" as const, winner: ids[0] };
  await send(first, life(ids[0], -4));
  await owner.mutation(tracker.send, {
    ...first,
    sequence: ++sequence,
    action: finish,
  });
  expect(await state()).toMatchObject({
    lastSequence: 2,
    match: { gameNumber: 2, players: [{ life: 20, gamesWon: 1 }, {}] },
  });
  await send(await target(), life(ids[0], -6));
  // The deciding game ends the match once, and its totals stay up.
  const second = await target();
  for (let press = 0; press < 2; press++)
    await owner.mutation(tracker.send, {
      ...second,
      sequence: ++sequence,
      action: finish,
    });
  expect((await onAir())!.match!.players[0]).toMatchObject({
    life: 14,
    gamesWon: 2,
  });
  // The connection carries on through the next match.
  await assign(ids[0]);
  await send(second, life(ids[0], -9));
  await send(await target(), life(ids[0], -1));
  expect(await state()).toMatchObject({
    lastSequence: 7,
    match: { gameNumber: 1, players: [{ life: 19, gamesWon: 0 }, {}] },
  });
  await owner.mutation(desk.clear, (await table()).args);
  await send(second, life(ids[0], -1));
  expect(await state()).toMatchObject({ lastSequence: 8, match: null });
});

test("connecting another device names the one it replaces and shuts it out", async () => {
  const show = await connected();
  const { owner, ids, assign, broadcastId, connect, life, target } = show;
  const { featureTableId, onAir, trackerId } = show;
  await assign();
  const old = await target();
  await expect(connect(null)).rejects.toThrow("just changed");
  const [listed] = await owner.query(tracker.tables, {});
  expect(listed).toEqual({
    broadcastId,
    name: "Main stream",
    organization: expect.any(String),
    event: "Regional",
    tables: [
      { featureTableId, label: "Table A", trackerId },
      { featureTableId: expect.any(String), label: "Table B", trackerId: null },
    ],
  });
  const next = await connect(trackerId);
  await expect(connect(trackerId)).rejects.toThrow("just changed");
  await owner.mutation(tracker.send, {
    ...old,
    sequence: 1,
    action: life(ids[0], -4),
  });
  await owner.mutation(tracker.disconnect, { trackerId });
  expect(await owner.query(tracker.state, { trackerId })).toBeNull();
  await expect(show.t.query(tracker.state, { trackerId })).rejects.toThrow(
    "Not authenticated",
  );
  expect((await onAir())!.match!.players[0]).toMatchObject({ life: 20 });

  // Reports closer together than the desk needs are not written.
  const seen = () => owner.query(desk.trackers, { broadcastId });
  const [first] = await seen();
  expect(first.featureTableId).toBe(featureTableId);
  const report = async (after: number) => {
    vi.setSystemTime(first.seenAt + after);
    await owner.mutation(tracker.reportConnected, { trackerId: next });
    return (await seen())[0].seenAt - first.seenAt;
  };
  expect(await report(20_000)).toBe(0);
  expect(await report(MINUTE)).toBeGreaterThanOrEqual(MINUTE);
  await owner.mutation(tracker.disconnect, { trackerId: next });
  expect(await seen()).toEqual([]);
});

test("a rewound match empties the tracker and the device stays connected", async () => {
  const { t, owner, event, assign, state } = await connected();
  await assign();
  expect((await state()).match).not.toBeNull();
  await playOutCurrentRound(t, event.tournamentId);
  await owner.mutation(rounds.generateNextRound, event);
  await assign();
  await owner.mutation(rounds.rewindLatestRound, event);
  expect((await state()).match).toBeNull();
  await assign();
  expect((await state()).match).not.toBeNull();
});
