import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  cancelRegistrationAsPlayer,
  organizerDrop,
  organizerIdentity,
  playerIdentity,
  rawSeed,
  reviewAndDrop,
  seedOrganizer,
  wholeDay,
  tournamentState,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

const { lifecycle, registrations, rounds } = api.tournaments;

const today = {
  opensAt: Date.parse("2027-03-07T00:00Z"),
  closesAt: Date.parse("2027-03-08T00:00Z") - 1,
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.parse("2027-03-07T15:30Z"));
});
afterEach(() => {
  vi.useRealTimers();
});

async function setup(
  options: {
    playerCapacity?: number;
    // A set start time instead of on demand.
    startDate?: number;
    // On-demand hours, today's whole day unless given.
    hours?: { opensAt: number; closesAt: number };
    timeZone?: string;
    playerMeeting?: boolean;
    draft?: boolean;
    publish?: boolean;
    isTestEvent?: boolean;
    // Off unless given, so a session starts as soon as it is created.
    checkIn?: boolean;
    repeats?: boolean;
  } = {},
) {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const owner = t.withIdentity(organizerIdentity);
  const tournamentId = await owner.mutation(
    lifecycle.createTournamentWithPhases,
    {
      organizationId,
      name: "Pod",
      isTestEvent: options.isTestEvent,
      ...(options.startDate === undefined
        ? { onDemand: options.hours ?? today, repeats: options.repeats }
        : { startDate: options.startDate }),
      timeZone: options.timeZone,
      playerCapacity: options.playerCapacity ?? 4,
      format: options.draft ? "draft" : "standard",
      phases: [
        {
          phaseOrder: 1,
          phaseRoundMode: "dynamic",
          playerMeeting: options.playerMeeting,
        },
      ],
    },
  );
  const event = { tournamentId };
  if (
    !options.checkIn &&
    options.startDate === undefined &&
    !options.isTestEvent
  )
    await owner.mutation(registrations.setCheckInEnabled, {
      ...event,
      enabled: false,
    });
  if (options.publish !== false)
    await owner.mutation(lifecycle.publishTournament, event);
  // Runs the work due now without reaching the event's last start.
  const settle = async () => {
    for (let i = 0; i < 30; i++) {
      vi.advanceTimersByTime(1);
      await t.finishInProgressScheduledFunctions();
    }
  };
  async function join(...players: number[]) {
    const ids: Id<"tournamentRegistrations">[] = [];
    for (const n of players)
      ids.push(
        await t
          .withIdentity(playerIdentity(n))
          .mutation(registrations.registerSelf, event),
      );
    await settle();
    return ids;
  }
  const read = async () =>
    (await t.run((ctx) => tournamentState(ctx, tournamentId)))!;
  // The sessions created from the line, oldest first.
  const sessions = async () => {
    const { seriesId } = await read();
    return await t.run(async (ctx) => {
      const rows = await ctx.db
        .query("tournaments")
        .withIndex("by_seriesId", (q) => q.eq("seriesId", seriesId))
        .take(100);
      return await Promise.all(
        rows
          .filter((row) => row._id !== tournamentId)
          .map(async (row) => (await tournamentState(ctx, row._id))!),
      );
    });
  };
  // Who holds a seat or a place in an event, by player number, front first.
  const field = async (id: Id<"tournaments"> = tournamentId) =>
    (
      await t.run((ctx) =>
        ctx.db
          .query("tournamentRegistrations")
          .withIndex("by_tournamentId_and_entryStatus_and_confirmedAt", (q) =>
            q.eq("tournamentId", id).eq("entryStatus", "confirmed"),
          )
          .take(100),
      )
    ).map((row) => Number(row.playerName!.replace(/\D/g, "")));
  const checkIn = async (id: Id<"tournaments">, ...players: number[]) => {
    for (const n of players)
      await t
        .withIdentity(playerIdentity(n))
        .mutation(api.tournaments.player.checkInSelf, { tournamentId: id });
    await settle();
  };
  const leave = async (id: Id<"tournaments">, n: number) => {
    await cancelRegistrationAsPlayer(t.withIdentity(playerIdentity(n)), id);
    await settle();
  };
  // Runs everything due within this long.
  const wait = async (ms: number) => {
    vi.advanceTimersByTime(ms);
    await settle();
  };
  return {
    sessions,
    field,
    checkIn,
    leave,
    wait,
    t,
    owner,
    organizationId,
    tournamentId,
    event,
    settle,
    join,
    read,
  };
}

const MINUTE = 60_000;

