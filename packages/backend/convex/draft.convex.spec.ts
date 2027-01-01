import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { fixtureRelease } from "../../shared/src/decklist.fixture";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { UserError } from "./model/errors";
import {
  cancelRegistrationAsPlayer,
  organizerDrop,
  organizerIdentity,
  organizerReinstate,
  playOutCurrentRound,
  playerIdentity,
  rawSeed,
  rejection,
  reviewOrganizerDrop,
  reviewReinstatement,
  reviewRosterRow,
  seedTournamentWithPlayers,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

// Drafts (CONTEXT.md "Draft"), driven through the public functions: seats,
// the deck building clock, the pairings they produce, and what they close.

const {
  decklists,
  draft,
  lifecycle,
  player,
  playerMeeting,
  registrations,
  rounds,
  testing,
  timer,
} = api.tournaments;
const { personalInvitations } = api;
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
  const undo = async () =>
    await owner.mutation(draft.undoDraft, {
      phaseId: await phaseId(),
      expectedRevision: (await board()).tournament.progressionRevision ?? 0,
    });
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
    undo,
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
      lifecycle: "in_progress",
      registration: "closed",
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

    vi.advanceTimersByTime(40 * MINUTE);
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

  test.each([6, 7, 9])(
    "a pod of %i plays three rounds without a rematch or a second bye",
    async (size) => {
      const { t, args, advance, pairs, draftAndPair } = await draftEvent(size);
      await draftAndPair();
      const met = new Set<string>();
      for (let round = 1; round <= 3; round += 1) {
        const paired = await pairs();
        expect(new Set(paired.flat()).size).toBe(size);
        for (const pair of paired) {
          const key = [...pair].sort().join("+");
          expect(met.has(key)).toBe(false);
          met.add(key);
        }
        await playOutCurrentRound(t, args.tournamentId);
        if (round < 3) await advance();
      }
    },
  );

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
    const { t, owner, args, advance, board, phaseId, seats, undo } =
      await draftEvent(8);
    await advance();
    const join = () =>
      t
        .withIdentity(playerIdentity(20))
        .mutation(registrations.registerSelf, args);
    expect(await rejection(join())).toBeInstanceOf(UserError);
    await expect(
      owner.mutation(registrations.addGuest, { ...args, displayName: "Late" }),
    ).rejects.toThrow("not open");
    await expect(
      owner.mutation(lifecycle.updateTournamentSetup, {
        ...args,
        format: "standard",
      }),
    ).rejects.toThrow("locked after play begins");
    await expect(
      owner.mutation(lifecycle.updateTournamentPhases, {
        ...args,
        phases: [{ ...swiss(2), phaseId: await phaseId() }],
      }),
    ).rejects.toThrow("locked after play begins");

    await advance();
    await undo();
    const after = await board();
    expect(after.nextStep.kind).toBe("startDraft");
    expect(after.tournament).toMatchObject({
      lifecycle: "upcoming",
      registration: "closed",
    });
    expect(after.tournament.roundTimer).toBeUndefined();
    expect(await seats()).toEqual([]);
    expect(await rejection(join())).toBeInstanceOf(UserError);
    await owner.mutation(lifecycle.setRegistration, {
      ...args,
      registration: "open",
    });
    await join();
    await advance();
    expect(await seats()).toHaveLength(9);
  });

  test.each(["drafting", "building"])(
    "leaving while %s keeps the entry and its seat, and staff can bring the player back",
    async (stage) => {
      const { t, owner, args, ids, advance, seats, pairs, view } =
        await draftEvent(8);
      await advance();
      if (stage === "building") await advance();
      const seated = await seats();
      const status = async (id: Id<"tournamentRegistrations">) =>
        await t.run(async (ctx) => {
          const row = await ctx.db.get("tournamentRegistrations", id);
          return [row?.entryStatus, row?.participationStatus];
        });

      await organizerDrop(owner, ids[0]);
      expect(await status(ids[0])).toEqual(["confirmed", "dropped"]);
      await organizerReinstate(owner, ids[0]);
      expect(await view(1)).toMatchObject({ kind: "draft" });

      // A player can leave too, but not by cancelling for a refund.
      await expect(
        cancelRegistrationAsPlayer(
          t.withIdentity(playerIdentity(2)),
          args.tournamentId,
        ),
      ).rejects.toThrow("The event has started");
      const { dropToken } = await view(2);
      await t.withIdentity(playerIdentity(2)).mutation(player.dropSelf, {
        ...args,
        expectedDropToken: dropToken!,
      });
      expect(await status(ids[1])).toEqual(["confirmed", "dropped"]);
      expect((await view(2)).kind).toBe("not_started");

      if (stage === "drafting") await advance();
      await advance();
      expect(await seats()).toMatchObject(
        seated.map(({ registrationId, seatNumber }) => ({
          registrationId,
          seatNumber,
        })),
      );
      const paired = (await pairs()).flat();
      expect(paired).toContain(ids[0]);
      expect(paired).not.toContain(ids[1]);
    },
  );

  test("an application on file, which can no longer be approved or waitlisted", async () => {
    const { t, owner, args, advance } = await draftEvent(8);
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...args,
      registrationRequiresApproval: true,
    });
    const registrationId = await t
      .withIdentity(playerIdentity(20))
      .mutation(registrations.registerSelf, args);
    const pending = () =>
      owner.query(registrations.getPendingReviewCount, args);
    expect((await pending()).count).toBe(1);
    await advance();
    expect((await pending()).count).toBe(0);
    const { page } = await owner.query(registrations.listRegistrationPage, {
      ...args,
      paginationOpts: { cursor: null, numItems: 20 },
    });
    expect(
      page.find((row) => row.registration._id === registrationId),
    ).toMatchObject({
      approveEffect: null,
      waitlistEffect: null,
      rejectEffect: null,
    });
    for (const verb of [
      registrations.approveRegistration,
      registrations.waitlistRegistration,
    ]) {
      expect(
        await rejection(owner.mutation(verb, { registrationId })),
      ).toBeInstanceOf(UserError);
    }
  });

  test("test players and the open events list", async () => {
    const { t, owner, args, advance } = await draftEvent(8);
    await t.run((ctx) =>
      ctx.db.patch("tournaments", args.tournamentId, { isTestEvent: true }),
    );
    const listed = async (view: "open" | "upcoming") =>
      (
        await t.query(lifecycle.listPublic, {
          view,
          now: Date.now(),
          from: Date.now() - MINUTE,
          to: Date.now() + MINUTE,
          paginationOpts: { cursor: null, numItems: 10 },
        })
      ).page.length;
    expect(await listed("open")).toBe(1);
    await advance();
    expect(await listed("open")).toBe(0);
    expect(await listed("upcoming")).toBe(0);
    await expect(
      owner.mutation(testing.seedTestPlayers, { ...args, count: 1 }),
    ).rejects.toThrow("before play");
  });

  test("late entry stays closed, but a drafted player can drop and come back", async () => {
    const { owner, args, ids, draftAndPair, undo } = await draftEvent(8);
    await draftAndPair();
    expect(await owner.query(registrations.getLateEntrySeats, args)).toBeNull();
    await organizerDrop(owner, ids[0]);
    await organizerReinstate(owner, ids[0]);
    await expect(undo()).rejects.toThrow("no draft to undo");
  });

  test("a player who missed a later draft cannot return to it", async () => {
    const { t, owner, args, ids, advance, draftAndPair } = await draftEvent(8, [
      swiss(1),
      swiss(2, 2),
    ]);
    await draftAndPair();
    await playOutCurrentRound(t, args.tournamentId);
    await organizerDrop(owner, ids[0]);
    // The next draft would seat them, so until then they can return.
    const review = await reviewReinstatement(owner, ids[0]);
    await advance();
    const row = await reviewRosterRow(owner, ids[0]);
    expect(row).toMatchObject({
      canReinstate: false,
      reinstateRefusal: expect.stringContaining("Undo the draft"),
    });
    // A review from before the seating is refused for the same reason.
    await expect(
      owner.mutation(registrations.reinstateRegistration, review),
    ).rejects.toThrow(row.reinstateRefusal);

    // Someone in the draft can still return to it.
    await organizerDrop(owner, ids[1]);
    const seated = await reviewRosterRow(owner, ids[1]);
    expect(seated.canReinstate).toBe(true);
    expect(seated).not.toHaveProperty("reinstateRefusal");
    await organizerReinstate(owner, ids[1]);
  });

  test("an eliminated player returns without a seat in a later draft", async () => {
    const { t, owner, args, ids, advance, draftAndPair } = await draftEvent(8, [
      swiss(1),
      swiss(2, 2),
    ]);
    await draftAndPair();
    await playOutCurrentRound(t, args.tournamentId);
    await organizerDrop(owner, ids[0]);
    await rawSeed(
      t,
      "a cut before a second draft takes a longer event than this rule needs",
      async (ctx) => {
        const round = await ctx.db.query("tournamentRounds").first();
        await ctx.db.patch("tournamentRegistrations", ids[0], {
          eliminatedByRoundId: round!._id,
        });
      },
    );
    await advance();
    expect((await reviewRosterRow(owner, ids[0])).canReinstate).toBe(true);
    await organizerReinstate(owner, ids[0]);
    expect(
      (await reviewRosterRow(owner, ids[0])).registration.participationStatus,
    ).toBe("eliminated");
  });

  test.each([
    { missed: "the first draft", phases: [swiss(1)] },
    { missed: "a later draft", phases: [swiss(1), swiss(1, 2)] },
  ])(
    "a player who missed $missed cannot return for a phase that keeps its decks",
    async ({ phases }) => {
      const order = phases.length;
      const { t, owner, args, ids, board, advance, draftAndPair, undo } =
        await draftEvent(8, [
          ...phases,
          { ...swiss(1, order + 1), keepDecks: true },
        ]);
      if (order === 1) {
        await advance();
        await organizerDrop(owner, ids[0]);
        await undo();
      } else {
        await draftAndPair();
        await playOutCurrentRound(t, args.tournamentId);
        await organizerDrop(owner, ids[0]);
      }
      const review = await reviewReinstatement(owner, ids[0]);
      await draftAndPair();
      await playOutCurrentRound(t, args.tournamentId);
      // The drafted phase is over and the one that keeps its decks is next.
      const { reinstateRefusal } = await reviewRosterRow(owner, ids[0]);
      expect(reinstateRefusal).toContain(
        "no draft seat, so they cannot join this phase",
      );
      await expect(
        owner.mutation(registrations.reinstateRegistration, review),
      ).rejects.toThrow(reinstateRefusal);
      await organizerDrop(owner, ids[1]);
      await organizerReinstate(owner, ids[1]);

      // However someone without a seat got in, pairing never skips them.
      await t.run((ctx) =>
        ctx.db.patch("tournamentRegistrations", ids[0], {
          participationStatus: "active",
        }),
      );
      expect((await board()).nextStep).toMatchObject({
        ready: false,
        reason: expect.stringMatching(
          /^\S.* has no draft seat\. Drop them to continue\.$/,
        ),
      });
    },
  );

  test("invitations sent before it, even once it is undone", async () => {
    vi.stubEnv("INVITATION_MAIL_MODE", "capture");
    vi.stubEnv("WEB_APP_ORIGIN", "https://app.example.test");
    const { t, owner, args, advance, undo } = await draftEvent(8);
    const email = playerIdentity(20).email;
    const invite = async () => {
      await owner.mutation(personalInvitations.send, { ...args, email });
      return (await t.run((ctx) =>
        ctx.db.query("personalInvitations").first(),
      ))!.reference;
    };
    const join = (personalInvitation: string) =>
      t
        .withIdentity({ ...playerIdentity(20), emailVerified: true })
        .mutation(registrations.registerSelf, { ...args, personalInvitation });
    const before = await invite();
    await advance();
    await undo();
    await expect(invite()).rejects.toThrow("Open registration");
    await owner.mutation(lifecycle.setRegistration, {
      ...args,
      registration: "open",
    });
    await expect(join(before)).rejects.toThrow("invitation");
    await join(await invite());
    vi.unstubAllEnvs();
  });

  test("only the organizer can run or read a draft", async () => {
    const { t, owner, board, phaseId } = await draftEvent(8);
    const args = { phaseId: await phaseId() };
    const callers = [
      [t.withIdentity(playerIdentity(1)), "Unauthorized"],
      [t, "Not authenticated"],
    ] as const;
    for (const [caller, refusal] of callers) {
      await expect(caller.mutation(draft.startDraft, args)).rejects.toThrow(
        refusal,
      );
    }
    // Seated, so the draft can be read, moved on or undone.
    await owner.mutation(draft.startDraft, args);
    const expectedRevision =
      (await board()).tournament.progressionRevision ?? 0;
    const undo = { ...args, expectedRevision };
    for (const [caller, refusal] of callers) {
      await expect(caller.query(draft.listDraftSeats, args)).rejects.toThrow(
        refusal,
      );
      await expect(
        caller.mutation(draft.startDeckBuilding, args),
      ).rejects.toThrow(refusal);
      await expect(caller.mutation(draft.undoDraft, undo)).rejects.toThrow(
        refusal,
      );
    }
    // The same undo succeeds for the organizer.
    await owner.mutation(draft.undoDraft, undo);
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
  vi.advanceTimersByTime(40 * MINUTE);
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
  vi.advanceTimersByTime(MINUTE);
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

test("cancelling the event ends deck building for good", async () => {
  const { owner, args, advance, board, view } = await draftEvent(8);
  await advance();
  await advance();
  await owner.mutation(lifecycle.cancelTournament, args);
  expect((await board()).tournament.roundTimer).toBeUndefined();
  await expect(owner.mutation(timer.startTimer, args)).rejects.toThrow();
  expect((await view(1)).kind).not.toBe("draft");
});

test("changing the format to draft ends a player meeting already seated", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedTournamentWithPlayers(t, {
    name: "Was Standard",
    playerCount: 8,
    phases: [{ ...swiss(3), playerMeeting: true }],
  });
  const owner = t.withIdentity(organizerIdentity);
  const args = { tournamentId };
  const board = () => owner.query(rounds.getPairingsBoard, args);
  const view = () =>
    t.withIdentity(playerIdentity(1)).query(player.getMyCurrentMatch, args);
  await owner.mutation(playerMeeting.startPlayerMeeting, {
    phaseId: (await board()).phases[0].phase._id,
  });
  expect((await view()).kind).toBe("player_meeting");
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...args,
    format: "draft",
  });
  expect((await view()).kind).toBe("not_started");
  expect(
    await t.run(async (ctx) => [
      (await ctx.db.get("tournaments", tournamentId))?.meetingTable ?? null,
      (await ctx.db.query("playerMeetingSeats").collect()).length,
    ]),
  ).toEqual([null, 0]);
  expect((await board()).nextStep.kind).toBe("startDraft");
  await owner.mutation(rounds.advance, {
    ...args,
    expectedTarget: (await board()).advanceTarget,
  });
  expect((await view()).kind).toBe("draft");
});

