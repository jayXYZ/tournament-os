import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  cancelRegistrationAsPlayer,
  organizerIdentity,
  playerIdentity,
  rawSeed,
  seedOrganizer,
  wholeDay,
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
        ? { onDemand: options.hours ?? today }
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
  // Its hours no longer rule it: it neither ends after them nor waits again.
  await expect(
    owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      onDemand: wholeDay(today.closesAt + 1),
    }),
  ).rejects.toThrow("The draft has started");
  await expect(
    owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      startDate: today.closesAt + 1,
    }),
  ).rejects.toThrow("its start can't change");
  vi.setSystemTime(today.closesAt + 1);
  await t.mutation(internal.tournaments.lifecycle.closeOnDemand, event);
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
      refundDeadline: null,
    });
  const { tournamentId } = await copyAt("2027-11-07T01:30:00.000");
  expect(
    (await t.run((ctx) => ctx.db.get("tournaments", tournamentId)))!.onDemand,
  ).toEqual(hours);
  await expect(copyAt("2027-11-07T01:45:00.000")).rejects.toThrow("repeated");
});

test("a waiting event stays in upcoming listings until its last start", async () => {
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
  // Open now means within its hours.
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
    const { join, read } = await at({
      opensAt: "2027-03-13T23:00Z",
      closesAt: "2027-03-14T22:00Z",
    });
    vi.setSystemTime(startOf("2027-03-14T06:30Z"));
    await join(1, 2, 3, 4);
    expect((await read()).lifecycle).toBe("in_progress");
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
    expect((await read()).lifecycle).toBe("registration");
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
    const { t, owner, event } = await setup({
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
    // Later sessions copy the hours of a draft that has already started.
    await rawSeed(t, "a seated first draft", (ctx) =>
      ctx.db.patch("tournaments", event.tournamentId, { draftStarted: true }),
    );
    await expect(
      owner.mutation(lifecycle.updateTournamentSetup, {
        ...event,
        timeZone: "UTC",
      }),
    ).rejects.toThrow("within a day");
  });

  test("an unfilled event is cancelled after its last start, and one under way isn't", async () => {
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
      await t.mutation(internal.tournaments.lifecycle.closeOnDemand, {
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

  test("the closing job runs by itself, and new hours replace it", async () => {
    const { t, owner, event, read } = await setup();
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      onDemand: wholeDay(startOf("2027-03-09T12:00Z")),
    });
    vi.advanceTimersByTime(today.closesAt + 1000 - Date.now());
    await t.finishInProgressScheduledFunctions();
    expect((await read()).lifecycle).toBe("registration");
    vi.advanceTimersByTime(2 * 86_400_000);
    await t.finishInProgressScheduledFunctions();
    expect((await read()).lifecycle).toBe("cancelled");
  });

  test("a full event held by check-in outlives its last start for the organizer", async () => {
    const { t, owner, event, tournamentId, join, read, settle } = await setup({
      playerCapacity: 3,
    });
    await owner.mutation(registrations.setCheckInEnabled, {
      ...event,
      enabled: true,
    });
    await join(1, 2, 3);
    vi.setSystemTime(today.closesAt + 1);
    await t.mutation(internal.tournaments.lifecycle.closeOnDemand, {
      tournamentId,
    });
    expect((await read()).lifecycle).toBe("registration");
    // Seats can't be added to it, and nothing starts it automatically.
    await expect(
      owner.mutation(lifecycle.updateTournamentSetup, {
        ...event,
        playerCapacity: 4,
      }),
    ).rejects.toThrow("last start has passed");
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
    ).rejects.toThrow("last start has passed");
    const board = await owner.query(rounds.getPairingsBoard, event);
    await expect(owner.mutation(rounds.startTournament, event)).rejects.toThrow(
      "last start passed before it filled",
    );
    await expect(
      owner.mutation(rounds.advance, {
        ...event,
        expectedTarget: board!.advanceTarget,
      }),
    ).rejects.toThrow("last start passed before it filled");
    await settle();
    expect((await read()).lifecycle).toBe("cancelled");
  });

  test("nothing starts an event by itself after its last start", async () => {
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
    await t.mutation(internal.tournaments.lifecycle.closeOnDemand, {
      tournamentId,
    });
    await settle();
    expect((await read()).lifecycle).toBe("registration");
    await owner.mutation(rounds.startTournament, event);
    expect((await read()).lifecycle).toBe("in_progress");
  });

  test("a meeting under way at the last start goes on, and its event can start", async () => {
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

  test("one save can give an event past its last start new hours and a draft", async () => {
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
      onDemand: wholeDay(Date.now()),
      format: "draft",
    });
    expect(await read()).toMatchObject({
      lifecycle: "registration",
      format: "draft",
      onDemand: { opensAt: today.closesAt + 1 },
    });
  });

  test("a full event with an earlier last start isn't started by the old one", async () => {
    const { t, owner, event, join, read, settle } = await setup({
      playerCapacity: 2,
    });
    const day = { ...today, closesAt: today.closesAt - 3_600_000 };
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      onDemand: day,
    });
    const checkIn = (enabled: boolean) =>
      owner.mutation(registrations.setCheckInEnabled, { ...event, enabled });
    await checkIn(true);
    await join(1, 2);
    expect((await read()).onDemand).toEqual(day);
    const runUntil = async (at: number) => {
      vi.advanceTimersByTime(at - Date.now());
      await t.finishInProgressScheduledFunctions();
      await settle();
    };
    await runUntil(day.closesAt + 1000);
    // Ready now, but past its last start, so the start is the organizer's.
    await checkIn(false);
    await runUntil(today.closesAt + 1000);
    expect((await read()).lifecycle).toBe("registration");
    await owner.mutation(rounds.startTournament, event);
    expect((await read()).lifecycle).toBe("in_progress");
  });

  test("a queue moves only once the event opens, and nobody starts it sooner", async () => {
    const { t, owner, event, tournamentId, join, read, settle } = await setup({
      playerCapacity: 2,
    });
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      automaticWaitlist: true,
    });
    // Holds the start while the event is full.
    const checkIn = (enabled: boolean) =>
      owner.mutation(registrations.setCheckInEnabled, { ...event, enabled });
    await checkIn(true);
    const [, , third] = await join(1, 2, 3);
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      onDemand: wholeDay(today.closesAt + 1),
    });
    await checkIn(false);
    await settle();
    await expect(owner.mutation(rounds.startTournament, event)).rejects.toThrow(
      "before it opens",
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
    ).rejects.toThrow("before it opens");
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

  test("a queue moves at once when the event moves back to now", async () => {
    const { t, owner, event, tournamentId, join, settle } = await setup({
      playerCapacity: 2,
    });
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      automaticWaitlist: true,
    });
    // Holds the start while the event is full.
    const checkIn = (enabled: boolean) =>
      owner.mutation(registrations.setCheckInEnabled, { ...event, enabled });
    await checkIn(true);
    const [, , third] = await join(1, 2, 3);
    const move = (onDemand: typeof today) =>
      owner.mutation(lifecycle.updateTournamentSetup, { ...event, onDemand });
    await move(wholeDay(today.closesAt + 1));
    await cancelRegistrationAsPlayer(
      t.withIdentity(playerIdentity(1)),
      tournamentId,
    );
    await settle();
    await move(today);
    await settle();
    expect(
      await t.run((ctx) => ctx.db.get("tournamentRegistrations", third)),
    ).toMatchObject({
      entryStatus: "confirmed",
    });
  });

  test("a payment offer keeps the event where the player can pay it", async () => {
    const { t, owner, event, tournamentId } = await setup();
    await rawSeed(t, "a waitlisted player was offered a seat", (ctx) =>
      ctx.db.patch("tournaments", tournamentId, {
        automaticWaitlist: true,
        openOffers: 1,
      }),
    );
    await expect(
      owner.mutation(lifecycle.updateTournamentSetup, {
        ...event,
        onDemand: wholeDay(today.closesAt + 1),
      }),
    ).rejects.toThrow("open payment offers");
  });

  test("a start before the event opens says so, even with nobody to play", async () => {
    const { owner, event } = await setup({
      hours: wholeDay(startOf("2027-03-09T12:00Z")),
    });
    await expect(owner.mutation(rounds.startTournament, event)).rejects.toThrow(
      "before it opens",
    );
  });

  test("a player meeting can't be seated before the event opens", async () => {
    const { t, owner, tournamentId } = await setup({
      playerMeeting: true,
      hours: wholeDay(startOf("2027-03-09T12:00Z")),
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
    ).rejects.toThrow("before it opens");
  });

  test("a filled test event waits until it opens, then starts", async () => {
    const { t, owner, event, read, settle } = await setup({
      playerCapacity: 2,
      hours: wholeDay(startOf("2027-03-08T12:00Z")),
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
