import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  cancelRegistrationAsPlayer,
  organizerIdentity,
  playerIdentity,
  rawSeed,
  seedOrganizer,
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
    day?: string;
    timeZone?: string;
    playerMeeting?: boolean;
    publish?: boolean;
    isTestEvent?: boolean;
    repeat?: boolean;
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
      startDate:
        options.startDate ??
        (options.day ? Date.parse(options.day) : Date.now()),
      onDemand: options.startDate === undefined,
      timeZone: options.timeZone,
      onDemandRepeat: options.repeat,
      playerCapacity: options.playerCapacity ?? 4,
      format: "standard",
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
  if (options.publish !== false)
    await owner.mutation(lifecycle.publishTournament, event);
  // Runs the work due now without reaching the end of the event's day.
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
    (await t.run((ctx) => ctx.db.get("tournaments", tournamentId)))!;
  // The run in the order its events opened, the first included.
  const run = async () =>
    await t.run((ctx) =>
      ctx.db
        .query("tournaments")
        .withIndex("by_onDemandSeries", (q) =>
          q.eq("onDemandSeries", tournamentId),
        )
        .take(10),
    );
  return {
    t,
    owner,
    organizationId,
    tournamentId,
    event,
    settle,
    join,
    read,
    run,
  };
}

test("the last seat starts play, releases round one and dates the event", async () => {
  const { t, owner, tournamentId, event, join, read } = await setup();
  await join(1, 2, 3);
  expect(await read()).toMatchObject({
    lifecycle: "registration",
    startDate: today.closesAt,
    onDemand: today,
  });
  const before = Date.now();
  await join(4);
  const started = await read();
  expect(started.lifecycle).toBe("in_progress");
  expect(started.startDate).toBeGreaterThanOrEqual(before);
  expect(started.startDate).toBeLessThanOrEqual(Date.now());
  const round = await owner.query(rounds.getCurrentRound, event);
  expect(round?.pairingsPublishedAt).toBeDefined();
  const { entries, audit } = await t.run(async (ctx) => ({
    entries: await ctx.db
      .query("tournamentRegistrations")
      .withIndex("by_tournamentId_and_tournamentStartDate", (q) =>
        q.eq("tournamentId", tournamentId),
      )
      .take(10),
    audit: (await ctx.db.query("tournamentAuditEvents").take(50)).filter(
      (row) => row.event.type === "tournament_started",
    ),
  }));
  expect(entries.map((row) => row.tournamentStartDate)).toEqual(
    Array(4).fill(started.startDate),
  );
  expect(audit).toMatchObject([
    { actorRole: "system", actorName: null, event: { playerCount: 4 } },
  ]);
});

test("a full event with a start date still waits for the organizer", async () => {
  const startDate = Date.parse("2027-03-08T15:30Z");
  const { join, read } = await setup({ startDate });
  await join(1, 2, 3, 4);
  expect(await read()).toMatchObject({ lifecycle: "registration", startDate });
});

test("an application holds no seat, so only its approval starts play", async () => {
  const { owner, event, join, read, settle } = await setup({
    playerCapacity: 2,
  });
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    registrationRequiresApproval: true,
  });
  const ids = await join(1, 2);
  expect((await read()).lifecycle).toBe("registration");
  for (const registrationId of ids)
    await owner.mutation(registrations.approveRegistration, { registrationId });
  await settle();
  expect((await read()).lifecycle).toBe("in_progress");
});

test("a cancellation reopens the seat instead of starting short", async () => {
  const { t, join, read, event, settle } = await setup({ playerCapacity: 2 });
  await join(1);
  // Both writes land before the scheduled start runs.
  await t
    .withIdentity(playerIdentity(2))
    .mutation(registrations.registerSelf, event);
  await t
    .withIdentity(playerIdentity(1))
    .mutation(registrations.cancelMyRegistration, event);
  await settle();
  expect(await read()).toMatchObject({
    lifecycle: "registration",
    confirmedRegistrationCount: 1,
  });
  await join(3);
  expect((await read()).lifecycle).toBe("in_progress");
});

test("check-in holds a full event until the last player is accounted for", async () => {
  const { owner, event, join, read, settle } = await setup({
    playerCapacity: 2,
  });
  await owner.mutation(registrations.setCheckInEnabled, {
    ...event,
    enabled: true,
  });
  const ids = await join(1, 2);
  expect((await read()).lifecycle).toBe("registration");
  for (const registrationId of ids) {
    await owner.mutation(registrations.setAttendance, {
      ...event,
      registrationId,
      expectedRevision: 0,
      decision: { kind: "checked_in" },
    });
  }
  await settle();
  expect((await read()).lifecycle).toBe("in_progress");
});

test("naming the last anonymous entry releases a full event", async () => {
  const { owner, event, join, read, settle } = await setup({
    playerCapacity: 2,
  });
  await join(1);
  const registrationId = await owner.mutation(registrations.enrollPlayer, {
    ...event,
    email: "guest@example.test",
  });
  await settle();
  expect((await read()).lifecycle).toBe("registration");
  await owner.mutation(registrations.continueAsGuest, {
    registrationId,
    displayName: "Walk In",
  });
  await settle();
  expect((await read()).lifecycle).toBe("in_progress");
});

test("a player meeting leaves the start to the organizer", async () => {
  const { join, read } = await setup({
    playerCapacity: 2,
    playerMeeting: true,
  });
  await join(1, 2);
  expect((await read()).lifecycle).toBe("registration");
});

test("lowering the count to the field and publishing a full draft both start play", async () => {
  const lowered = await setup();
  await lowered.join(1, 2);
  await lowered.owner.mutation(lifecycle.updateTournamentSetup, {
    ...lowered.event,
    playerCapacity: 2,
  });
  await lowered.settle();
  expect((await lowered.read()).lifecycle).toBe("in_progress");

  const draft = await setup({
    playerCapacity: 2,
    publish: false,
    isTestEvent: true,
  });
  await draft.owner.mutation(api.tournaments.testing.seedTestPlayers, {
    ...draft.event,
    count: 2,
  });
  await draft.settle();
  expect((await draft.read()).lifecycle).toBe("setup");
  await draft.owner.mutation(lifecycle.publishTournament, draft.event);
  await draft.settle();
  expect((await draft.read()).lifecycle).toBe("in_progress");
});