describe("the line", () => {
  test("lists its players in the order they will be seated", async () => {
    const { owner, event, join, leave } = await setup();
    await join(1, 2, 3);
    // Rejoining goes to the back with the same entry.
    await leave(event.tournamentId, 1);
    await join(1);
    const { page } = await owner.query(registrations.listRegistrationPage, {
      ...event,
      filter: "confirmed",
      paginationOpts: { numItems: 10, cursor: null },
    });
    expect(
      page.map((row) =>
        Number(row.registration.playerName!.replace(/\D/g, "")),
      ),
    ).toEqual([2, 3, 1]);
  });

  test("gives its players a session once enough are waiting, and keeps the rest", async () => {
    const { t, tournamentId, join, read, field, sessions } = await setup({
      repeats: true,
    });
    await join(1, 2, 3);
    expect(await read()).toMatchObject({
      lifecycle: "upcoming",
      startDate: today.closesAt,
      confirmedRegistrationCount: 3,
    });
    expect(await sessions()).toEqual([]);
    const before = Date.now();
    await join(4, 5);
    const [session, ...others] = await sessions();
    expect(others).toEqual([]);
    expect(session).toMatchObject({
      name: "Pod #1",
      lifecycle: "in_progress",
      registration: "closed",
      confirmedRegistrationCount: 4,
      playerCapacity: 4,
    });
    expect(session.onDemand).toBeUndefined();
    expect(session.formingFrom).toBeUndefined();
    expect(session.startDate).toBeGreaterThanOrEqual(before);
    expect(await field(session._id)).toEqual([1, 2, 3, 4]);
    expect(await field()).toEqual([5]);
    expect(await read()).toMatchObject({
      lifecycle: "upcoming",
      confirmedRegistrationCount: 1,
    });
    const { dates, audit } = await t.run(async (ctx) => ({
      dates: (
        await ctx.db
          .query("tournamentRegistrations")
          .withIndex("by_tournamentId_and_tournamentStartDate", (q) =>
            q.eq("tournamentId", session._id),
          )
          .take(10)
      ).map((row) => row.tournamentStartDate),
      audit: await ctx.db.query("tournamentAuditEvents").take(100),
    }));
    expect(dates).toEqual(Array(4).fill(session.startDate));
    const logged = (id: Id<"tournaments">, type: string) =>
      audit.filter((row) => row.tournamentId === id && row.event.type === type);
    expect(logged(tournamentId, "session_created")).toMatchObject([
      { actorRole: "system", event: { playerCount: 4 } },
    ]);
    expect(logged(session._id, "player_seated")).toHaveLength(4);
    expect(logged(session._id, "tournament_started")).toMatchObject([
      { actorRole: "system", actorName: null, event: { playerCount: 4 } },
    ]);
  });

  test("seats everyone who joins at once, in order", async () => {
    const { t, event, settle, sessions, field } = await setup({
      playerCapacity: 8,
      repeats: true,
    });
    await Promise.all(
      Array.from({ length: 26 }, (_, n) =>
        t
          .withIdentity(playerIdentity(n + 1))
          .mutation(registrations.registerSelf, event),
      ),
    );
    await settle();
    const made = await sessions();
    expect(made.map((row) => row.name)).toEqual(["Pod #1", "Pod #2", "Pod #3"]);
    const seated = [];
    for (const { _id } of made) seated.push(...(await field(_id)));
    seated.push(...(await field()));
    expect(seated).toEqual(Array.from({ length: 26 }, (_, n) => n + 1));
  });

  test("fills a new session only when one isn't forming, unless it keeps running", async () => {
    for (const repeats of [false, true]) {
      const { join, sessions, field } = await setup({
        playerCapacity: 2,
        checkIn: true,
        repeats,
      });
      await join(1, 2, 3, 4);
      expect(await sessions()).toHaveLength(repeats ? 2 : 1);
      expect(await field()).toEqual(repeats ? [] : [3, 4]);
    }
  });

  test("closes once its session starts when it doesn't keep running", async () => {
    const { join, read, sessions } = await setup({ playerCapacity: 2 });
    await join(1, 2);
    expect((await sessions())[0].lifecycle).toBe("in_progress");
    expect((await read()).lifecycle).toBe("cancelled");
  });

  test("never plays itself", async () => {
    const { t, owner, event, join } = await setup({ playerMeeting: true });
    await join(1, 2);
    const board = await owner.query(rounds.getPairingsBoard, event);
    expect(board?.nextStep).toMatchObject({
      kind: "startTournament",
      ready: false,
      reason: expect.stringContaining("wait in line"),
    });
    await expect(owner.mutation(rounds.startTournament, event)).rejects.toThrow(
      "wait in line",
    );
    const phase = await t.run((ctx) =>
      ctx.db.query("tournamentPhases").first(),
    );
    await expect(
      owner.mutation(api.tournaments.playerMeeting.startPlayerMeeting, {
        phaseId: phase!._id,
      }),
    ).rejects.toThrow("wait in line");
  });

  test("an application has no place until it is approved", async () => {
    const { owner, event, join, settle, sessions, field } = await setup({
      playerCapacity: 2,
      repeats: true,
    });
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      registrationRequiresApproval: true,
    });
    const [first, second, third] = await join(1, 2, 3);
    expect(await sessions()).toEqual([]);
    // The approval is what puts a player in line, so its order decides.
    for (const registrationId of [third, first, second]) {
      await owner.mutation(registrations.approveRegistration, {
        registrationId,
      });
      await settle();
    }
    expect(await field((await sessions())[0]._id)).toEqual([3, 1]);
    expect(await field()).toEqual([2]);
  });

  test("passes over an entry without a name, which keeps its place", async () => {
    const { owner, event, join, settle, sessions, read } = await setup({
      playerCapacity: 2,
      repeats: true,
    });
    const registrationId = await owner.mutation(registrations.enrollPlayer, {
      ...event,
      email: "guest@example.test",
    });
    await join(1);
    expect(await sessions()).toEqual([]);
    await join(2);
    expect(await sessions()).toHaveLength(1);
    expect((await read()).confirmedRegistrationCount).toBe(1);
    await join(3);
    await owner.mutation(registrations.continueAsGuest, {
      registrationId,
      displayName: "Walk In",
    });
    await settle();
    expect(await sessions()).toHaveLength(2);
  });

  test("an organizer can create a session early, with at least two players", async () => {
    const { t, owner, event, join, settle, sessions, field } = await setup({
      checkIn: true,
      repeats: true,
    });
    const create = () => owner.mutation(api.series.createSession, event);
    await join(1);
    await expect(create()).rejects.toThrow("At least two players");
    await join(2);
    const sessionId = await create();
    await settle();
    expect(await field(sessionId)).toEqual([1, 2]);
    await expect(
      t
        .withIdentity(playerIdentity(1))
        .mutation(api.series.createSession, event),
    ).rejects.toThrow();
    // The next player in line takes an empty seat before any new session.
    await join(3);
    expect(await sessions()).toHaveLength(1);
    expect(await field(sessionId)).toEqual([1, 2, 3]);
  });

  test("lowering the session size fills one", async () => {
    const { owner, event, join, settle, sessions } = await setup();
    await join(1, 2);
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      playerCapacity: 2,
    });
    await settle();
    expect(await sessions()).toMatchObject([{ lifecycle: "in_progress" }]);
    const { owner: other, organizationId } = await setup();
    await expect(
      other.mutation(lifecycle.createTournamentWithPhases, {
        organizationId,
        name: "Too big",
        onDemand: today,
        playerCapacity: 65,
        format: "standard",
        phases: [{ phaseOrder: 1, phaseRoundMode: "dynamic" }],
      }),
    ).rejects.toThrow("at most 64");
  });

  test("takes no automatic waitlist", async () => {
    const { owner, event } = await setup();
    await expect(
      owner.mutation(lifecycle.updateTournamentSetup, {
        ...event,
        automaticWaitlist: true,
      }),
    ).rejects.toThrow("already wait in line");
  });
});

