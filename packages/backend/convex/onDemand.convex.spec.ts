import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  cancelRegistrationAsPlayer,
  organizerDrop,
  organizerReinstate,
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
    draft?: boolean;
    publish?: boolean;
    isTestEvent?: boolean;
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
  return {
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

test("a draft event seats its pods when it fills, and undoing that hands it over", async () => {
  const { t, owner, event, tournamentId, join, read, settle } = await setup({
    playerCapacity: 2,
    draft: true,
  });
  await owner.mutation(registrations.setCheckInEnabled, {
    ...event,
    enabled: true,
  });
  const ids = await join(1, 2);
  expect((await read()).draftStarted).toBeUndefined();
  const before = Date.now();
  for (const registrationId of ids)
    await owner.mutation(registrations.setAttendance, {
      ...event,
      registrationId,
      expectedRevision: 0,
      decision: { kind: "checked_in" },
    });
  await settle();
  const seated = await read();
  expect(seated).toMatchObject({
    lifecycle: "registration",
    draftStarted: true,
  });
  expect(seated.startDate).toBeGreaterThanOrEqual(before);
  expect(seated.startDate).toBeLessThanOrEqual(Date.now());
  const { entries, audit } = await t.run(async (ctx) => ({
    entries: await ctx.db
      .query("tournamentRegistrations")
      .withIndex("by_tournamentId_and_tournamentStartDate", (q) =>
        q.eq("tournamentId", tournamentId),
      )
      .take(5),
    audit: (await ctx.db.query("tournamentAuditEvents").take(50)).filter(
      (row) => row.event.type === "draft_started",
    ),
  }));
  expect(entries.map((row) => row.tournamentStartDate)).toEqual(
    Array(2).fill(seated.startDate),
  );
  expect(audit).toMatchObject([
    { actorRole: "system", event: { playerCount: 2, podCount: 1 } },
  ]);
  // Its day no longer rules it: it neither ends with the day nor waits again.
  await expect(
    owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      onDemand: true,
    }),
  ).rejects.toThrow("The draft has started");
  await expect(
    owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      startDate: today.closesAt + 1,
    }),
  ).rejects.toThrow("its start can't change");
  // A copy still offers the day it ran on after its zone is corrected.
  const copiedFrom = async () =>
    (await owner.query(lifecycle.previewTournamentCopy, event)).start;
  const day = await copiedFrom();
  const { timeZone } = seated;
  for (const zone of ["America/Chicago", timeZone]) {
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      timeZone: zone,
    });
    expect(await copiedFrom()).toBe(day);
  }
  expect(await read()).toMatchObject({
    startDate: seated.startDate,
    onDemand: today,
  });
  vi.setSystemTime(today.closesAt + 1);
  await t.mutation(internal.tournaments.lifecycle.closeOnDemandDay, event);
  expect((await read()).lifecycle).toBe("registration");

  // Pairing round one keeps the time the pods sat down.
  const board = () => owner.query(rounds.getPairingsBoard, event);
  const advance = async () =>
    await owner.mutation(rounds.advance, {
      ...event,
      expectedTarget: (await board()).advanceTarget,
    });
  await advance();
  await advance();
  expect(await read()).toMatchObject({
    lifecycle: "in_progress",
    startDate: seated.startDate,
  });
  await owner.mutation(rounds.rewindLatestRound, event);
  const phase = (await board()).phases[0].phase;
  await owner.mutation(api.tournaments.draft.undoDraft, {
    phaseId: phase._id,
    expectedRevision: (await read()).progressionRevision ?? 0,
  });
  await settle();
  const undone = await read();
  expect(undone.lifecycle).toBe("registration");
  expect(undone.draftStarted).toBeUndefined();
  expect(undone.onDemand).toBeUndefined();
});