test("rewinding round one keeps the seats and pairs the same matches again", async () => {
  const { owner, args, board, advance, draftAndPair, pairs, seats, undo } =
    await draftEvent(8);
  await draftAndPair();
  const before = await pairs();
  const seated = await seats();
  await owner.mutation(rounds.rewindLatestRound, args);
  expect((await board()).nextStep).toMatchObject({
    kind: "startTournament",
    ready: true,
  });
  expect((await board()).tournament.lifecycle).toBe("in_progress");
  expect(await seats()).toEqual(seated);
  await advance();
  expect(await pairs()).toEqual(before);
  await owner.mutation(rounds.rewindLatestRound, args);
  await undo();
  expect((await board()).nextStep.kind).toBe("startDraft");
});

test("rewinding to a round before a player's first draft never leaves them out unnoticed", async () => {
  const { t, owner, args, ids, board, advance, draftAndPair, pairs, undo } =
    await draftEvent(8, [swiss(2), swiss(1, 2)]);
  await t.withIdentity(playerIdentity(1)).mutation(api.users.savePlayerNames, {
    username: "Nightfall",
    firstName: "Jane",
    lastName: "Doe",
    listedAs: "username",
  });
  await advance();
  await organizerDrop(owner, ids[0]);
  await undo();
  await draftAndPair();
  await playOutCurrentRound(t, args.tournamentId);
  await advance();
  for (const [loser, other] of await pairs())
    if (other) await organizerDrop(owner, loser);
  await advance();
  // The second draft seats the player who missed the first.
  await organizerReinstate(owner, ids[0]);
  await draftAndPair();
  await owner.mutation(rounds.rewindLatestRound, args);
  await owner.mutation(rounds.rewindLatestRound, args);

  await advance();
  expect((await board()).nextStep).toMatchObject({
    kind: "generateNextRound",
    ready: false,
    reason: "Jane Doe (Nightfall) has no draft seat. Drop them to continue.",
  });
  await organizerDrop(owner, ids[0]);
  expect((await board()).nextStep).toMatchObject({ ready: true });
});