describe("checking in", () => {
  const twoSeats = () =>
    setup({ playerCapacity: 2, checkIn: true, repeats: true });

  test("a session starts once every player has checked in", async () => {
    const { t, join, checkIn, sessions } = await twoSeats();
    await join(1, 2, 3);
    const [{ _id }] = await sessions();
    await checkIn(_id, 1);
    expect((await sessions())[0].lifecycle).toBe("upcoming");
    await checkIn(_id, 1, 2);
    expect((await sessions())[0].lifecycle).toBe("in_progress");
    const audit = await t.run((ctx) =>
      ctx.db.query("tournamentAuditEvents").take(100),
    );
    // Checking in twice changes nothing.
    expect(
      audit.filter((row) => row.event.type === "attendance_changed"),
    ).toMatchObject([{ actorRole: "player" }, { actorRole: "player" }]);
  });

  test("checking in faster gains nothing: a seat is its player's until time runs out", async () => {
    const { t, event, join, checkIn, sessions, field, wait, read } =
      await twoSeats();
    await join(1, 2, 3);
    const [{ _id }] = await sessions();
    await expect(checkIn(_id, 3)).rejects.toThrow("no longer have a seat");
    await expect(
      t
        .withIdentity(playerIdentity(3))
        .mutation(api.tournaments.player.checkInSelf, event),
    ).rejects.toThrow("once they have a seat");
    await checkIn(_id, 1);
    await wait(4 * MINUTE);
    expect(await field(_id)).toEqual([1, 2]);
    await wait(MINUTE);
    // Player 2 missed it, so the front of the line takes the seat, with five
    // minutes of their own.
    expect(await field(_id)).toEqual([1, 3]);
    expect(await field()).toEqual([]);
    expect(await read()).toMatchObject({ confirmedRegistrationCount: 0 });
    await wait(4 * MINUTE);
    expect(await field(_id)).toEqual([1, 3]);
    await checkIn(_id, 3);
    expect((await sessions())[0]).toMatchObject({
      lifecycle: "in_progress",
      confirmedRegistrationCount: 2,
    });
  });

  test("a player's seat is the same from the line's page, the session's and their alerts", async () => {
    const { t, event, join, checkIn, sessions, wait } = await twoSeats();
    const seat = (n: number, tournamentId = event.tournamentId) =>
      t
        .withIdentity(playerIdentity(n))
        .query(api.tournaments.player.getMySeat, { tournamentId });
    const alert = async (n: number) => {
      const found = await t
        .withIdentity(playerIdentity(n))
        .query(api.tournaments.player.getMyAlerts, {});
      return found.map((row) => ("checkIn" in row ? row.checkIn : undefined));
    };
    await join(1);
    expect(await seat(1)).toBeNull();
    expect(await alert(1)).toEqual([undefined]);
    await join(2, 3);
    const [{ _id, name, publicCode }] = await sessions();
    const mine = await seat(1);
    const by = mine!.checkIn!.by!;
    expect(by - Date.now()).toBeGreaterThan(4 * MINUTE);
    expect(by - Date.now()).toBeLessThanOrEqual(5 * MINUTE);
    expect(mine).toEqual({
      tournamentId: _id,
      publicCode,
      name,
      lifecycle: "upcoming",
      checkIn: { by, done: false, waitingFor: 2 },
    });
    expect(await seat(1, _id)).toEqual(mine);
    expect(await alert(1)).toEqual([{ tournamentId: _id, by }]);
    // Still in line, and not signed in.
    expect(await seat(3)).toBeNull();
    expect(await alert(3)).toEqual([undefined]);
    expect(await t.query(api.tournaments.player.getMySeat, event)).toBeNull();

    await checkIn(_id, 1);
    expect((await seat(1))!.checkIn).toEqual({ done: true, waitingFor: 1 });
    expect(await alert(1)).toEqual([undefined]);
    await wait(5 * MINUTE);
    // Player 3 has the seat player 2 missed.
    expect(await seat(2)).toBeNull();
    expect((await seat(3))!.checkIn).toMatchObject({ done: false });
    await checkIn(_id, 3);
    expect(await seat(1)).toMatchObject({
      lifecycle: "in_progress",
      checkIn: null,
    });
    // Once it plays, its own page shows an ordinary event.
    expect(await seat(1, _id)).toBeNull();
    await reviewAndDrop(t.withIdentity(playerIdentity(1)), _id);
    expect(await seat(1)).toBeNull();
  });

  test("the organizer sees its sessions by state", async () => {
    const { owner, event, join, checkIn, sessions } = await twoSeats();
    // What its settings need to offer the time to check in.
    expect(
      await owner.query(lifecycle.getTournamentSetup, event),
    ).toMatchObject({
      tournament: { checkInEnabled: true, checkInMinutes: 5 },
    });
    await join(1, 2, 3, 4);
    const [first, second] = await sessions();
    await checkIn(first._id, 1, 2);
    const view = await owner.query(api.series.forTournament, {
      tournamentId: first._id,
    });
    expect(view).toMatchObject({
      line: { _id: event.tournamentId, lifecycle: "upcoming" },
      upcoming: [{ _id: second._id, formingFrom: event.tournamentId }],
      playing: [{ _id: first._id, lifecycle: "in_progress" }],
    });
  });

  test("a player who misses it can rejoin, even for the seat they lost", async () => {
    const { t, join, checkIn, sessions, field, wait } = await twoSeats();
    const [, second] = await join(1, 2);
    const [{ _id }] = await sessions();
    await checkIn(_id, 1);
    await wait(5 * MINUTE);
    expect(await field(_id)).toEqual([1]);
    expect(
      await t.run((ctx) => ctx.db.get("tournamentRegistrations", second)),
    ).toMatchObject({ entryStatus: "cancelled" });
    expect(await join(2)).toEqual([second]);
    expect(await field(_id)).toEqual([1, 2]);
    expect(await sessions()).toHaveLength(1);
    await checkIn(_id, 2);
    expect((await sessions())[0].lifecycle).toBe("in_progress");
  });

  test("a missed check-in is explained until the player enters again", async () => {
    const { t, event, join, checkIn, sessions, leave, wait } = await twoSeats();
    const missed = (n: number, tournamentId = event.tournamentId) =>
      t
        .withIdentity(playerIdentity(n))
        .query(api.tournaments.player.getMissedCheckIn, { tournamentId });
    await join(1, 2, 3);
    const [{ _id, name }] = await sessions();
    await checkIn(_id, 1);
    expect(await missed(2)).toBeNull();
    await wait(5 * MINUTE);
    // On either page they could have been watching, and to nobody else.
    const seat = { session: name, held: false };
    expect(await missed(2)).toEqual(seat);
    expect(await missed(2, _id)).toEqual(seat);
    expect(await missed(1)).toBeNull();
    expect(await missed(3)).toBeNull();
    expect(
      await t.query(api.tournaments.player.getMissedCheckIn, event),
    ).toBeNull();
    await join(2);
    expect(await missed(2)).toBeNull();
    // Leaving is their own choice, so it needs no explanation.
    await leave(event.tournamentId, 2);
    expect(await missed(2)).toBeNull();
  });

  test("a check-in as time runs out keeps the seat if it lands first", async () => {
    const { t, join, checkIn, sessions, field, wait } = await twoSeats();
    await join(1, 2, 3);
    const [{ _id }] = await sessions();
    await checkIn(_id, 1);
    vi.setSystemTime(Date.now() + 5 * MINUTE);
    await t
      .withIdentity(playerIdentity(2))
      .mutation(api.tournaments.player.checkInSelf, { tournamentId: _id });
    await wait(MINUTE);
    expect(await field(_id)).toEqual([1, 2]);
    expect((await sessions())[0].lifecycle).toBe("in_progress");
  });

  test("staff can check a player in, undo it, or skip them", async () => {
    const { t, owner, join, sessions, field, settle, wait } = await twoSeats();
    const [first] = await join(1, 2, 3);
    const [{ _id }] = await sessions();
    const entry = async () =>
      (await t.run((ctx) => ctx.db.get("tournamentRegistrations", first)))!;
    const decide = async (decision: { kind: "checked_in" } | null) =>
      owner.mutation(registrations.setAttendance, {
        tournamentId: _id,
        registrationId: first,
        expectedRevision: (await entry()).attendanceRevision!,
        decision,
      });
    await wait(3 * MINUTE);
    await decide({ kind: "checked_in" });
    await wait(MINUTE);
    await decide(null);
    // Undoing it gives the player their full time again.
    expect((await entry()).checkInBy).toBeGreaterThan(Date.now() + 4 * MINUTE);
    // Removing a player gives their seat to the next in line.
    await organizerDrop(owner, first);
    await settle();
    expect(await field(_id)).toEqual([2, 3]);
  });

  test("a private session still opens for a player who lost their seat in it", async () => {
    const { t, owner, event, join, checkIn, sessions, wait } = await twoSeats();
    await join(1, 2, 3);
    await owner.mutation(lifecycle.updateTournamentVisibility, {
      ...event,
      visibility: "private",
    });
    const [{ _id, publicCode }] = await sessions();
    await t.run((ctx) =>
      ctx.db.patch("tournaments", _id, { visibility: "private" }),
    );
    const page = (n: number) =>
      t
        .withIdentity(playerIdentity(n))
        .query(lifecycle.getPublicTournament, { publicCode });
    await wait(5 * MINUTE);
    expect(await page(2)).not.toBeNull();
    expect(await page(4)).toBeNull();
    await join(1);
    await checkIn(_id, 3, 1);
    expect((await sessions())[0].lifecycle).toBe("in_progress");
    expect(await page(2)).not.toBeNull();
  });

  test("a session's registration stays closed once its line has", async () => {
    const { owner, event, join, sessions } = await twoSeats();
    await join(1, 2);
    const [{ _id }] = await sessions();
    await owner.mutation(lifecycle.cancelTournament, event);
    await expect(
      owner.mutation(lifecycle.setRegistration, {
        tournamentId: _id,
        registration: "open",
      }),
    ).rejects.toThrow("players come from the line");
  });

  test("turning it on or off for a session already forming applies at once", async () => {
    const { owner, event, join, sessions, field, settle, wait } = await setup({
      checkIn: true,
      repeats: true,
    });
    await owner.mutation(registrations.setCheckInEnabled, {
      ...event,
      enabled: false,
    });
    await join(1, 2);
    const tournamentId = await owner.mutation(api.series.createSession, event);
    const turn = async (enabled: boolean) => {
      await owner.mutation(registrations.setCheckInEnabled, {
        tournamentId,
        enabled,
      });
      await settle();
    };
    await turn(true);
    await wait(4 * MINUTE);
    expect(await field(tournamentId)).toEqual([1, 2]);
    await turn(false);
    await wait(2 * MINUTE);
    expect(await field(tournamentId)).toEqual([1, 2]);
    // Their old deadline has passed. Turning it back on gives them a new one.
    await turn(true);
    await wait(4 * MINUTE);
    expect(await field(tournamentId)).toEqual([1, 2]);
    await turn(false);
    await join(3, 4);
    expect(await sessions()).toMatchObject([{ lifecycle: "in_progress" }]);
  });

  test("its length is the organizer's", async () => {
    const { owner, event, join, sessions, field, wait } = await twoSeats();
    const set = (checkInMinutes: number) =>
      owner.mutation(lifecycle.updateTournamentSetup, {
        ...event,
        checkInMinutes,
      });
    for (const minutes of [0, 61, 2.5])
      await expect(set(minutes)).rejects.toThrow("1 to 60 minutes");
    await set(10);
    await join(1, 2);
    const [{ _id }] = await sessions();
    await wait(9 * MINUTE);
    expect(await field(_id)).toEqual([1, 2]);
    await wait(MINUTE);
    expect(await field(_id)).toEqual([]);
  });

  test("a player who leaves gives the seat to the next in line", async () => {
    const { join, leave, sessions, field } = await twoSeats();
    await join(1, 2, 3);
    const [{ _id }] = await sessions();
    await leave(_id, 1);
    expect(await field(_id)).toEqual([2, 3]);
    await join(1);
    expect(await field()).toEqual([1]);
  });

  test("staff add players to the line, not to a session", async () => {
    const { owner, join, sessions } = await twoSeats();
    await join(1, 2);
    const [{ _id }] = await sessions();
    await expect(
      owner.mutation(registrations.addGuest, {
        tournamentId: _id,
        displayName: "Walk In",
      }),
    ).rejects.toThrow("takes its players from the line");
    await expect(
      owner.mutation(lifecycle.setRegistration, {
        tournamentId: _id,
        registration: "open",
      }),
    ).rejects.toThrow("players come from the line");
  });

  test("a player meeting leaves the start to the organizer and fixes who is in", async () => {
    const { t, owner, join, checkIn, leave, sessions, field } = await setup({
      playerCapacity: 3,
      playerMeeting: true,
      checkIn: true,
      repeats: true,
    });
    await join(1, 2, 3, 4);
    const [{ _id }] = await sessions();
    await checkIn(_id, 1, 2, 3);
    expect((await sessions())[0].lifecycle).toBe("upcoming");
    const phase = await t.run((ctx) =>
      ctx.db
        .query("tournamentPhases")
        .withIndex("by_tournamentId_and_phaseOrder", (q) =>
          q.eq("tournamentId", _id),
        )
        .first(),
    );
    await owner.mutation(api.tournaments.playerMeeting.startPlayerMeeting, {
      phaseId: phase!._id,
    });
    await leave(_id, 1);
    expect(await field(_id)).toEqual([2, 3]);
    await owner.mutation(rounds.startTournament, { tournamentId: _id });
    expect((await sessions())[0].lifecycle).toBe("in_progress");
  });

  test("a suspension stops the clock, and lifting it gives the full time again", async () => {
    const { t, organizationId, join, sessions, field, wait, settle } =
      await twoSeats();
    await join(1, 2, 3);
    const [{ _id }] = await sessions();
    const review = (reason?: string) =>
      t.mutation(
        reason
          ? internal.organizationReviews.suspend
          : internal.organizationReviews.reinstate,
        {
          organizationId,
          reviewer: "Reviewer",
          ...(reason && { reason }),
        } as never,
      );
    const deadline = async () =>
      (await t
        .withIdentity(playerIdentity(1))
        .query(api.tournaments.player.getMySeat, { tournamentId: _id }))!
        .checkIn!.by;
    await wait(3 * MINUTE);
    expect(await deadline()).toBeGreaterThan(Date.now());
    await review("Checking");
    expect(await deadline()).toBeUndefined();
    await wait(30 * MINUTE);
    expect(await field(_id)).toEqual([1, 2]);
    await review();
    await settle();
    await wait(4 * MINUTE);
    expect(await field(_id)).toEqual([1, 2]);
    await wait(MINUTE);
    expect(await field(_id)).toEqual([3]);
  });
});