test("undoing the seating of an on-demand draft never seats it again", async () => {
  const { owner, event, join, read, settle } = await setup({
    playerCapacity: 2,
    draft: true,
  });
  await join(1, 2);
  expect((await read()).draftStarted).toBe(true);
  const board = await owner.query(rounds.getPairingsBoard, event);
  await owner.mutation(api.tournaments.draft.undoDraft, {
    phaseId: board.phases[0].phase._id,
    expectedRevision: board.tournament.progressionRevision ?? 0,
  });
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    name: "Pod again",
  });
  await settle();
  const undone = await read();
  expect(undone.draftStarted).toBeUndefined();
  expect(undone.onDemand).toBeUndefined();
});

test("reinstating the last player seats a full on-demand draft", async () => {
  const { owner, event, join, read, settle } = await setup({
    playerCapacity: 2,
    draft: true,
  });
  const [, dropped] = await join(1, 2);
  await organizerDrop(owner, dropped);
  const board = await owner.query(rounds.getPairingsBoard, event);
  await owner.mutation(api.tournaments.draft.undoDraft, {
    phaseId: board.phases[0].phase._id,
    expectedRevision: board.tournament.progressionRevision ?? 0,
  });
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    onDemand: true,
    startDate: Date.now(),
  });
  await settle();
  expect((await read()).draftStarted).toBeUndefined();
  await organizerReinstate(owner, dropped);
  await settle();
  expect((await read()).draftStarted).toBe(true);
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
  const { t, owner, event, tournamentId, read } = await setup({
    startDate: Date.parse("2027-03-08T15:30Z"),
  });
  await rawSeed(t, "a fee requires a connected Stripe account", async (ctx) => {
    await ctx.db.patch("tournaments", tournamentId, {
      entryFeeCents: 1000,
      refundDeadline: Date.parse("2027-03-08T12:00Z"),
    });
  });
  await expect(
    owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      onDemand: true,
      refundDeadline: Date.now(),
    }),
  ).rejects.toThrow("Remove the refund deadline");
  // Removed for the organizer, who can't edit it once anyone has paid.
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    onDemand: true,
  });
  expect((await read()).refundDeadline).toBeUndefined();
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