test("an undo confirmed for one draft cannot remove the next", async () => {
  const { owner, advance, board, phaseId, seats, undo } = await draftEvent(8);
  await advance();
  const late = {
    phaseId: await phaseId(),
    expectedRevision: (await board()).tournament.progressionRevision ?? 0,
  };
  await undo();
  await advance();
  await advance();
  await expect(owner.mutation(draft.undoDraft, late)).rejects.toThrow(
    "The tournament changed",
  );
  expect(await seats()).toHaveLength(8);
  expect((await board()).tournament.roundTimer).toBeDefined();
});

test("a drop reviewed for one draft cannot leave the next", async () => {
  const { t, args, advance, undo, view } = await draftEvent(8);
  const drop = (dropToken?: string) =>
    t.withIdentity(playerIdentity(1)).mutation(player.dropSelf, {
      ...args,
      expectedDropToken: dropToken!,
    });
  await advance();
  const { dropToken: late } = await view(1);
  await undo();
  await advance();
  await expect(drop(late)).rejects.toThrow("Your event changed");
  expect((await view(1)).kind).toBe("draft");
  await drop((await view(1)).dropToken);
  expect((await view(1)).kind).toBe("not_started");
});

test.each([1, 2])(
  "an organizer's drop reviewed for draft %i cannot leave the next",
  async (order) => {
    const {
      t,
      owner,
      args,
      ids,
      advance,
      phaseId,
      board,
      draftAndPair,
      seats,
    } = await draftEvent(8, [swiss(1), swiss(1, 2)]);
    if (order === 2) {
      await draftAndPair();
      await playOutCurrentRound(t, args.tournamentId);
      await advance();
    }
    await advance();
    const late = await reviewOrganizerDrop(owner, ids[0]);
    await owner.mutation(draft.undoDraft, {
      phaseId: await phaseId(order),
      expectedRevision: (await board()).tournament.progressionRevision ?? 0,
    });
    await advance();
    expect(await seats(order)).toHaveLength(8);
    await expect(
      owner.mutation(registrations.dropRegistration, late),
    ).rejects.toThrow("Review the player");
    await organizerDrop(owner, ids[0]);
  },
);