test("an early start by the organizer dates the event, and a rewind never restarts it", async () => {
  const { owner, event, join, read, settle } = await setup();
  await join(1, 2, 3);
  await owner.mutation(rounds.startTournament, event);
  await settle();
  const { startDate } = await read();
  expect(startDate).not.toBe(today.closesAt);
  await owner.mutation(rounds.rewindLatestRound, event);
  await join(4);
  const rewound = await read();
  expect(rewound).toMatchObject({ lifecycle: "registration", startDate });
  expect(rewound.onDemand).toBeUndefined();
});

test("an event switches between a date and on demand before play", async () => {
  const { owner, event, join, read } = await setup();
  const startDate = Date.parse("2027-03-08T15:30Z");
  await expect(
    owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      onDemand: false,
    }),
  ).rejects.toThrow("Choose a start date and time");
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    onDemand: false,
    startDate,
  });
  await join(1, 2, 3, 4);
  expect(await read()).toMatchObject({ lifecycle: "registration", startDate });
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    onDemand: true,
    startDate: Date.now(),
  });
  await join();
  expect((await read()).lifecycle).toBe("in_progress");
});

test("a refund deadline and an on-demand start exclude each other", async () => {
  const { t, owner, event, tournamentId } = await setup({
    startDate: Date.parse("2027-03-08T15:30Z"),
  });
  await rawSeed(t, "a fee requires a connected Stripe account", async (ctx) => {
    await ctx.db.patch(tournamentId, {
      entryFeeCents: 1000,
      refundDeadline: Date.parse("2027-03-08T12:00Z"),
    });
  });
  await expect(
    owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      onDemand: true,
    }),
  ).rejects.toThrow("Remove the refund deadline");
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    onDemand: true,
    refundDeadline: null,
  });
  await expect(
    owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      refundDeadline: Date.now(),
    }),
  ).rejects.toThrow("Remove the refund deadline");
});

test("a registration-only event cannot be on demand", async () => {
  const { owner, organizationId } = await setup();
  const tournamentId = await owner.mutation(lifecycle.createRegistrationEvent, {
    organizationId,
    name: "Roster",
    startDate: Date.now(),
    playerCapacity: 8,
  });
  await expect(
    owner.mutation(lifecycle.updateTournamentSetup, {
      tournamentId,
      onDemand: true,
    }),
  ).rejects.toThrow("registration only");
});

test("a copy of a finished or running on-demand event waits for its own field", async () => {
  const { t, owner, tournamentId, event, join } = await setup({
    playerCapacity: 2,
  });
  await join(1, 2);
  const { revision, start } = await owner.query(
    lifecycle.previewTournamentCopy,
    event,
  );
  expect(start).toBe("2027-03-07T00:00:00.000");
  const args = {
    tournamentId,
    revision,
    decklistDeadline: null,
    refundDeadline: null,
  };
  await expect(
    owner.mutation(lifecycle.cloneTournament, { ...args, date: "2027-03-06" }),
  ).rejects.toThrow("day has passed");
  const copy = await owner.mutation(lifecycle.cloneTournament, {
    ...args,
    date: "2027-03-07",
  });
  expect(
    await t.run((ctx) => ctx.db.get("tournaments", copy.tournamentId)),
  ).toMatchObject({
    lifecycle: "setup",
    onDemand: today,
    startDate: today.closesAt,
    autoPublishPairings: true,
  });
});

test("a waiting event stays in upcoming listings all day", async () => {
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
  const { page } = await t.query(lifecycle.listPublic, {
    view: "upcoming",
    now: Date.now(),
    paginationOpts: { numItems: 10, cursor: null },
  });
  expect(page.map((row) => row.name)).toEqual(["Dated", "Pod"]);
  // Open now means today: another day's event isn't taking players yet.
  const openAt = async (now: number) =>
    (
      await t.query(lifecycle.listPublic, {
        view: "open",
        now,
        paginationOpts: { numItems: 10, cursor: null },
      })
    ).page.map((row) => row.name);
  expect(await openAt(Date.now())).toContain("Pod");
  expect(await openAt(today.opensAt - 1)).not.toContain("Pod");
});