test("a player's decklist and answers go with them, and the decklist comes back", async () => {
  const { t, owner, event, join, leave, sessions } = await setup({
    playerCapacity: 2,
    checkIn: true,
    repeats: true,
    publish: false,
  });
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    decklistRequired: true,
    enforceDecklistLegality: false,
    registrationFields: {
      expected: null,
      next: { publisher: "optional", eligibility: "off" },
    },
  });
  await owner.mutation(lifecycle.publishTournament, event);
  const player = t.withIdentity(playerIdentity(1));
  await player.mutation(registrations.registerSelf, {
    ...event,
    answers: { publisherId: "SYN-123" },
  });
  const submit = (tournamentId: Id<"tournaments">, expectedRevision: number) =>
    player.mutation(api.tournaments.decklists.submitMyDecklist, {
      tournamentId,
      deckName: "Burn",
      expectedRevision,
      maindeck: [{ name: "Mountain", quantity: 60 }],
      sideboard: [],
      rawText: "60 Mountain",
    });
  await submit(event.tournamentId, 0);
  const owners = () =>
    t.run(async (ctx) =>
      [
        await ctx.db.query("tournamentDecklists").take(5),
        await ctx.db.query("registrationAnswers").take(5),
      ].map((rows) => rows.map((row) => row.tournamentId)),
    );
  expect(await owners()).toEqual([[event.tournamentId], [event.tournamentId]]);
  await join(2);
  const [{ _id }] = await sessions();
  expect(await owners()).toEqual([[_id], [_id]]);
  // They can still change the list from their seat.
  const own = await player.query(api.tournaments.decklists.getMyDecklist, {
    tournamentId: _id,
    now: Date.now(),
  });
  expect(own).toMatchObject({
    submissionOpen: true,
    decklist: { deckName: "Burn" },
  });
  await submit(_id, own!.revision);
  await leave(_id, 1);
  // Leaving any event deletes the answers, and joining again asks for them.
  expect(await owners()).toEqual([[event.tournamentId], []]);
});