test("a copy reviewed before the switch to a midnight start is refused", async () => {
  const { owner, event } = await setup({ day: "2027-03-08T12:00Z" });
  const { revision } = await owner.query(
    lifecycle.previewTournamentCopy,
    event,
  );
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    onDemand: false,
    startDate: Date.parse("2027-03-08T00:00Z"),
  });
  expect(
    (await owner.query(lifecycle.previewTournamentCopy, event)).revision,
  ).not.toBe(revision);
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
    args: { view?: "open"; from?: number; to?: number; city?: string } = {},
    now = Date.now(),
  ) =>
    (
      await t.query(lifecycle.listPublicOnDemand, {
        view: "upcoming",
        ...args,
        now,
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
  // Filling it starts it and opens the next one.
  await join(1, 2, 3, 4);
  expect(await list()).toMatchObject([
    { name: "Pod #2", series: { publicCode, name: "Pod" } },
  ]);

  // Each viewer's day it touches finds it, and no other.
  expect(await list({ to: today.opensAt })).toHaveLength(0);
  const early = today.opensAt - 1;
  expect(await list({ to: early }, early)).toHaveLength(0);
  expect(await list({ to: today.opensAt }, early)).toHaveLength(1);
  expect(await list({ from: today.closesAt })).toHaveLength(1);
  expect(await list({ from: today.closesAt + 1 })).toHaveLength(0);
  expect(await list({}, today.closesAt + 1)).toHaveLength(0);
  expect(await list({ city: "Boston" })).toHaveLength(0);
  // Open now means today.
  expect(await list({ view: "open" })).toHaveLength(1);
  expect(await list({ view: "open" }, early)).toHaveLength(0);
  // Even under a day of the viewer's that is over, if the event began in it.
  const noon = today.opensAt + 12 * 3_600_000;
  expect(await list({ view: "open", to: noon }, noon + 1)).toHaveLength(1);
  // Nor is one that only invited players can enter.
  const { seriesId: listed } = await read();
  await owner.mutation(api.series.setRepeats, { ...event, repeats: false });
  await rawSeed(t, "make the open session invitation only", async (ctx) => {
    const open = await ctx.db
      .query("tournaments")
      .withIndex("by_seriesId", (q) => q.eq("seriesId", listed))
      .order("desc")
      .first();
    await ctx.db.patch("tournaments", open!._id, { inviteOnly: true });
  });
  expect(await list({ view: "open" })).toHaveLength(0);
  expect(await list()).toMatchObject([{ inviteOnly: true }]);
});

test("a player's day filter finds an on-demand event whose day ends after it", async () => {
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

  test("an unfilled event is cancelled when its day ends, and one under way isn't", async () => {
    for (const [players, lifecycle] of [
      [[1], "cancelled"],
      [[1, 2], "in_progress"],
    ] as const) {
      vi.setSystemTime(Date.parse("2027-03-07T15:30Z"));
      const { t, tournamentId, join, read, settle } = await setup({
        playerCapacity: 2,
      });
      await join(...players);
      vi.setSystemTime(today.closesAt + 1);
      await t.mutation(internal.tournaments.lifecycle.closeOnDemandDay, {
        tournamentId,
      });
      await settle();
      expect((await read()).lifecycle).toBe(lifecycle);
      const audit = await t.run(async (ctx) =>
        (await ctx.db.query("tournamentAuditEvents").take(50)).filter(
          (row) => row.event.type === "tournament_cancelled",
        ),
      );
      expect(audit).toMatchObject(
        lifecycle === "cancelled" ? [{ actorRole: "system" }] : [],
      );
    }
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
        .withIndex("by_tournamentId_and_phaseOrder", (q) =>
          q.eq("tournamentId", tournamentId),
        )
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
    await expect(
      owner.mutation(lifecycle.updateTournamentSetup, {
        ...event,
        format: "draft",
      }),
    ).rejects.toThrow("its player meeting has to stay");
    await owner.mutation(lifecycle.updateTournamentPhases, phases(true));
    await owner.mutation(rounds.startTournament, event);
    expect((await read()).lifecycle).toBe("in_progress");
  });

  test("one save can give an event whose day is over a new day and a draft", async () => {
    const { t, owner, event, tournamentId, join, read, settle } = await setup({
      playerMeeting: true,
    });
    await join(1, 2);
    const phase = await t.run((ctx) =>
      ctx.db
        .query("tournamentPhases")
        .withIndex("by_tournamentId_and_phaseOrder", (q) =>
          q.eq("tournamentId", tournamentId),
        )
        .first(),
    );
    await owner.mutation(api.tournaments.playerMeeting.startPlayerMeeting, {
      phaseId: phase!._id,
    });
    vi.advanceTimersByTime(today.closesAt + 1000 - Date.now());
    await settle();
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      startDate: Date.now(),
      format: "draft",
    });
    expect(await read()).toMatchObject({
      lifecycle: "registration",
      format: "draft",
      onDemand: { opensAt: today.closesAt + 1 },
    });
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
      (await t.run((ctx) => ctx.db.get("tournamentRegistrations", third)))!
        .entryStatus;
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
    expect(
      await t.run((ctx) => ctx.db.get("tournamentRegistrations", third)),
    ).toMatchObject({
      entryStatus: "confirmed",
    });
  });

  test("a payment offer keeps the event where the player can pay it", async () => {
    const { t, owner, event, tournamentId } = await setup({
      startDate: startOf("2027-03-20T12:00Z"),
    });
    await rawSeed(t, "a waitlisted player was offered a seat", (ctx) =>
      ctx.db.patch("tournaments", tournamentId, {
        automaticWaitlist: true,
        openOffers: 1,
      }),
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
        .withIndex("by_tournamentId_and_phaseOrder", (q) =>
          q.eq("tournamentId", tournamentId),
        )
        .first(),
    );
    await expect(
      owner.mutation(api.tournaments.playerMeeting.startPlayerMeeting, {
        phaseId: phase!._id,
      }),
    ).rejects.toThrow("before its day");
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