test("undoing the first draft also clears a later one left by rewinding", async () => {
  const { owner, args, board, advance, draftAndPair, pairs, seats, undo } =
    await draftEvent(4, [swiss(1), swiss(1, 2)]);
  await draftAndPair();
  // Conceded matches, unlike entered results, leave the round free to rewind.
  const dropped = (await pairs()).map(([loser]) => loser);
  for (const id of dropped) await organizerDrop(owner, id);
  await advance();
  await draftAndPair();
  expect(await seats(2)).toHaveLength(2);
  await owner.mutation(rounds.rewindLatestRound, args);
  await owner.mutation(rounds.rewindLatestRound, args);
  expect(await seats(2)).toHaveLength(2);

  await undo();
  expect(await seats(2)).toEqual([]);
  expect((await board()).phases.map(({ phase }) => phase.draftStatus)).toEqual([
    undefined,
    undefined,
  ]);
  // Nothing is left to exclude a player who returns now.
  for (const id of dropped) await organizerReinstate(owner, id);
  await draftAndPair();
  expect((await pairs()).flat()).toHaveLength(4);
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
    const round = await owner.query(rounds.getCurrentRound, args);
    expect(
      await owner.query(rounds.getRoundPrint, {
        ...args,
        roundId: round!._id,
        kind: "pairings",
        requestKey: "draft",
      }),
    ).toMatchObject({ byeLabel: "Walkover" });
  });

  test("gives a short bracket's byes to the top seeds, not to draft seats", async () => {
    const { t, owner, args, draftAndPair, pairs } = await draftEvent(8, [
      { ...swiss(3), phaseCutoff: { kind: "top_X_players", playerCount: 6 } },
      playoff,
    ]);
    await draftAndPair();
    for (let round = 1; round <= 3; round += 1) {
      await playOutCurrentRound(t, args.tournamentId);
      if (round < 3) {
        await owner.mutation(rounds.generateNextRound, args);
      }
    }
    const last = await owner.query(rounds.getCurrentRound, args);
    const standings = await owner.query(rounds.listRoundStandings, {
      roundId: last!._id,
    });
    await draftAndPair();
    const byes = (await pairs()).filter((pair) => pair.length === 1).flat();
    expect(new Set(byes)).toEqual(
      new Set(standings.slice(0, 2).map(({ standing }) => standing.playerId)),
    );
  });

  test.each([
    { phaseCutoff: null, together: false },
    { phaseCutoff: { ...cut, playerCount: 12 }, together: true },
  ])(
    "a Swiss phase that keeps decks stays in its pods unless a cut breaks them up ($together)",
    async ({ phaseCutoff, together }) => {
      const { t, args, advance, draftAndPair, pairs, seats } = await draftEvent(
        16,
        [
          { ...swiss(1), phaseCutoff },
          { ...swiss(2, 2), keepDecks: true },
        ],
      );
      await draftAndPair();
      const podOf = new Map(
        (await seats()).map((seat) => [seat.registrationId, seat.podNumber]),
      );
      const met = new Set(
        (await pairs()).map((pair) => [...pair].sort().join("+")),
      );
      let crossed = 0;
      for (let round = 1; round <= 2; round += 1) {
        await playOutCurrentRound(t, args.tournamentId);
        await advance();
        for (const pair of await pairs()) {
          crossed += new Set(pair.map((id) => podOf.get(id))).size - 1;
          const key = [...pair].sort().join("+");
          expect(met.has(key)).toBe(false);
          met.add(key);
        }
      }
      expect(crossed > 0).toBe(together);
    },
  );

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

  test("hides opponents' lists once a later draft has replaced their decks", async () => {
    const { t, owner, args, advance, draftAndPair, view } = await draftEvent(
      8,
      [swiss(1), { ...swiss(1, 2), keepDecks: true }, swiss(1, 3)],
    );
    await rawSeed(t, "Only recognized cards are published", async (ctx) => {
      await ctx.db.insert("cardReleases", {
        version: fixtureRelease.version,
        source: "fixture",
        counts: [],
        updatedAt: Date.now(),
      });
      for (const [number, contents] of fixtureRelease.parts.entries()) {
        await ctx.db.insert("cardBuckets", { number, contents });
      }
    });
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...args,
      decklistRequired: true,
      enforceDecklistLegality: false,
      decklistPublication: "start",
      decklistAudience: "registered",
    });
    await advance();
    for (let number = 1; number <= 8; number += 1) {
      await t
        .withIdentity(playerIdentity(number))
        .mutation(decklists.submitMyDecklist, {
          ...args,
          expectedRevision: 0,
          maindeck: [{ name: "Mountain", quantity: 40 }],
          sideboard: [],
        });
    }
    await advance();
    await advance();
    const link = async () => {
      const seen = await view(1);
      if (seen.kind !== "match") throw new Error("Expected a match");
      return seen.opponent?.decklist;
    };
    const deckCheck = async () => {
      const round = await owner.query(rounds.getCurrentRound, args);
      const [{ match, players }] = await owner.query(rounds.listRoundPairings, {
        roundId: round!._id,
      });
      const check = await owner.query(decklists.getTableDeckCheck, {
        matchId: match._id,
        roundId: round!._id,
        tableNumber: match.tableNumber!,
        registrationIds: players.map((row) => row.playerId),
      });
      return {
        outdated: check!.outdated,
        lists: check!.players.filter(({ list }) => list).length,
      };
    };
    const current = { outdated: false, lists: 2 };
    expect(await link()).toBeDefined();
    expect(await deckCheck()).toEqual(current);
    await playOutCurrentRound(t, args.tournamentId);
    await advance();
    expect(await link()).toBeDefined();
    expect(await deckCheck()).toEqual(current);
    await playOutCurrentRound(t, args.tournamentId);
    await draftAndPair();
    expect(await link()).toBeUndefined();
    expect(await deckCheck()).toEqual({ outdated: true, lists: 0 });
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

test("staff see a seated player's real name beside the username their pod sees", async () => {
  const { t, advance, ids, seats, view } = await draftEvent(8);
  await t.withIdentity(playerIdentity(1)).mutation(api.users.savePlayerNames, {
    username: "Nightfall",
    firstName: "Jane",
    lastName: "Doe",
    listedAs: "username",
  });
  await advance();
  const mine = (await seats()).find((seat) => seat.registrationId === ids[0])!;
  expect(mine.playerName).toBe("Jane Doe (Nightfall)");
  const pod = await view(2);
  if (pod.kind !== "draft") throw new Error("Expected a draft seat");
  expect(pod.draft.seats[mine.seatNumber - 1].name).toBe("Nightfall");
});