describe("playing again", () => {
  test("a player can rejoin once they drop, while their session plays on", async () => {
    const { t, join, sessions, field } = await setup({
      playerCapacity: 2,
      repeats: true,
    });
    await join(1, 2);
    const [{ _id }] = await sessions();
    await expect(join(1)).rejects.toThrow("still in Pod #1");
    await reviewAndDrop(t.withIdentity(playerIdentity(1)), _id);
    await join(1, 3);
    const [first, second] = await sessions();
    expect(first.lifecycle).toBe("in_progress");
    expect(await field(second._id)).toEqual([1, 3]);
  });

  test("a reinstated player keeps their place but gets no second seat", async () => {
    const { t, owner, join, sessions, field } = await setup({
      playerCapacity: 2,
      repeats: true,
    });
    const [first] = await join(1, 2);
    await organizerDrop(owner, first);
    await join(1);
    await t.run(async (ctx) => {
      await ctx.db.patch("tournamentRegistrations", first, {
        participationStatus: "active",
      });
    });
    await join(3);
    expect(await sessions()).toHaveLength(1);
    await join(4);
    expect(await field((await sessions())[1]._id)).toEqual([3, 4]);
    expect(await field()).toEqual([1]);
  });

  test("a player passed over is seated as soon as they stop playing elsewhere", async () => {
    const { t, owner, join, sessions, field, settle } = await setup({
      playerCapacity: 2,
      repeats: true,
    });
    const [first] = await join(1, 2);
    await organizerDrop(owner, first);
    await join(1);
    await t.run(async (ctx) => {
      await ctx.db.patch("tournamentRegistrations", first, {
        participationStatus: "active",
      });
    });
    await join(3);
    expect(await sessions()).toHaveLength(1);
    await organizerDrop(owner, first);
    await settle();
    expect(await field((await sessions())[1]._id)).toEqual([1, 3]);
  });

  test("a private line lets its own players back in without the invite", async () => {
    const { t, owner, event, join, read, sessions, field } = await setup({
      playerCapacity: 2,
      repeats: true,
    });
    const [, second] = await join(1, 2);
    await owner.mutation(lifecycle.updateTournamentVisibility, {
      ...event,
      visibility: "private",
    });
    const [{ _id }] = await sessions();
    await reviewAndDrop(t.withIdentity(playerIdentity(1)), _id);
    // The apps offer to join only what the server says they may.
    const { publicCode } = await read();
    const page = (n: number) =>
      t
        .withIdentity(playerIdentity(n))
        .query(lifecycle.getPublicTournament, { publicCode });
    expect((await page(1))!.joinAccess.invited).toBe(true);
    await join(1);
    expect(await field()).toEqual([1]);
    expect(await page(3)).toBeNull();
    await expect(join(3)).rejects.toThrow("not open for registration");
    // Nor does their session ending shut them out.
    await t.run(async (ctx) => {
      await ctx.db.patch("tournaments", _id, { lifecycle: "completed" });
      await ctx.db.patch("tournamentRegistrations", second, {
        tournamentEnded: true,
      });
    });
    expect((await page(2))!.joinAccess.invited).toBe(true);
    await join(2);
    expect(await sessions()).toHaveLength(2);
  });
});

describe("the last start", () => {
  test("a session created just before it still gets its time and its replacement", async () => {
    const { join, checkIn, sessions, field, read, wait } = await setup({
      playerCapacity: 2,
      checkIn: true,
      repeats: true,
    });
    vi.setSystemTime(today.closesAt - MINUTE);
    await join(1, 2, 3, 4, 5);
    const [first, second] = await sessions();
    await checkIn(first._id, 1);
    await checkIn(second._id, 3, 4);
    await wait(2 * MINUTE);
    expect(Date.now()).toBeGreaterThan(today.closesAt);
    expect((await read()).lifecycle).toBe("upcoming");
    expect(await field(first._id)).toEqual([1, 2]);
    await wait(4 * MINUTE);
    expect(await field(first._id)).toEqual([1, 5]);
    expect((await read()).lifecycle).toBe("upcoming");
    await checkIn(first._id, 5);
    expect((await sessions()).map((row) => row.lifecycle)).toEqual([
      "in_progress",
      "in_progress",
    ]);
    expect((await read()).lifecycle).toBe("cancelled");
  });

  test("lets go of everyone waiting once no session needs them", async () => {
    const { t, join, read, sessions, wait } = await setup();
    await join(1, 2, 3);
    await wait(today.closesAt + 1000 - Date.now());
    expect((await read()).lifecycle).toBe("cancelled");
    expect(await sessions()).toEqual([]);
    const audit = await t.run(async (ctx) =>
      (await ctx.db.query("tournamentAuditEvents").take(50)).filter(
        (row) => row.event.type === "tournament_cancelled",
      ),
    );
    expect(audit).toMatchObject([{ actorRole: "system" }]);
  });
});

test("an import that fills several seats starts one session", async () => {
  const { owner, event, join, settle, sessions } = await setup();
  await join(1);
  const csv = "name,email\r\nAda,\r\nBo,\r\nCy,";
  const { token } = await owner.query(api.tournaments.entrantImport.preview, {
    ...event,
    csv,
  });
  await owner.mutation(api.tournaments.entrantImport.confirm, {
    ...event,
    csv,
    token,
  });
  await settle();
  expect(await sessions()).toMatchObject([
    { lifecycle: "in_progress", confirmedRegistrationCount: 4 },
  ]);
});

test("a full event with a start date still waits for the organizer", async () => {
  const startDate = Date.parse("2027-03-08T15:30Z");
  const { join, read } = await setup({ startDate });
  await join(1, 2, 3, 4);
  expect(await read()).toMatchObject({ lifecycle: "upcoming", startDate });
});

