import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { UserError } from "./model/errors";
import {
  organizerDrop,
  organizerIdentity,
  organizerReinstate,
  playOutCurrentRound,
  playerIdentity,
  rejection,
  seedTournamentWithPlayers,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

// Drafts (CONTEXT.md "Draft"), driven through the public functions: seats,
// the deck building clock, the pairings they produce, and what they close.

const { draft, lifecycle, player, registrations, rounds, timer } =
  api.tournaments;
const MINUTE = 60_000;

type Phases = NonNullable<
  Parameters<typeof seedTournamentWithPlayers>[1]["phases"]
>;
const swiss = (phaseTotalRounds: number, phaseOrder = 1) => ({
  phaseOrder,
  phaseType: "swiss" as const,
  phaseRoundMode: "fixed" as const,
  phaseTotalRounds,
});
const playoff = {
  phaseOrder: 2,
  phaseType: "single_elimination" as const,
  phaseRoundMode: "dynamic" as const,
};

async function draftEvent(playerCount: number, phases: Phases = [swiss(3)]) {
  const t = createConvexTest();
  const { tournamentId, registrationIds } = await seedTournamentWithPlayers(t, {
    name: "Friday Draft",
    format: "draft",
    playerCount,
    phases,
  });
  const owner = t.withIdentity(organizerIdentity);
  const args = { tournamentId };
  const board = () => owner.query(rounds.getPairingsBoard, args);
  const advance = async () =>
    await owner.mutation(rounds.advance, {
      ...args,
      expectedTarget: (await board()).advanceTarget,
    });
  const phaseId = async (order = 1) =>
    (await board()).phases[order - 1].phase._id;
  const seats = async (order = 1) =>
    (await owner.query(draft.listDraftSeats, { phaseId: await phaseId(order) }))
      .seats;
  // The current round as registration-id pairs in table order; a bye is alone.
  const pairs = async () => {
    const round = await owner.query(rounds.getCurrentRound, args);
    const rows = await owner.query(rounds.listRoundPairings, {
      roundId: round!._id,
    });
    return rows.map(({ players }) => players.map((row) => row.playerId));
  };
  // Seats the draft, starts deck building and pairs the phase's first round.
  const draftAndPair = async () => {
    await advance();
    await advance();
    await advance();
  };
  const view = (number: number) =>
    t
      .withIdentity(playerIdentity(number))
      .query(player.getMyCurrentMatch, args);
  return {
    t,
    owner,
    args,
    ids: registrationIds,
    board,
    advance,
    phaseId,
    seats,
    pairs,
    draftAndPair,
    view,
  };
}

type Seats = Awaited<
  ReturnType<Awaited<ReturnType<typeof draftEvent>>["seats"]>
>;

// Each pair as seat numbers, low seat first, so expectations read like MTR.
function bySeat(
  pairs: Id<"tournamentRegistrations">[][],
  seats: Seats,
): number[][] {
  const seatOf = new Map(
    seats.map((seat) => [seat.registrationId, seat.seatNumber]),
  );
  return pairs
    .map((pair) => pair.map((id) => seatOf.get(id)!).sort((a, b) => a - b))
    .sort((a, b) => a[0] - b[0]);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_800_000_000_000);
});
afterEach(() => vi.useRealTimers());