test("a day pass admits only to on-demand events on its day", async () => {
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
    await ctx.db.patch(pass._id, {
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
        startDate,
        onDemand: true,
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
  // Two waiting events on one day share no start time to clash over.
  expect(entered?.convention?.scheduleWarning).toBeUndefined();
  expect((await page(tomorrow.publicCode))?.badgeGate).toBe("wrong_day");
});

describe("the day an on-demand event runs", () => {
  const startOf = (value: string) => Date.parse(value);

  test("registration opens and closes with the day in the event's time zone", async () => {
    const { t, owner, event, join, read } = await setup({
      day: "2027-03-09T12:00Z",
      timeZone: "America/New_York",
    });
    expect((await read()).onDemand).toEqual({
      opensAt: startOf("2027-03-09T05:00Z"),
      closesAt: startOf("2027-03-10T05:00Z") - 1,
    });
    await expect(join(1)).rejects.toThrow(
      "Registration opens on Tuesday, March 9.",
    );
    await expect(
      owner.mutation(registrations.enrollPlayer, {
        ...event,
        email: "early@example.test",
      }),
    ).rejects.toThrow("Registration opens on");
    vi.setSystemTime(startOf("2027-03-09T05:00Z"));
    await join(1);
    vi.setSystemTime(startOf("2027-03-10T05:00Z"));
    await expect(
      t
        .withIdentity(playerIdentity(2))
        .mutation(registrations.registerSelf, event),
    ).rejects.toThrow("day is over");
  });

  test("a day of 23 hours ends at its own midnight, and moves zones whole", async () => {
    const { owner, event, read } = await setup({
      day: "2027-03-14T16:00Z",
      timeZone: "America/New_York",
    });
    expect((await read()).onDemand).toEqual({
      opensAt: startOf("2027-03-14T05:00Z"),
      closesAt: startOf("2027-03-15T04:00Z") - 1,
    });
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      timeZone: "Asia/Tokyo",
    });
    expect(await read()).toMatchObject({
      onDemand: {
        opensAt: startOf("2027-03-13T15:00Z"),
        closesAt: startOf("2027-03-14T15:00Z") - 1,
      },
      startDate: startOf("2027-03-14T15:00Z") - 1,
    });
  });

  test("the day keeps the hour that clocks repeat at midnight", async () => {
    const { read } = await setup({
      day: "2027-04-03T15:00Z",
      timeZone: "America/Santiago",
    });
    expect((await read()).onDemand).toEqual({
      opensAt: startOf("2027-04-03T03:00Z"),
      closesAt: startOf("2027-04-04T04:00Z") - 1,
    });
  });

  test("a zone where the day is already over is refused", async () => {
    const { owner, event, read } = await setup();
    await expect(
      owner.mutation(lifecycle.updateTournamentSetup, {
        ...event,
        timeZone: "Pacific/Kiritimati",
      }),
    ).rejects.toThrow("day has passed");
    expect((await read()).lifecycle).toBe("registration");
  });

  test("an unfilled event is cancelled when its day ends, and its run stops", async () => {
    const { t, tournamentId, join, read, run, settle } = await setup({
      playerCapacity: 2,
      repeat: true,
    });
    await join(1, 2);
    const [first, second] = await run();
    expect(first.lifecycle).toBe("in_progress");
    vi.setSystemTime(today.closesAt + 1);
    await t.mutation(internal.tournaments.lifecycle.closeOnDemandDay, {
      tournamentId: second._id,
    });
    await t.mutation(internal.tournaments.lifecycle.closeOnDemandDay, {
      tournamentId,
    });
    await settle();
    expect((await read()).lifecycle).toBe("in_progress");
    expect((await run()).map((row) => row.lifecycle)).toEqual([
      "in_progress",
      "cancelled",
    ]);
    const audit = await t.run(async (ctx) =>
      (await ctx.db.query("tournamentAuditEvents").take(50)).filter(
        (row) => row.event.type === "tournament_cancelled",
      ),
    );
    expect(audit).toMatchObject([
      { tournamentId: second._id, actorRole: "system" },
    ]);
  });

  test("the closing job runs by itself, and a moved day replaces it", async () => {
    const { t, owner, event, read } = await setup();
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      startDate: startOf("2027-03-09T12:00Z"),
    });
    vi.advanceTimersByTime(today.closesAt + 1000 - Date.now());
    await t.finishInProgressScheduledFunctions();
    expect((await read()).lifecycle).toBe("registration");
    vi.advanceTimersByTime(2 * 86_400_000);
    await t.finishInProgressScheduledFunctions();
    expect((await read()).lifecycle).toBe("cancelled");
  });

  test("a full event held by check-in outlives its day for the organizer", async () => {
    const { t, owner, event, tournamentId, join, read, settle } = await setup({
      playerCapacity: 3,
    });
    await owner.mutation(registrations.setCheckInEnabled, {
      ...event,
      enabled: true,
    });
    await join(1, 2, 3);
    vi.setSystemTime(today.closesAt + 1);
    await t.mutation(internal.tournaments.lifecycle.closeOnDemandDay, {
      tournamentId,
    });
    expect((await read()).lifecycle).toBe("registration");
    // Seats can't be added to it, and nothing starts it automatically.
    await expect(
      owner.mutation(lifecycle.updateTournamentSetup, {
        ...event,
        playerCapacity: 4,
      }),
    ).rejects.toThrow("day is over");
    await owner.mutation(registrations.setCheckInEnabled, {
      ...event,
      enabled: false,
    });
    await settle();
    expect((await read()).lifecycle).toBe("registration");
    // It can't refill either, so losing a seat ends it.
    await cancelRegistrationAsPlayer(
      t.withIdentity(playerIdentity(1)),
      tournamentId,
    );
    // Nobody can start it short in the meantime, or shrink it to fit.
    await expect(
      owner.mutation(lifecycle.updateTournamentSetup, {
        ...event,
        playerCapacity: 2,
      }),
    ).rejects.toThrow("day is over");
    const board = await owner.query(rounds.getPairingsBoard, event);
    await expect(owner.mutation(rounds.startTournament, event)).rejects.toThrow(
      "ended before it filled",
    );
    await expect(
      owner.mutation(rounds.advance, {
        ...event,
        expectedTarget: board!.advanceTarget,
      }),
    ).rejects.toThrow("ended before it filled");
    await settle();
    expect((await read()).lifecycle).toBe("cancelled");
  });

  test("nothing starts an event by itself after its day", async () => {
    const { t, owner, event, tournamentId, join, read, settle } = await setup({
      playerCapacity: 2,
    });
    const checkIn = (enabled: boolean) =>
      owner.mutation(registrations.setCheckInEnabled, { ...event, enabled });
    await checkIn(true);
    await join(1, 2);
    // The organizer clears the last hold-up just before the closing job runs.
    vi.setSystemTime(today.closesAt + 1);
    await checkIn(false);
    await t.mutation(internal.tournaments.lifecycle.closeOnDemandDay, {
      tournamentId,
    });
    await settle();
    expect((await read()).lifecycle).toBe("registration");
    await owner.mutation(rounds.startTournament, event);
    expect((await read()).lifecycle).toBe("in_progress");
  });

  test("a meeting under way at midnight goes on, and its event can start", async () => {
    const { t, owner, event, tournamentId, join, read, settle } = await setup({
      playerCapacity: 4,
      playerMeeting: true,
    });
    await join(1, 2, 3);
    const phase = await t.run((ctx) =>
      ctx.db
        .query("tournamentPhases")
        .withIndex("by_tournamentId", (q) => q.eq("tournamentId", tournamentId))
        .first(),
    );
    await owner.mutation(api.tournaments.playerMeeting.startPlayerMeeting, {
      phaseId: phase!._id,
    });
    vi.advanceTimersByTime(today.closesAt + 1000 - Date.now());
    await t.finishInProgressScheduledFunctions();
    await settle();
    expect((await read()).lifecycle).toBe("registration");
    // A no-show leaves. That ends no event either.
    await cancelRegistrationAsPlayer(
      t.withIdentity(playerIdentity(1)),
      tournamentId,
    );
    await settle();
    expect((await read()).lifecycle).toBe("registration");
    // Without its meeting it could neither start nor end.
    const phases = (playerMeeting: boolean) => ({
      ...event,
      phases: [
        {
          phaseId: phase!._id,
          phaseOrder: 1,
          phaseType: phase!.phaseType,
          phaseRoundMode: "dynamic" as const,
          playerMeeting,
        },
      ],
    });
    await expect(
      owner.mutation(lifecycle.updateTournamentPhases, phases(false)),
    ).rejects.toThrow("its player meeting has to stay");
    await owner.mutation(lifecycle.updateTournamentPhases, phases(true));
    await owner.mutation(rounds.startTournament, event);
    expect((await read()).lifecycle).toBe("in_progress");
  });

  test("a full event moved to an earlier midnight isn't started by the old one", async () => {
    const { t, owner, event, join, read, settle } = await setup({
      playerCapacity: 2,
    });
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      timeZone: "Europe/Paris",
    });
    const checkIn = (enabled: boolean) =>
      owner.mutation(registrations.setCheckInEnabled, { ...event, enabled });
    await checkIn(true);
    await join(1, 2);
    const day = (await read()).onDemand!;
    expect(day.closesAt).toBe(today.closesAt - 3_600_000);
    const runUntil = async (at: number) => {
      vi.advanceTimersByTime(at - Date.now());
      await t.finishInProgressScheduledFunctions();
      await settle();
    };
    await runUntil(day.closesAt + 1000);
    // Ready now, but past its day, so the start is the organizer's.
    await checkIn(false);
    await runUntil(today.closesAt + 1000);
    expect((await read()).lifecycle).toBe("registration");
    await owner.mutation(rounds.startTournament, event);
    expect((await read()).lifecycle).toBe("in_progress");
  });

  test("a queue moves only on the day, and nobody starts the event sooner", async () => {
    const { t, owner, event, tournamentId, join, read, settle } = await setup({
      playerCapacity: 2,
      startDate: startOf("2027-03-20T12:00Z"),
    });
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      automaticWaitlist: true,
    });
    const [, , third] = await join(1, 2, 3);
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      onDemand: true,
      startDate: startOf("2027-03-08T12:00Z"),
    });
    await expect(owner.mutation(rounds.startTournament, event)).rejects.toThrow(
      "before its day",
    );
    // The organizer's board has its own way in.
    const board = await owner.query(rounds.getPairingsBoard, event);
    expect(board?.nextStep).toMatchObject({
      kind: "startTournament",
      ready: true,
    });
    await expect(
      owner.mutation(rounds.advance, {
        ...event,
        expectedTarget: board!.advanceTarget,
      }),
    ).rejects.toThrow("before its day");
    await cancelRegistrationAsPlayer(
      t.withIdentity(playerIdentity(1)),
      tournamentId,
    );
    await settle();
    const waiting = async () =>
      (await t.run((ctx) => ctx.db.get(third)))!.entryStatus;
    expect(await waiting()).toBe("waitlisted");
    vi.advanceTimersByTime(today.closesAt + 1000 - Date.now());
    await t.finishInProgressScheduledFunctions();
    await settle();
    expect(await waiting()).toBe("confirmed");
    expect((await read()).lifecycle).toBe("in_progress");
  });

  test("a queue moves at once when the day comes back to today", async () => {
    const { t, owner, event, tournamentId, join, settle } = await setup({
      playerCapacity: 2,
      startDate: startOf("2027-03-20T12:00Z"),
    });
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      automaticWaitlist: true,
    });
    const [, , third] = await join(1, 2, 3);
    const move = (startDate: number) =>
      owner.mutation(lifecycle.updateTournamentSetup, {
        ...event,
        onDemand: true,
        startDate,
      });
    await move(startOf("2027-03-08T12:00Z"));
    await cancelRegistrationAsPlayer(
      t.withIdentity(playerIdentity(1)),
      tournamentId,
    );
    await settle();
    await move(Date.now());
    await settle();
    expect(await t.run((ctx) => ctx.db.get(third))).toMatchObject({
      entryStatus: "confirmed",
    });
  });

  test("a payment offer keeps the event where the player can pay it", async () => {
    const { t, owner, event, tournamentId } = await setup({
      startDate: startOf("2027-03-20T12:00Z"),
    });
    await rawSeed(t, "a waitlisted player was offered a seat", (ctx) =>
      ctx.db.patch(tournamentId, { automaticWaitlist: true, openOffers: 1 }),
    );
    await expect(
      owner.mutation(lifecycle.updateTournamentSetup, {
        ...event,
        onDemand: true,
        startDate: startOf("2027-03-09T12:00Z"),
      }),
    ).rejects.toThrow("open payment offers");
  });

  test("a start before the day says so, even with nobody to play", async () => {
    const { owner, event } = await setup({ day: "2027-03-09T12:00Z" });
    await expect(owner.mutation(rounds.startTournament, event)).rejects.toThrow(
      "before its day",
    );
  });

  test("a player meeting can't be seated before the day", async () => {
    const { t, owner, tournamentId } = await setup({
      playerMeeting: true,
      day: "2027-03-09T12:00Z",
    });
    const phase = await t.run((ctx) =>
      ctx.db
        .query("tournamentPhases")
        .withIndex("by_tournamentId", (q) => q.eq("tournamentId", tournamentId))
        .first(),
    );
    await expect(
      owner.mutation(api.tournaments.playerMeeting.startPlayerMeeting, {
        phaseId: phase!._id,
      }),
    ).rejects.toThrow("before its day");
  });

  test("a run opens its next event only once the day begins", async () => {
    const { t, owner, event, join, read, run, settle } = await setup({
      playerCapacity: 2,
      startDate: startOf("2027-03-20T12:00Z"),
    });
    await join(1, 2);
    // Check-in will hold the full event as its day opens.
    await owner.mutation(registrations.setCheckInEnabled, {
      ...event,
      enabled: true,
    });
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      onDemand: true,
      onDemandRepeat: true,
      startDate: startOf("2027-03-08T12:00Z"),
    });
    await settle();
    expect(await run()).toEqual([]);
    vi.advanceTimersByTime(today.closesAt + 1000 - Date.now());
    await t.finishInProgressScheduledFunctions();
    await settle();
    expect((await read()).lifecycle).toBe("registration");
    expect(await run()).toHaveLength(2);
  });

  test("a filled test event waits for its day, then starts", async () => {
    const { t, owner, event, read, settle } = await setup({
      playerCapacity: 2,
      day: "2027-03-08T12:00Z",
      isTestEvent: true,
    });
    await owner.mutation(api.tournaments.testing.seedTestPlayers, {
      ...event,
      count: 2,
    });
    await settle();
    expect((await read()).lifecycle).toBe("registration");
    vi.advanceTimersByTime(today.closesAt + 1000 - Date.now());
    await t.finishInProgressScheduledFunctions();
    await settle();
    expect((await read()).lifecycle).toBe("in_progress");
  });

  test("a draft whose day has passed can still be edited", async () => {
    const { t, owner, event, tournamentId } = await setup({ publish: false });
    const phase = await t.run((ctx) =>
      ctx.db
        .query("tournamentPhases")
        .withIndex("by_tournamentId", (q) => q.eq("tournamentId", tournamentId))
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

  test("a past day can be neither chosen nor published", async () => {
    await expect(setup({ day: "2027-03-06T12:00Z" })).rejects.toThrow(
      "day has passed",
    );
    const { owner, event } = await setup({ publish: false });
    vi.setSystemTime(today.closesAt + 1);
    await expect(
      owner.mutation(lifecycle.publishTournament, event),
    ).rejects.toThrow("day has passed");
  });
});

describe("an event that keeps running", () => {
  const { invites } = api.tournaments;

  test("a player too late for one event is first in the next", async () => {
    const { t, owner, event, tournamentId, settle, join, read, run } =
      await setup({ playerCapacity: 2, repeat: true });
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      registrationRequiresApproval: false,
      format: "modern",
    });
    await join(1);
    expect(await run()).toEqual([]);
    await join(2);
    const first = await read();
    expect(first.lifecycle).toBe("in_progress");
    const [, second, ...rest] = await run();
    expect(rest).toEqual([]);
    expect(second).toMatchObject({
      name: "Pod #2",
      lifecycle: "registration",
      startDate: today.closesAt,
      onDemand: today,
      onDemandRepeat: true,
      confirmedRegistrationCount: 0,
      playerCapacity: 2,
      format: "modern",
      autoPublishPairings: true,
      organizationId: first.organizationId,
    });
    expect(second.publicCode).not.toBe(first.publicCode);

    // The first event's poster takes newcomers to the second, never a player
    // seated in the first.
    const late = t.withIdentity(playerIdentity(3));
    const code = { code: first.publicCode };
    expect(await late.query(invites.resolveJoinCode, code)).toEqual({
      publicCode: second.publicCode,
    });
    expect(
      await t
        .withIdentity(playerIdentity(1))
        .query(invites.resolveJoinCode, code),
    ).toEqual({ publicCode: first.publicCode });
    const page = await late.query(lifecycle.getPublicTournament, {
      publicCode: first.publicCode,
    });
    expect(page?.nextEvent).toEqual({
      name: "Pod #2",
      publicCode: second.publicCode,
      registeredCount: 0,
      playerCapacity: 2,
    });

    for (const n of [3, 1]) {
      await t
        .withIdentity(playerIdentity(n))
        .mutation(registrations.registerSelf, { tournamentId: second._id });
      await settle();
    }
    expect((await run()).map((row) => [row.name, row.lifecycle])).toEqual([
      ["Pod", "in_progress"],
      ["Pod #2", "in_progress"],
      ["Pod #3", "registration"],
    ]);
    const { phases, audit } = await t.run(async (ctx) => ({
      phases: await ctx.db
        .query("tournamentPhases")
        .withIndex("by_tournamentId_and_phaseOrder", (q) =>
          q.eq("tournamentId", second._id),
        )
        .take(5),
      audit: (await ctx.db.query("tournamentAuditEvents").take(50)).filter(
        (row) =>
          row.event.type === "tournament_published" &&
          row.tournamentId !== tournamentId,
      ),
    }));
    expect(phases).toHaveLength(1);
    expect(audit.map((row) => row.actorRole)).toEqual(["system", "system"]);
  });

  test("nothing opens when the setting is off or turned off before the last seat", async () => {
    const once = await setup({ playerCapacity: 2 });
    await once.join(1, 2);
    expect(await once.run()).toEqual([]);

    const stopped = await setup({ playerCapacity: 2, repeat: true });
    await stopped.join(1);
    await stopped.owner.mutation(lifecycle.updateTournamentSetup, {
      ...stopped.event,
      onDemandRepeat: false,
    });
    await stopped.join(2);
    expect((await stopped.read()).lifecycle).toBe("in_progress");
    expect(await stopped.run()).toEqual([]);
  });

  test("an early start opens the next event, and cancelling that ends the run", async () => {
    const { t, owner, event, tournamentId, join, settle, run } = await setup({
      repeat: true,
    });
    await join(1, 2, 3);
    await owner.mutation(rounds.startTournament, event);
    await settle();
    const [, second] = await run();
    expect(second.lifecycle).toBe("registration");
    await owner.mutation(lifecycle.cancelTournament, {
      tournamentId: second._id,
    });
    await t.mutation(internal.tournaments.lifecycle.openNextOnDemand, {
      tournamentId,
    });
    await settle();
    expect(await run()).toHaveLength(2);
  });

  test("a full event held by check-in still opens one next event, and refills first", async () => {
    const { t, owner, event, join, read, run, settle } = await setup({
      playerCapacity: 2,
      repeat: true,
    });
    await owner.mutation(registrations.setCheckInEnabled, {
      ...event,
      enabled: true,
    });
    await join(1);
    const guest = t.withIdentity(playerIdentity(2));
    await guest.mutation(api.users.upsertMe, {});
    await owner.mutation(registrations.enrollPlayer, {
      ...event,
      email: playerIdentity(2).email,
    });
    await settle();
    const first = await read();
    expect(first.lifecycle).toBe("registration");
    const [, second] = await run();
    const resolve = () =>
      t.query(invites.resolveJoinCode, { code: first.publicCode });
    expect((await resolve())?.publicCode).toBe(second.publicCode);
    // A guest has yet to claim their seat, and it is in the first event.
    expect(
      await guest.query(invites.resolveJoinCode, { code: first.publicCode }),
    ).toEqual({ publicCode: first.publicCode });
    await t
      .withIdentity(playerIdentity(1))
      .mutation(registrations.cancelMyRegistration, event);
    await settle();
    expect(await resolve()).toEqual({ publicCode: first.publicCode });
    await join(3);
    expect(await run()).toHaveLength(2);
  });

  test("rewinding round one keeps the next event and stops the first repeating", async () => {
    const { owner, event, join, read, run, settle } = await setup({
      playerCapacity: 2,
      repeat: true,
    });
    await join(1, 2);
    await owner.mutation(rounds.rewindLatestRound, event);
    await settle();
    expect((await read()).onDemandRepeat).toBeUndefined();
    expect((await run()).map((row) => row.lifecycle)).toEqual([
      "registration",
      "registration",
    ]);
  });

  test("one invite link opens whichever private event is registering", async () => {
    const { t, owner, event, join, read, run } = await setup({
      playerCapacity: 2,
      repeat: true,
    });
    const code = await owner.mutation(invites.createInviteLink, event);
    await join(1, 2);
    const [first, second] = await run();
    for (const { _id } of [first, second])
      await owner.mutation(lifecycle.updateTournamentVisibility, {
        tournamentId: _id,
        visibility: "private",
      });
    const late = t.withIdentity(playerIdentity(3));
    expect(await late.query(invites.resolveJoinCode, { code })).toEqual({
      publicCode: second.publicCode,
      inviteCode: code,
    });
    // Without the link, a player seated in the first never sees the second.
    const page = await t
      .withIdentity(playerIdentity(1))
      .query(lifecycle.getPublicTournament, {
        publicCode: first.publicCode,
      });
    expect(page?.tournament.publicCode).toBe((await read()).publicCode);
    expect(page?.nextEvent).toBeUndefined();
    const next = { tournamentId: second._id };
    await expect(
      late.mutation(registrations.registerSelf, next),
    ).rejects.toThrow();
    await late.mutation(registrations.registerSelf, {
      ...next,
      inviteCode: code,
    });

    // Rotating from either event replaces the one link.
    expect(await owner.query(invites.getInviteLink, next)).toEqual({ code });
    const rotated = await owner.mutation(invites.regenerateInviteLink, next);
    expect(await owner.query(invites.getInviteLink, event)).toEqual({
      code: rotated,
    });
    expect(await late.query(invites.resolveJoinCode, { code })).toBeNull();
  });

  test("the shared link brings players back to the seat they hold", async () => {
    const { t, owner, event, join, run, settle } = await setup({
      playerCapacity: 2,
      repeat: true,
    });
    const code = await owner.mutation(invites.createInviteLink, event);
    await join(1, 2);
    const [, second] = await run();
    await owner.mutation(lifecycle.updateTournamentVisibility, {
      tournamentId: second._id,
      visibility: "private",
    });
    const next = { tournamentId: second._id };
    const player = t.withIdentity(playerIdentity(3));
    await player.mutation(registrations.registerSelf, {
      ...next,
      inviteCode: code,
    });
    const guest = t.withIdentity(playerIdentity(4));
    await guest.mutation(api.users.upsertMe, {});
    await owner.mutation(registrations.enrollPlayer, {
      ...next,
      email: playerIdentity(4).email,
    });
    await settle();
    // Full, and held for the guest's details.
    const [, , third] = await run();
    const opens = async (client: { query: typeof t.query }) =>
      (await client.query(invites.resolveJoinCode, { code }))?.publicCode;
    expect(await opens(player)).toBe(second.publicCode);
    expect(await opens(guest)).toBe(second.publicCode);
    expect(await opens(t)).toBe(third.publicCode);
    expect(await opens(t.withIdentity(playerIdentity(5)))).toBe(
      third.publicCode,
    );
    // Until they are verified, either could be anyone.
    const anonymously = () => t.query(invites.resolveJoinCode, { code });
    expect((await anonymously())?.provisional).toBe(true);
    // An event with room opens from its own code, even mid-draft elsewhere.
    await owner.mutation(lifecycle.updateTournamentVisibility, {
      tournamentId: third._id,
      visibility: "public",
    });
    for (const client of [player, t.withIdentity(playerIdentity(1))])
      expect(
        await client.query(invites.resolveJoinCode, { code: third.publicCode }),
      ).toEqual({ publicCode: third.publicCode });
    // Also once the run is over and there is no next event.
    await owner.mutation(lifecycle.cancelTournament, {
      tournamentId: third._id,
    });
    expect(await opens(player)).toBe(second.publicCode);
    expect((await anonymously())?.provisional).toBe(true);
  });

  // Check-in holds the full first event for player 2, so the second opens.
  // Then player 1 leaves, and both have room.
  async function reopenFirst({
    t,
    owner,
    event,
    join,
    settle,
  }: Pick<
    Awaited<ReturnType<typeof setup>>,
    "t" | "owner" | "event" | "join" | "settle"
  >) {
    await owner.mutation(registrations.setCheckInEnabled, {
      ...event,
      enabled: true,
    });
    await join(1);
    await t.withIdentity(playerIdentity(2)).mutation(api.users.upsertMe, {});
    await owner.mutation(registrations.enrollPlayer, {
      ...event,
      email: playerIdentity(2).email,
    });
    await settle();
    await t
      .withIdentity(playerIdentity(1))
      .mutation(registrations.cancelMyRegistration, event);
    await settle();
  }

  test("the shared link finds a seat in a later event once the first reopens", async () => {
    const { t, owner, event, join, run, settle } = await setup({
      playerCapacity: 2,
      repeat: true,
    });
    const code = await owner.mutation(invites.createInviteLink, event);
    await reopenFirst({ t, owner, event, join, settle });
    const [first, second] = await run();
    const next = { tournamentId: second._id };
    const player = t.withIdentity(playerIdentity(3));
    await player.mutation(registrations.registerSelf, next);
    const guest = t.withIdentity(playerIdentity(4));
    await guest.mutation(api.users.upsertMe, {});
    await owner.mutation(registrations.enrollPlayer, {
      ...next,
      email: playerIdentity(4).email,
    });
    await settle();
    const opens = async (client: { query: typeof t.query }) =>
      (await client.query(invites.resolveJoinCode, { code }))?.publicCode;
    expect(await opens(player)).toBe(second.publicCode);
    expect(await opens(guest)).toBe(second.publicCode);
    for (const n of [2, 5])
      expect(await opens(t.withIdentity(playerIdentity(n)))).toBe(
        first.publicCode,
      );
    // The first event's own code still opens it for them.
    expect(
      await player.query(invites.resolveJoinCode, { code: first.publicCode }),
    ).toEqual({ publicCode: first.publicCode });
  });

  test("an event moved to a later day gives way to the one open today", async () => {
    const { t, owner, event, join, run, settle } = await setup({
      playerCapacity: 2,
      repeat: true,
    });
    const code = await owner.mutation(invites.createInviteLink, event);
    await reopenFirst({ t, owner, event, join, settle });
    const [first, second] = await run();
    const newcomer = t.withIdentity(playerIdentity(5));
    const opens = async (joinCode: string) =>
      (await newcomer.query(invites.resolveJoinCode, { code: joinCode }))
        ?.publicCode;
    const leadsTo = async (publicCode: string) =>
      (await t.query(lifecycle.getPublicTournament, { publicCode }))?.nextEvent
        ?.publicCode;
    // Both are open today, so the oldest fills first.
    expect(await opens(code)).toBe(first.publicCode);
    expect(await leadsTo(first.publicCode)).toBeUndefined();

    // Far enough apart, one day opens before the other has closed.
    await owner.mutation(lifecycle.updateTournamentSetup, {
      tournamentId: second._id,
      timeZone: "America/Los_Angeles",
    });
    const tomorrow = Date.now() + 24 * 60 * 60 * 1000;
    for (const onDemand of [true, false]) {
      await owner.mutation(lifecycle.updateTournamentSetup, {
        ...event,
        onDemand,
        startDate: tomorrow,
      });
      expect(await opens(code)).toBe(second.publicCode);
      expect(await opens(first.publicCode)).toBe(first.publicCode);
      expect(await leadsTo(first.publicCode)).toBe(second.publicCode);
      expect(await leadsTo(second.publicCode)).toBeUndefined();
    }
  });

  test("an event kept past its day by its meeting gives way to the next", async () => {
    const { t, owner, event, tournamentId, join, run, settle } = await setup({
      playerCapacity: 2,
      playerMeeting: true,
      repeat: true,
    });
    const code = await owner.mutation(invites.createInviteLink, event);
    await join(1, 2);
    const [first, second] = await run();
    const phase = await t.run((ctx) =>
      ctx.db
        .query("tournamentPhases")
        .withIndex("by_tournamentId", (q) => q.eq("tournamentId", tournamentId))
        .first(),
    );
    await owner.mutation(api.tournaments.playerMeeting.startPlayerMeeting, {
      phaseId: phase!._id,
    });
    await owner.mutation(lifecycle.updateTournamentSetup, {
      tournamentId: second._id,
      startDate: Date.now() + 24 * 60 * 60 * 1000,
      onDemand: true,
    });
    vi.advanceTimersByTime(first.onDemand!.closesAt + 1000 - Date.now());
    await t.finishInProgressScheduledFunctions();
    await cancelRegistrationAsPlayer(
      t.withIdentity(playerIdentity(1)),
      tournamentId,
    );
    await settle();
    const newcomer = t.withIdentity(playerIdentity(5));
    for (const joinCode of [code, first.publicCode])
      expect(
        (await newcomer.query(invites.resolveJoinCode, { code: joinCode }))
          ?.publicCode,
      ).toBe(second.publicCode);
    const page = await t.query(lifecycle.getPublicTournament, {
      publicCode: second.publicCode,
    });
    expect(page?.nextEvent).toBeUndefined();
    // Its player still finds their seat, and play can start.
    expect(
      (
        await t
          .withIdentity(playerIdentity(2))
          .query(invites.resolveJoinCode, { code })
      )?.publicCode,
    ).toBe(first.publicCode);
  });

  test("a later event that takes a start time gets its own link", async () => {
    const { t, owner, event, join, run } = await setup({
      playerCapacity: 2,
      repeat: true,
    });
    const shared = await owner.mutation(invites.createInviteLink, event);
    await join(1, 2);
    const [, second] = await run();
    const next = { tournamentId: second._id };
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...next,
      onDemand: false,
      startDate: Date.parse("2027-03-20T12:00Z"),
    });
    expect(await owner.query(invites.getInviteLink, next)).toBeNull();
    const code = await owner.mutation(invites.createInviteLink, next);
    // It opens for everyone, a player seated in the first included.
    for (const client of [t, t.withIdentity(playerIdentity(1))])
      expect(await client.query(invites.resolveJoinCode, { code })).toEqual({
        publicCode: second.publicCode,
        inviteCode: code,
      });
    expect(await owner.query(invites.getInviteLink, event)).toEqual({
      code: shared,
    });

    // Back in the run it shares the link again, and its own is gone for good.
    const back = (onDemand: boolean) =>
      owner.mutation(lifecycle.updateTournamentSetup, {
        ...next,
        onDemand,
        startDate: onDemand ? Date.now() : Date.parse("2027-03-20T12:00Z"),
      });
    await back(true);
    expect(await owner.query(invites.getInviteLink, next)).toEqual({
      code: shared,
    });
    await back(false);
    expect(await owner.query(invites.getInviteLink, next)).toBeNull();
    expect(await t.query(invites.resolveJoinCode, { code })).toBeNull();
  });

  test("a full later event leads to the next one only on the same day", async () => {
    const { t, owner, join, run, settle } = await setup({
      playerCapacity: 2,
      repeat: true,
    });
    await join(1, 2);
    const [, second] = await run();
    const next = { tournamentId: second._id };
    for (const n of [3, 4])
      await t
        .withIdentity(playerIdentity(n))
        .mutation(registrations.registerSelf, next);
    await settle();
    const [, , third] = await run();
    const leadsTo = async () =>
      (
        await t.query(lifecycle.getPublicTournament, {
          publicCode: second.publicCode,
        })
      )?.nextEvent?.publicCode;
    expect(await leadsTo()).toBe(third.publicCode);
    // Rewound today, it is still part of the evening.
    await owner.mutation(rounds.rewindLatestRound, next);
    expect(await leadsTo()).toBe(third.publicCode);
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...next,
      startDate: Date.parse("2027-03-20T12:00Z"),
    });
    expect(await leadsTo()).toBeUndefined();
  });

  test("a queue, personal invitations or a date rule it out", async () => {
    const { owner, event, read } = await setup({ repeat: true });
    for (const conflict of [{ inviteOnly: true }, { automaticWaitlist: true }])
      await expect(
        owner.mutation(lifecycle.updateTournamentSetup, {
          ...event,
          ...conflict,
        }),
      ).rejects.toThrow("Turn off Keep running first");
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      onDemand: false,
      startDate: Date.parse("2027-03-08T15:30Z"),
    });
    expect((await read()).onDemandRepeat).toBeUndefined();
    await expect(
      owner.mutation(lifecycle.updateTournamentSetup, {
        ...event,
        onDemandRepeat: true,
      }),
    ).rejects.toThrow("Only on-demand events");
  });

  test("a convention's next event stays on its schedule, and a pass covers later ones", async () => {
    const { t, owner, organizationId, settle } = await setup();
    const start = Date.now();
    const conventionId = await owner.mutation(
      api.conventions.lifecycle.createConvention,
      {
        organizationId,
        name: "Con",
        startDate: start,
        endDate: start + 86_400_000,
        playerCapacity: 100,
      },
    );
    await owner.mutation(api.conventions.lifecycle.publishConvention, {
      conventionId,
    });
    const tournamentId = await owner.mutation(
      api.conventions.events.createTournamentForConvention,
      {
        conventionId,
        name: "Draft #7",
        onDemand: true,
        onDemandRepeat: true,
        playerCapacity: 2,
        format: "standard",
        phases: [{ phaseOrder: 1, phaseRoundMode: "dynamic" }],
      },
    );
    await owner.mutation(lifecycle.publishTournament, { tournamentId });
    const pass = await t.run(
      async (ctx) => (await ctx.db.query("conventionTicketTypes").first())!._id,
    );
    const holder = t.withIdentity(playerIdentity(9));
    await holder.mutation(
      api.conventions.registrations.registerSelfForConvention,
      { conventionId, ticketTypeId: pass },
    );
    const run = () =>
      t.run((ctx) =>
        ctx.db
          .query("tournaments")
          .withIndex("by_onDemandSeries", (q) =>
            q.eq("onDemandSeries", tournamentId),
          )
          .take(5),
      );
    const fill = async (event: Id<"tournaments">, players: number[]) => {
      for (const n of players)
        await t
          .withIdentity(playerIdentity(n))
          .mutation(registrations.registerSelf, { tournamentId: event });
      await settle();
    };
    await fill(tournamentId, [1, 2]);
    await fill((await run())[1]._id, [3, 4]);
    const events = await run();
    expect(events.map(({ name }) => name)).toEqual([
      "Draft #7",
      "Draft #8",
      "Draft #9",
    ]);
    expect(events[2].conventionId).toBe(conventionId);

    // The pass changes only now, after every event in the run opened.
    const covered = async (included: number) => {
      await rawSeed(t, "include one event in the pass", (ctx) =>
        ctx.db.patch(pass, { includedTournamentIds: [events[included]._id] }),
      );
      return await Promise.all(
        events.map(
          async ({ publicCode }) =>
            (await holder.query(lifecycle.getPublicTournament, { publicCode }))
              ?.convention?.myBadgeCompsThisEvent,
        ),
      );
    };
    expect(await covered(0)).toEqual([true, true, true]);
    expect(await covered(1)).toEqual([false, true, true]);
    // An event that left the convention no longer lends its pass to the run.
    await rawSeed(t, "detach the included event", (ctx) =>
      ctx.db.patch(events[1]._id, { conventionId: undefined }),
    );
    expect((await covered(1))[2]).toBe(false);
  });
});