test("a draft session seats its pods when it fills, and undoing that hands it over", async () => {
  const { t, owner, join, sessions, settle } = await setup({
    playerCapacity: 2,
    draft: true,
    repeats: true,
  });
  await join(1, 2);
  const [seated] = await sessions();
  expect(seated).toMatchObject({
    lifecycle: "in_progress",
    registration: "closed",
  });
  const event = { tournamentId: seated._id };
  const audit = await t.run(async (ctx) =>
    (await ctx.db.query("tournamentAuditEvents").take(50)).filter(
      (row) => row.event.type === "draft_started",
    ),
  );
  expect(audit).toMatchObject([
    { actorRole: "system", event: { playerCount: 2, podCount: 1 } },
  ]);
  const board = await owner.query(rounds.getPairingsBoard, event);
  await owner.mutation(api.tournaments.draft.undoDraft, {
    phaseId: board.phases[0].phase._id,
    expectedRevision: board.tournament.progressionRevision ?? 0,
  });
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    name: "Pod again",
  });
  // Nobody new comes in, and it never starts again by itself.
  await join(3);
  await settle();
  expect((await sessions())[0]).toMatchObject({
    lifecycle: "upcoming",
    registration: "closed",
    confirmedRegistrationCount: 2,
  });
});

test("an early start by the organizer dates the session, and a rewind never restarts it", async () => {
  const { owner, event, join, sessions, settle } = await setup({
    checkIn: true,
    repeats: true,
  });
  await join(1, 2);
  const tournamentId = await owner.mutation(api.series.createSession, event);
  await owner.mutation(registrations.setCheckInEnabled, {
    tournamentId,
    enabled: false,
  });
  await settle();
  await owner.mutation(rounds.startTournament, { tournamentId });
  await settle();
  const [{ startDate }] = await sessions();
  await owner.mutation(rounds.rewindLatestRound, { tournamentId });
  await join(3, 4);
  expect((await sessions())[0]).toMatchObject({
    lifecycle: "upcoming",
    startDate,
    confirmedRegistrationCount: 2,
  });
});

test("an event is on demand or scheduled from its creation", async () => {
  const waiting = await setup();
  const startDate = Date.parse("2027-03-08T15:30Z");
  await expect(
    waiting.owner.mutation(lifecycle.updateTournamentSetup, {
      ...waiting.event,
      startDate,
    }),
  ).rejects.toThrow("can't take a start time");
  const scheduled = await setup({ startDate, publish: false });
  await expect(
    scheduled.owner.mutation(lifecycle.updateTournamentSetup, {
      ...scheduled.event,
      onDemand: today,
    }),
  ).rejects.toThrow("can't go on demand");
  expect((await waiting.read()).onDemand).toEqual(today);
  expect((await scheduled.read()).startDate).toBe(startDate);

  const create = (start: { startDate?: number; onDemand?: typeof today }) =>
    waiting.owner.mutation(lifecycle.createTournamentWithPhases, {
      organizationId: waiting.organizationId,
      name: "Pod",
      ...start,
      playerCapacity: 8,
      format: "standard",
      phases: [{ phaseOrder: 1, phaseRoundMode: "dynamic" }],
    });
  for (const start of [{}, { startDate, onDemand: today }])
    await expect(create(start)).rejects.toThrow("Choose either");
});

test("an on-demand event takes no refund deadline", async () => {
  const { t, owner, event, tournamentId } = await setup();
  await rawSeed(t, "a fee requires a connected Stripe account", (ctx) =>
    ctx.db.patch("tournaments", tournamentId, { entryFeeCents: 1000 }),
  );
  await expect(
    owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      refundDeadline: Date.now(),
    }),
  ).rejects.toThrow("Remove the refund deadline");
});

test("a copy of a finished or running on-demand event waits for its own field", async () => {
  const { t, owner, tournamentId, event, join } = await setup({
    playerCapacity: 2,
  });
  await join(1, 2);
  const { revision, onDemand } = await owner.query(
    lifecycle.previewTournamentCopy,
    event,
  );
  expect(onDemand).toEqual(today);
  const args = {
    tournamentId,
    revision,
    decklistDeadline: null,
    registrationClosesAt: null,
    refundDeadline: null,
  };
  const wall = (date: string, opens: string, lastStart: string) => ({
    opensAt: `${date}T${opens}:00.000`,
    closesAt: `${date}T${lastStart}:00.000`,
  });
  const copyWith = (fields: {
    date?: string;
    hours?: ReturnType<typeof wall>;
  }) => owner.mutation(lifecycle.cloneTournament, { ...args, ...fields });
  await expect(copyWith({ date: "2027-03-08" })).rejects.toThrow(
    "when the copy opens",
  );
  await expect(
    copyWith({ hours: wall("2027-03-06", "10:00", "20:00") }),
  ).rejects.toThrow("last start has passed");
  // Later the same day is fine, and so are other hours.
  const copy = await copyWith({ hours: wall("2027-03-07", "18:00", "22:00") });
  const hours = {
    opensAt: Date.parse("2027-03-07T18:00Z"),
    closesAt: Date.parse("2027-03-07T22:00Z"),
  };
  expect(
    await t.run((ctx) => ctx.db.get("tournaments", copy.tournamentId)),
  ).toMatchObject({
    lifecycle: "setup",
    onDemand: hours,
    startDate: hours.closesAt,
    autoPublishPairings: true,
  });
});

test("a copy with unchanged hours keeps which repeated hour it opens in", async () => {
  // The second 1:30 AM as clocks go back, with the seconds a form can't show.
  const hours = {
    opensAt: Date.parse("2027-11-07T06:30:41.123Z"),
    closesAt: Date.parse("2027-11-08T01:00Z"),
  };
  const { t, owner, event } = await setup({
    timeZone: "America/New_York",
    hours,
  });
  const { revision } = await owner.query(
    lifecycle.previewTournamentCopy,
    event,
  );
  const copyAt = (opensAt: string) =>
    owner.mutation(lifecycle.cloneTournament, {
      ...event,
      revision,
      hours: { opensAt, closesAt: "2027-11-07T20:00:00.000" },
      decklistDeadline: null,
      registrationClosesAt: null,
      refundDeadline: null,
    });
  const { tournamentId } = await copyAt("2027-11-07T01:30:00.000");
  expect(
    (await t.run((ctx) => ctx.db.get("tournaments", tournamentId)))!.onDemand,
  ).toEqual(hours);
  await expect(copyAt("2027-11-07T01:45:00.000")).rejects.toThrow("repeated");
});

test("a waiting event is listed through the day of its last start", async () => {
  const { t, owner, organizationId } = await setup();
  const dated = await owner.mutation(lifecycle.createTournamentWithPhases, {
    organizationId,
    name: "Dated",
    startDate: Date.now() + 60_000,
    playerCapacity: 8,
    format: "standard",
    phases: [{ phaseOrder: 1, phaseRoundMode: "dynamic" }],
  });
  await owner.mutation(lifecycle.publishTournament, { tournamentId: dated });
  const listed = async (day: number) =>
    (
      await t.query(lifecycle.listPublic, {
        today: day,
        paginationOpts: { numItems: 10, cursor: null },
      })
    ).page.map((row) => row.name);
  expect(await listed(today.opensAt)).toEqual(["Dated", "Pod"]);
  expect(await listed(today.closesAt)).toEqual(["Pod"]);
  expect(await listed(today.closesAt + 1)).toEqual([]);
});