describe("one pod of eight", () => {
  test("goes from seats to a deck building clock to pairings across the table", async () => {
    const { owner, args, ids, board, advance, seats, pairs, view } =
      await draftEvent(8);
    expect((await board()).nextStep).toMatchObject({
      kind: "startDraft",
      ready: true,
    });
    await expect(owner.mutation(rounds.startTournament, args)).rejects.toThrow(
      "Seat the draft first",
    );

    await advance();
    const seated = await seats();
    expect(seated.map((seat) => [seat.podNumber, seat.seatNumber])).toEqual(
      [1, 2, 3, 4, 5, 6, 7, 8].map((seat) => [1, seat]),
    );
    expect(new Set(seated.map((seat) => seat.registrationId))).toEqual(
      new Set(ids),
    );
    let current = await board();
    expect(current.nextStep.kind).toBe("startDeckBuilding");
    expect(current.tournament).toMatchObject({
      lifecycle: "registration",
      draftStarted: true,
    });
    expect(current.tournament.roundTimer).toBeUndefined();
    await expect(owner.mutation(rounds.startTournament, args)).rejects.toThrow(
      "Start deck building first",
    );

    const mine = seated.find((seat) => seat.registrationId === ids[0])!;
    const drafting = await view(1);
    expect(drafting).toMatchObject({
      kind: "draft",
      draft: {
        stage: "drafting",
        podNumber: 1,
        seatNumber: mine.seatNumber,
      },
    });
    if (drafting.kind !== "draft") throw new Error("Expected a draft seat");
    expect(drafting.draft.seats).toEqual(
      seated.map((seat) => ({
        seatNumber: seat.seatNumber,
        name: seat.playerName,
        left: false,
      })),
    );

    await advance();
    current = await board();
    expect(current.tournament.roundTimer).toEqual({
      kind: "running",
      startedAt: Date.now(),
      durationMs: 25 * MINUTE,
      endsAt: Date.now() + 25 * MINUTE,
    });
    expect(await view(1)).toMatchObject({
      kind: "draft",
      draft: { stage: "building", seatNumber: mine.seatNumber },
    });

    await advance();
    current = await board();
    expect(current.tournament.lifecycle).toBe("in_progress");
    expect(current.tournament.roundTimer).toBeUndefined();
    expect(bySeat(await pairs(), seated)).toEqual([
      [1, 5],
      [2, 6],
      [3, 7],
      [4, 8],
    ]);
    expect((await view(1)).kind).toBe("match");
  });

  test("round two pairs the 1/5 winner with the 3/7 winner and 2/6 with 4/8", async () => {
    const { t, args, advance, seats, pairs, draftAndPair } =
      await draftEvent(8);
    await draftAndPair();
    const seated = await seats();
    const first = await pairs();
    await playOutCurrentRound(t, args.tournamentId);
    await advance();
    const second = bySeat(await pairs(), seated);
    const quarter = (seat: number) => (seat - 1) % 4;
    for (const [one, two] of second) {
      expect(Math.abs(quarter(one) - quarter(two))).toBe(2);
    }
    // Winners meet winners: exactly one match holds two round-one winners
    // from each half of the table.
    const winners = new Set(first.map(([winner]) => winner));
    for (const pair of await pairs()) {
      expect(new Set(pair.map((id) => winners.has(id))).size).toBe(1);
    }
  });

  test("a dropped player's seat stays empty and the rest are paired without it", async () => {
    const { t, ids, board, advance, seats, pairs, view } = await draftEvent(8);
    await advance();
    const [gone] = await seats();
    await organizerDrop(t.withIdentity(organizerIdentity), gone.registrationId);
    const other = ids.findIndex((id) => id !== gone.registrationId) + 1;
    const seen = await view(other);
    if (seen.kind !== "draft") throw new Error("Expected a draft seat");
    expect(seen.draft.seats.filter((seat) => seat.left)).toMatchObject([
      { seatNumber: gone.seatNumber },
    ]);
    await advance();
    await advance();
    const paired = await pairs();
    expect(paired.flat()).not.toContain(gone.registrationId);
    expect(paired.flat()).toHaveLength(7);
    expect(paired.filter((pair) => pair.length === 1)).toHaveLength(1);
    expect((await board()).tournament.lifecycle).toBe("in_progress");
  });
});

describe("several pods", () => {
  test("every round stays inside the pod", async () => {
    const { t, args, advance, seats, pairs, draftAndPair } =
      await draftEvent(14);
    await draftAndPair();
    const podOf = new Map(
      (await seats()).map((seat) => [seat.registrationId, seat.podNumber]),
    );
    expect(
      [1, 2].map((pod) => [...podOf.values()].filter((p) => p === pod).length),
    ).toEqual([8, 6]);
    const met = new Set<string>();
    for (let round = 1; round <= 3; round += 1) {
      for (const pair of await pairs()) {
        expect(new Set(pair.map((id) => podOf.get(id))).size).toBe(1);
        const key = [...pair].sort().join("+");
        expect(met.has(key)).toBe(false);
        met.add(key);
      }
      await playOutCurrentRound(t, args.tournamentId);
      if (round < 3) await advance();
    }
  });

  test("a dynamic phase counts its rounds from the largest pod", async () => {
    const { board, draftAndPair } = await draftEvent(16, [
      { phaseOrder: 1, phaseRoundMode: "dynamic" },
    ]);
    await draftAndPair();
    expect((await board()).phases[0].timeline.plannedRoundCount).toBe(3);
  });
});