test("the on-demand list holds only events still waiting, named for their series", async () => {
  const { t, owner, organizationId, event, join, read } = await setup();
  await owner.mutation(api.series.setRepeats, { ...event, repeats: true });
  await owner.mutation(lifecycle.createTournamentWithPhases, {
    organizationId,
    name: "Dated",
    startDate: Date.now() + 60_000,
    playerCapacity: 8,
    format: "standard",
    phases: [{ phaseOrder: 1, phaseRoundMode: "dynamic" }],
  });
  const list = async (
    args: { from?: number; to?: number; city?: string } = {},
    day = today.opensAt,
  ) =>
    (
      await t.query(lifecycle.listPublicOnDemand, {
        ...args,
        today: day,
        paginationOpts: { numItems: 10, cursor: null },
      })
    ).page;
  const { seriesId } = await read();
  const { publicCode } = (await t.run((ctx) =>
    ctx.db.get("eventSeries", seriesId!),
  ))!;
  expect(await list()).toMatchObject([
    { name: "Pod", series: { publicCode, name: "Pod" } },
  ]);
  // The line stands for its sessions, however many it has filled.
  await join(1, 2, 3, 4);
  expect(await list()).toMatchObject([
    { name: "Pod", series: { publicCode, name: "Pod" } },
  ]);

  // Each viewer's day it touches finds it, and no other.
  const early = today.opensAt - 1;
  expect(await list({ to: early })).toHaveLength(0);
  expect(await list({ to: early }, early)).toHaveLength(0);
  expect(await list({ to: today.opensAt }, early)).toHaveLength(1);
  expect(await list({ from: today.closesAt })).toHaveLength(1);
  expect(await list({ from: today.closesAt + 1 })).toHaveLength(0);
  expect(await list({}, today.closesAt + 1)).toHaveLength(0);
  expect(await list({ city: "Boston" })).toHaveLength(0);
  // One that only invited players can enter is left out.
  await rawSeed(t, "make the line invitation only", (ctx) =>
    ctx.db.patch("tournaments", event.tournamentId, { inviteOnly: true }),
  );
  expect(await list()).toHaveLength(0);
});

test("a player's day filter finds an on-demand event that ends after it", async () => {
  const { t, tournamentId, join } = await setup();
  await join(1);
  // A viewer east of the event's zone: their day ends within the event's.
  const mine = async (to: number) =>
    (
      await t
        .withIdentity(playerIdentity(1))
        .query(registrations.listMyTournaments, {
          from: today.opensAt - 12 * 3_600_000,
          to,
          paginationOpts: { numItems: 10, cursor: null },
        })
    ).page.map((row) => row.tournament._id);
  expect(await mine(today.opensAt + 12 * 3_600_000 - 1)).toEqual([
    tournamentId,
  ]);
  expect(await mine(today.opensAt - 1)).toEqual([]);
});

test("a convention's page lists its on-demand events apart, to those who can open it", async () => {
  const { t, owner, organizationId, tournamentId, event } = await setup();
  const conventionId = await owner.mutation(
    api.conventions.lifecycle.createConvention,
    {
      organizationId,
      name: "Con",
      startDate: today.opensAt,
      endDate: today.closesAt,
      playerCapacity: 100,
    },
  );
  await owner.mutation(api.conventions.events.attachTournament, {
    conventionId,
    tournamentId,
  });
  const list = async (now = Date.now()) =>
    (
      await t.query(api.conventions.events.listPublicOnDemandEvents, {
        conventionId,
        now,
      })
    ).map((row) => row.name);
  expect(await list()).toEqual([]);
  await owner.mutation(api.conventions.lifecycle.publishConvention, {
    conventionId,
  });
  expect(await list()).toEqual(["Pod"]);
  expect(await list(today.closesAt + 1)).toEqual([]);

  // Both of the page's lists name the organizer as players may see it.
  const organizers = async () =>
    [
      ...(
        await t.query(api.conventions.events.listPublicChildEvents, {
          conventionId,
          paginationOpts: { numItems: 10, cursor: null },
        })
      ).page,
      ...(await t.query(api.conventions.events.listPublicOnDemandEvents, {
        conventionId,
        now: Date.now(),
      })),
    ].map((row) => row.organizationName);
  expect(await organizers()).toEqual(["Test Org", "Test Org"]);
  await t.run((ctx) =>
    ctx.db.patch("organizations", organizationId, { reviewStatus: "rejected" }),
  );
  expect(await organizers()).toEqual([null, null]);

  await owner.mutation(lifecycle.updateTournamentVisibility, {
    ...event,
    visibility: "private",
  });
  expect(await list()).toEqual([]);
});

test("a day pass admits only to on-demand events within its window", async () => {
  const { t, owner, organizationId } = await setup();
  const day = 86_400_000;
  const conventionId = await owner.mutation(
    api.conventions.lifecycle.createConvention,
    {
      organizationId,
      name: "Con",
      startDate: today.opensAt,
      endDate: today.opensAt + 3 * day,
      playerCapacity: 100,
    },
  );
  await owner.mutation(api.conventions.lifecycle.updateConventionSetup, {
    conventionId,
    badgeRequiredForChildEvents: true,
  });
  await owner.mutation(api.conventions.lifecycle.publishConvention, {
    conventionId,
  });
  await rawSeed(t, "narrow the default pass to one day", async (ctx) => {
    const pass = (await ctx.db.query("conventionTicketTypes").first())!;
    // Ends as the next day opens, and starts well into today.
    await ctx.db.patch("conventionTicketTypes", pass._id, {
      admissionStartDate: today.opensAt + day / 2,
      admissionEndDate: today.opensAt + day,
    });
  });
  const player = t.withIdentity(playerIdentity(1));
  const ticketTypeId = await t.run(
    async (ctx) => (await ctx.db.query("conventionTicketTypes").first())!._id,
  );
  await player.mutation(
    api.conventions.registrations.registerSelfForConvention,
    { conventionId, ticketTypeId },
  );
  const add = async (name: string, startDate: number) => {
    const tournamentId = await owner.mutation(
      api.conventions.events.createTournamentForConvention,
      {
        conventionId,
        name,
        onDemand: wholeDay(startDate),
        playerCapacity: 8,
        format: "standard",
        phases: [{ phaseOrder: 1, phaseRoundMode: "dynamic" }],
      },
    );
    await owner.mutation(lifecycle.publishTournament, { tournamentId });
    const { publicCode } = (await t.run((ctx) =>
      ctx.db.get("tournaments", tournamentId),
    ))!;
    return { tournamentId, publicCode };
  };
  const first = await add("Pod A", Date.now());
  const second = await add("Pod B", Date.now());
  const tomorrow = await add("Pod C", Date.now() + day);
  const page = (publicCode: string) =>
    player.query(lifecycle.getPublicTournament, { publicCode });
  for (const { tournamentId } of [first, second])
    await player.mutation(registrations.registerSelf, { tournamentId });
  const entered = await page(first.publicCode);
  expect(entered?.badgeGate).toBeNull();
  // Two waiting events with the same hours share no start time to clash over.
  expect(entered?.convention?.scheduleWarning).toBeUndefined();
  expect((await page(tomorrow.publicCode))?.badgeGate).toBe("wrong_day");
});