describe("what a seated draft closes", () => {
  test("registration, enrollment, phase edits and format changes, until it is undone", async () => {
    const { t, owner, args, advance, board, phaseId, seats } =
      await draftEvent(8);
    await advance();
    const join = () =>
      t
        .withIdentity(playerIdentity(20))
        .mutation(registrations.registerSelf, args);
    expect(await rejection(join())).toBeInstanceOf(UserError);
    await expect(
      owner.mutation(registrations.addGuest, { ...args, displayName: "Late" }),
    ).rejects.toThrow("draft");
    await expect(
      owner.mutation(lifecycle.updateTournamentSetup, {
        ...args,
        format: "standard",
      }),
    ).rejects.toThrow("draft");
    await expect(
      owner.mutation(lifecycle.updateTournamentPhases, {
        ...args,
        phases: [{ ...swiss(2), phaseId: await phaseId() }],
      }),
    ).rejects.toThrow("draft");

    await advance();
    await owner.mutation(draft.undoDraft, { phaseId: await phaseId() });
    const after = await board();
    expect(after.nextStep.kind).toBe("startDraft");
    expect(after.tournament.draftStarted).toBeUndefined();
    expect(after.tournament.roundTimer).toBeUndefined();
    expect(await seats()).toEqual([]);
    await join();
    await advance();
    expect(await seats()).toHaveLength(9);
  });

  test("late entry stays closed, but a drafted player can drop and come back", async () => {
    const { owner, args, ids, draftAndPair, phaseId } = await draftEvent(8);
    await draftAndPair();
    expect(await owner.query(registrations.getLateEntrySeats, args)).toBeNull();
    await organizerDrop(owner, ids[0]);
    await organizerReinstate(owner, ids[0]);
    await expect(
      owner.mutation(draft.undoDraft, { phaseId: await phaseId() }),
    ).rejects.toThrow("no draft to undo");
  });

  test("a player who missed a later draft cannot return to it", async () => {
    const { t, owner, args, ids, advance, draftAndPair } = await draftEvent(8, [
      swiss(1),
      swiss(2, 2),
    ]);
    await draftAndPair();
    await playOutCurrentRound(t, args.tournamentId);
    await organizerDrop(owner, ids[0]);
    await advance();
    await expect(organizerReinstate(owner, ids[0])).rejects.toThrow(
      "no draft seat",
    );
  });

  test("only the organizer can run or read a draft", async () => {
    const { t, phaseId } = await draftEvent(8);
    const args = { phaseId: await phaseId() };
    const outsider = t.withIdentity(playerIdentity(1));
    for (const call of [
      outsider.mutation(draft.startDraft, args),
      outsider.mutation(draft.startDeckBuilding, args),
      outsider.mutation(draft.undoDraft, args),
      outsider.query(draft.listDraftSeats, args),
    ]) {
      await expect(call).rejects.toThrow();
    }
  });

  test("a format without a draft refuses to start one", async () => {
    const t = createConvexTest();
    const { tournamentId } = await seedTournamentWithPlayers(t, {
      name: "Standard",
      playerCount: 4,
    });
    const owner = t.withIdentity(organizerIdentity);
    const board = await owner.query(rounds.getPairingsBoard, { tournamentId });
    await expect(
      owner.mutation(draft.startDraft, { phaseId: board.phases[0].phase._id }),
    ).rejects.toThrow("does not start with a draft");
    await expect(
      owner.mutation(timer.setBuildDuration, {
        tournamentId,
        durationMs: 30 * MINUTE,
      }),
    ).rejects.toThrow("Only draft events");
  });
});

test("the deck building clock takes its set length and every timer control", async () => {
  const { owner, args, advance, board } = await draftEvent(8);
  await owner.mutation(timer.setBuildDuration, {
    ...args,
    durationMs: 30 * MINUTE,
  });
  await advance();
  await expect(owner.mutation(timer.startTimer, args)).rejects.toThrow(
    "Start deck building",
  );
  await advance();
  const clock = async () => (await board()).tournament.roundTimer;
  expect(await clock()).toMatchObject({ durationMs: 30 * MINUTE });

  vi.advanceTimersByTime(10 * MINUTE);
  await owner.mutation(timer.pauseTimer, args);
  expect(await clock()).toMatchObject({
    kind: "paused",
    remainingMs: 20 * MINUTE,
  });
  await owner.mutation(timer.adjustTimer, { ...args, deltaMs: 5 * MINUTE });
  await owner.mutation(timer.resumeTimer, args);
  expect(await clock()).toMatchObject({
    kind: "running",
    endsAt: Date.now() + 25 * MINUTE,
  });
  await owner.mutation(timer.clearTimer, args);
  expect(await clock()).toBeUndefined();
  await owner.mutation(timer.startTimer, {
    ...args,
    expectedTimer: {
      revision: (await board()).tournament.progressionRevision ?? 0,
    },
  });
  expect(await clock()).toMatchObject({ durationMs: 30 * MINUTE });

  // Time running out pairs nobody: the organizer does, when decks are in.
  vi.advanceTimersByTime(40 * MINUTE);
  expect((await board()).nextStep).toMatchObject({
    kind: "startTournament",
    ready: true,
  });
});