describe("the hours an on-demand event runs", () => {
  const startOf = (value: string) => Date.parse(value);

  test("nobody joins before it opens or after its last start", async () => {
    const { t, owner, event, join, read } = await setup({
      hours: {
        opensAt: startOf("2027-03-09T15:00Z"),
        closesAt: startOf("2027-03-10T01:00Z"),
      },
      timeZone: "America/New_York",
    });
    // The last start stands in for a start time until play begins.
    expect((await read()).startDate).toBe(startOf("2027-03-10T01:00Z"));
    vi.setSystemTime(startOf("2027-03-09T15:00Z") - 1);
    await expect(join(1)).rejects.toThrow(
      "Registration opens on Tuesday, March 9 at 10:00 AM EST.",
    );
    await expect(
      owner.mutation(registrations.enrollPlayer, {
        ...event,
        email: "early@example.test",
      }),
    ).rejects.toThrow("Registration opens on");
    vi.setSystemTime(startOf("2027-03-09T15:00Z"));
    await join(1);
    vi.setSystemTime(startOf("2027-03-10T01:00Z") + 1);
    await expect(
      t
        .withIdentity(playerIdentity(2))
        .mutation(registrations.registerSelf, event),
    ).rejects.toThrow("last start has passed");
  });

  test("hours can cross midnight, but not run past the same time the next day", async () => {
    const at = (hours: { opensAt: string; closesAt: string }) =>
      setup({
        hours: {
          opensAt: startOf(hours.opensAt),
          closesAt: startOf(hours.closesAt),
        },
        timeZone: "America/New_York",
      });
    // All night, over the hour that clocks skip: 6 PM to 6 PM is 23 hours.
    const { join, sessions } = await at({
      opensAt: "2027-03-13T23:00Z",
      closesAt: "2027-03-14T22:00Z",
    });
    vi.setSystemTime(startOf("2027-03-14T06:30Z"));
    await join(1, 2, 3, 4);
    expect(await sessions()).toMatchObject([{ lifecycle: "in_progress" }]);
    vi.setSystemTime(Date.parse("2027-03-07T15:30Z"));
    await expect(
      at({ opensAt: "2027-03-13T23:00Z", closesAt: "2027-03-14T22:01Z" }),
    ).rejects.toThrow("within a day");
    // 2:30 AM is skipped the next day, which doesn't stretch the limit to 3:30.
    await expect(
      at({ opensAt: "2027-03-13T07:30Z", closesAt: "2027-03-14T07:15Z" }),
    ).rejects.toThrow("within a day");
    await expect(
      at({ opensAt: "2027-03-13T23:00Z", closesAt: "2027-03-13T23:00Z" }),
    ).rejects.toThrow("has to be after the event opens");
    await expect(
      setup({ hours: { opensAt: NaN, closesAt: today.closesAt } }),
    ).rejects.toThrow("valid date");
  });

  test("a later last start keeps an open event going", async () => {
    const { t, owner, event, join, read } = await setup({
      hours: { opensAt: today.opensAt, closesAt: startOf("2027-03-07T16:00Z") },
    });
    await join(1);
    const onDemand = {
      opensAt: today.opensAt,
      closesAt: startOf("2027-03-07T18:00Z"),
    };
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      onDemand,
    });
    expect(await read()).toMatchObject({
      onDemand,
      startDate: onDemand.closesAt,
    });
    vi.advanceTimersByTime(startOf("2027-03-07T17:00Z") - Date.now());
    await t.finishInProgressScheduledFunctions();
    expect((await read()).lifecycle).toBe("upcoming");
    vi.advanceTimersByTime(startOf("2027-03-07T18:01Z") - Date.now());
    await t.finishInProgressScheduledFunctions();
    expect((await read()).lifecycle).toBe("cancelled");
  });

  test("a new time zone alone leaves the hours at the same instants", async () => {
    const { owner, event, read } = await setup();
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      timeZone: "Asia/Tokyo",
    });
    expect(await read()).toMatchObject({
      timeZone: "Asia/Tokyo",
      onDemand: today,
      startDate: today.closesAt,
    });
  });

  test("a new time zone can't stretch the hours past a day", async () => {
    // 11 AM to 11 AM as clocks go back: 25 hours, but a day on the wall.
    const { owner, event } = await setup({
      timeZone: "America/New_York",
      hours: {
        opensAt: startOf("2027-11-06T15:00Z"),
        closesAt: startOf("2027-11-07T16:00Z"),
      },
    });
    await expect(
      owner.mutation(lifecycle.updateTournamentSetup, {
        ...event,
        timeZone: "UTC",
      }),
    ).rejects.toThrow("within a day");
  });

  test("the closing job runs by itself, and new hours replace it", async () => {
    const { t, owner, event, read } = await setup();
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      onDemand: wholeDay(startOf("2027-03-09T12:00Z")),
    });
    vi.advanceTimersByTime(today.closesAt + 1000 - Date.now());
    await t.finishInProgressScheduledFunctions();
    expect((await read()).lifecycle).toBe("upcoming");
    vi.advanceTimersByTime(2 * 86_400_000);
    await t.finishInProgressScheduledFunctions();
    expect((await read()).lifecycle).toBe("cancelled");
  });

  test("a filled test event waits until it opens, then starts", async () => {
    const { t, owner, event, read, sessions, settle } = await setup({
      playerCapacity: 2,
      hours: wholeDay(startOf("2027-03-08T12:00Z")),
      isTestEvent: true,
    });
    await owner.mutation(api.tournaments.testing.seedTestPlayers, {
      ...event,
      count: 2,
    });
    await settle();
    expect((await read()).lifecycle).toBe("upcoming");
    vi.advanceTimersByTime(today.closesAt + 1000 - Date.now());
    await t.finishInProgressScheduledFunctions();
    await settle();
    expect(await sessions()).toMatchObject([{ lifecycle: "in_progress" }]);
  });

  test("a draft whose hours have passed can still be edited", async () => {
    const { t, owner, event, tournamentId } = await setup({ publish: false });
    const phase = await t.run((ctx) =>
      ctx.db
        .query("tournamentPhases")
        .withIndex("by_tournamentId_and_phaseOrder", (q) =>
          q.eq("tournamentId", tournamentId),
        )
        .first(),
    );
    vi.setSystemTime(today.closesAt + 1);
    await owner.mutation(lifecycle.updateTournamentPhases, {
      ...event,
      phases: [
        {
          phaseId: phase!._id,
          phaseOrder: 1,
          phaseType: phase!.phaseType,
          phaseRoundMode: "dynamic",
          bestOf: 1,
        },
      ],
    });
  });

  test("past hours can be neither chosen nor published", async () => {
    await expect(
      setup({ hours: wholeDay(startOf("2027-03-06T12:00Z")) }),
    ).rejects.toThrow("last start has passed");
    const { owner, event } = await setup({ publish: false });
    vi.setSystemTime(today.closesAt + 1);
    await expect(
      owner.mutation(lifecycle.publishTournament, event),
    ).rejects.toThrow("last start has passed");
  });
});