test("rewinding round one keeps the seats and pairs the same matches again", async () => {
  const { owner, args, board, advance, draftAndPair, pairs, seats, phaseId } =
    await draftEvent(8);
  await draftAndPair();
  const before = await pairs();
  const seated = await seats();
  await owner.mutation(rounds.rewindLatestRound, args);
  expect((await board()).nextStep).toMatchObject({
    kind: "startTournament",
    ready: true,
  });
  expect((await board()).tournament.draftStarted).toBe(true);
  expect(await seats()).toEqual(seated);
  await advance();
  expect(await pairs()).toEqual(before);
  await owner.mutation(rounds.rewindLatestRound, args);
  await owner.mutation(draft.undoDraft, { phaseId: await phaseId() });
  expect((await board()).nextStep.kind).toBe("startDraft");
});

describe("a later phase", () => {
  const cut = { kind: "top_X_players" as const, playerCount: 8 };

  test("drafts its playoff and plays the bracket by seat", async () => {
    const { t, args, board, advance, draftAndPair, pairs, seats, view, ids } =
      await draftEvent(10, [{ ...swiss(1), phaseCutoff: cut }, playoff]);
    await draftAndPair();
    await playOutCurrentRound(t, args.tournamentId);
    expect((await board()).nextStep.kind).toBe("startDraft");

    await advance();
    const seated = await seats(2);
    expect(seated).toHaveLength(8);
    const inDraft = new Set(seated.map((seat) => seat.registrationId));
    const missed = ids.findIndex((id) => !inDraft.has(id)) + 1;
    const made = ids.findIndex((id) => inDraft.has(id)) + 1;
    expect((await view(missed)).kind).not.toBe("draft");
    expect((await view(made)).kind).toBe("draft");

    await advance();
    await advance();
    expect(bySeat(await pairs(), seated)).toEqual([
      [1, 5],
      [2, 6],
      [3, 7],
      [4, 8],
    ]);
    await playOutCurrentRound(t, args.tournamentId);
    await advance();
    for (const [one, two] of bySeat(await pairs(), seated)) {
      expect(Math.abs(((one - 1) % 4) - ((two - 1) % 4))).toBe(2);
    }
  });

  test("an emptied seat in the playoff draft is a walkover for the seat across", async () => {
    const { t, owner, args, advance, draftAndPair, pairs, seats } =
      await draftEvent(8, [{ ...swiss(1), phaseCutoff: cut }, playoff]);
    await draftAndPair();
    await playOutCurrentRound(t, args.tournamentId);
    await advance();
    const seated = await seats(2);
    await organizerDrop(owner, seated[1].registrationId);
    await advance();
    await advance();
    expect(bySeat(await pairs(), seated)).toEqual([
      [1, 5],
      [3, 7],
      [4, 8],
      [6],
    ]);
  });

  test("keeps the first draft's decks when told to, and skips straight to pairing", async () => {
    const { t, args, board, draftAndPair } = await draftEvent(8, [
      { ...swiss(1), phaseCutoff: cut },
      { ...playoff, keepDecks: true },
    ]);
    await draftAndPair();
    await playOutCurrentRound(t, args.tournamentId);
    expect((await board()).nextStep).toMatchObject({
      kind: "generateNextRound",
      ready: true,
    });
  });

  test("a second Swiss draft groups pods by standing and starts its own records", async () => {
    const { t, args, owner, advance, draftAndPair, pairs, seats } =
      await draftEvent(16, [swiss(1), swiss(3, 2)]);
    await draftAndPair();
    const winners = new Set((await pairs()).map(([winner]) => winner));
    await playOutCurrentRound(t, args.tournamentId);
    await advance();
    const seated = await seats(2);
    for (const seat of seated) {
      expect(winners.has(seat.registrationId)).toBe(seat.podNumber === 1);
    }
    await advance();
    await advance();
    expect((await owner.query(rounds.getCurrentRound, args))?.roundNumber).toBe(
      2,
    );
    const podOf = new Map(
      seated.map((seat) => [seat.registrationId, seat.podNumber]),
    );
    for (const pair of await pairs()) {
      expect(new Set(pair.map((id) => podOf.get(id))).size).toBe(1);
    }
  });
});
