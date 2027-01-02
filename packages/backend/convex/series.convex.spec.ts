import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { api, internal } from "./_generated/api";
import {
  organizerIdentity,
  playerIdentity,
  rawSeed,
  seedOrganizer,
  wholeDay,
  patchTournament,
  tournamentState,
  seedSeatsTaken,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

const { invites, lifecycle, registrations, rounds } = api.tournaments;

const today = {
  opensAt: Date.parse("2027-03-07T00:00Z"),
  closesAt: Date.parse("2027-03-08T00:00Z") - 1,
};
const nextWeek = Date.parse("2027-03-14T15:30Z");

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.parse("2027-03-07T15:30Z"));
});
afterEach(() => {
  vi.useRealTimers();
});

// An on-demand event of two-player sessions that keeps running and needs no
// check-in, unless told otherwise.
async function setup(
  options: {
    onDemand?: boolean;
    repeats?: boolean;
    startDate?: number;
    name?: string;
    draft?: boolean;
    isTestEvent?: boolean;
    publish?: boolean;
    checkIn?: boolean;
  } = {},
) {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const owner = t.withIdentity(organizerIdentity);
  const onDemand = options.onDemand ?? true;
  const tournamentId = await owner.mutation(
    lifecycle.createTournamentWithPhases,
    {
      organizationId,
      name: options.name ?? "Pod",
      isTestEvent: options.isTestEvent,
      ...(onDemand
        ? { onDemand: wholeDay(options.startDate ?? Date.now()) }
        : { startDate: options.startDate ?? Date.now() }),
      repeats: onDemand ? (options.repeats ?? true) : undefined,
      playerCapacity: 2,
      format: options.draft ? "draft" : "standard",
      phases: [{ phaseOrder: 1, phaseRoundMode: "dynamic" }],
    },
  );
  const event = { tournamentId };
  if (onDemand && !options.checkIn && !options.isTestEvent)
    await owner.mutation(registrations.setCheckInEnabled, {
      ...event,
      enabled: false,
    });
  if (options.publish !== false)
    await owner.mutation(lifecycle.publishTournament, event);
  const as = (n: number) => t.withIdentity(playerIdentity(n));
  // Runs the work due now without reaching the event's last start.
  const settle = async () => {
    for (let i = 0; i < 30; i++) {
      vi.advanceTimersByTime(1);
      await t.finishInProgressScheduledFunctions();
    }
  };
  async function join(...players: number[]) {
    for (const n of players)
      await as(n).mutation(registrations.registerSelf, event);
    await settle();
  }
  // Adds a player who has an account but has yet to claim the seat.
  async function addGuest(n: number) {
    await as(n).mutation(api.users.upsertMe, {});
    await owner.mutation(registrations.enrollPlayer, {
      ...event,
      email: playerIdentity(n).email,
    });
    await settle();
  }
  const read = async (id = tournamentId) =>
    (await t.run((ctx) => tournamentState(ctx, id)))!;
  // As stored, so that it can be inserted again.
  const stored = async (id = tournamentId) =>
    (await t.run((ctx) => ctx.db.get("tournaments", id)))!;
  const series = async () => {
    const { seriesId } = await read();
    return seriesId
      ? await t.run((ctx) => ctx.db.get("eventSeries", seriesId))
      : null;
  };
  // Oldest first, without the line.
  const sessions = async () => {
    const parent = await series();
    return await t.run(async (ctx) => {
      const rows = await ctx.db
        .query("tournaments")
        .withIndex("by_seriesId", (q) => q.eq("seriesId", parent!._id))
        .take(10);
      return await Promise.all(
        rows
          .filter((row) => !row.onDemand)
          .map(async (row) => (await tournamentState(ctx, row._id))!),
      );
    });
  };
  return {
    t,
    owner,
    organizationId,
    tournamentId,
    event,
    as,
    settle,
    join,
    addGuest,
    read,
    stored,
    series,
    sessions,
  };
}

describe("an on-demand event's sessions", () => {
  test("each has the line's settings and a code of its own", async () => {
    const { t, owner, event, tournamentId, join, read, sessions } =
      await setup();
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      format: "modern",
      decklistRequired: true,
      enforceDecklistLegality: false,
      entryFeeCents: 0,
    });
    await owner.mutation(lifecycle.updateTournamentPhases, {
      ...event,
      phases: [
        {
          phaseOrder: 1,
          phaseType: "swiss",
          phaseRoundMode: "dynamic",
          powerPairFinalRound: false,
        },
      ],
    });
    await join(1, 2, 3, 4);
    const line = await read();
    const [first, second, ...rest] = await sessions();
    expect(rest).toEqual([]);
    for (const [index, session] of [first, second].entries())
      expect(session).toMatchObject({
        name: `Pod #${index + 1}`,
        lifecycle: "in_progress",
        confirmedRegistrationCount: 2,
        playerCapacity: 2,
        format: "modern",
        decklistRequired: true,
        autoPublishPairings: true,
        organizationId: line.organizationId,
      });
    expect(
      new Set([line, first, second].map((row) => row.publicCode)).size,
    ).toBe(3);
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
    expect(phases.map((phase) => phase.powerPairFinalRound)).toEqual([false]);
    expect(audit.map((row) => row.actorRole)).toEqual(["system", "system"]);
  });

  test("changing the line changes only the sessions after it", async () => {
    const { owner, event, join, sessions } = await setup();
    await join(1, 2);
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      name: "Late pod",
      format: "legacy",
    });
    await join(3, 4);
    expect(await sessions()).toMatchObject([
      { name: "Pod #1", format: "standard" },
      { name: "Late pod #2", format: "legacy" },
    ]);
  });

  test("turning Keep running on gives those already waiting a session", async () => {
    const { owner, join, sessions, settle } = await setup({
      checkIn: true,
      repeats: false,
    });
    await join(1, 2, 3, 4);
    const [first, ...others] = await sessions();
    expect(others).toEqual([]);
    // From the session's own page too.
    await owner.mutation(api.series.setRepeats, {
      tournamentId: first._id,
      repeats: true,
    });
    await settle();
    expect(await sessions()).toHaveLength(2);
  });

  test("only organizers can turn it on or off", async () => {
    const { event, as, join } = await setup();
    await join(1);
    await expect(
      as(1).mutation(api.series.setRepeats, { ...event, repeats: false }),
    ).rejects.toThrow();
    await expect(
      as(1).query(api.series.forTournament, event),
    ).rejects.toThrow();
  });

  test("closing the line leaves its sessions alone, and it can't reopen", async () => {
    const { owner, event, as, join, sessions, settle } = await setup({
      checkIn: true,
    });
    await join(1, 2, 3);
    await owner.mutation(lifecycle.cancelTournament, event);
    await settle();
    const [{ _id }] = await sessions();
    await expect(
      owner.mutation(api.series.setRepeats, { ...event, repeats: true }),
    ).rejects.toThrow("line has closed");
    await expect(
      owner.mutation(api.series.createSession, event),
    ).rejects.toThrow("no open line");
    for (const n of [1, 2])
      await as(n).mutation(api.tournaments.player.checkInSelf, {
        tournamentId: _id,
      });
    await settle();
    expect(await sessions()).toMatchObject([{ lifecycle: "in_progress" }]);
  });

  test("cancelling a session lets go of its players, and the line goes on", async () => {
    const { owner, join, read, series, sessions, settle } = await setup({
      checkIn: true,
    });
    await join(1, 2);
    await owner.mutation(lifecycle.cancelTournament, {
      tournamentId: (await sessions())[0]._id,
    });
    await settle();
    expect((await series())!.repeats).toBe(true);
    expect(await read()).toMatchObject({
      lifecycle: "upcoming",
      confirmedRegistrationCount: 0,
    });
    // Its number isn't used again.
    await join(1, 2);
    expect((await sessions()).map((row) => [row.name, row.lifecycle])).toEqual([
      ["Pod #1", "cancelled"],
      ["Pod #2", "upcoming"],
    ]);
  });

  test("cancelling the last session of a line that doesn't keep running lets another form", async () => {
    const { owner, join, sessions, settle } = await setup({
      checkIn: true,
      repeats: false,
    });
    await join(1, 2, 3, 4);
    await owner.mutation(lifecycle.cancelTournament, {
      tournamentId: (await sessions())[0]._id,
    });
    await settle();
    expect((await sessions()).map((row) => row.lifecycle)).toEqual([
      "cancelled",
      "upcoming",
    ]);
  });

  test("one that can't start by itself doesn't hold up the next", async () => {
    const { t, owner, event, join, sessions, as, settle } = await setup({
      checkIn: true,
    });
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      playerCapacity: 4,
    });
    await join(1, 2, 3, 4);
    const [{ _id }] = await sessions();
    const entries = await t.run((ctx) =>
      ctx.db
        .query("tournamentRegistrations")
        .withIndex("by_tournamentId_and_participantId", (q) =>
          q.eq("tournamentId", _id),
        )
        .take(4),
    );
    // Two of the four must meet, and can't sit at two tables.
    for (const [index, entry] of entries.entries())
      await owner.mutation(registrations.setFixedTable, {
        registrationId: entry._id,
        table: index + 1,
        expectedTable: null,
      });
    for (const n of [1, 2, 3, 4])
      await as(n).mutation(api.tournaments.player.checkInSelf, {
        tournamentId: _id,
      });
    await settle();
    await join(5, 6, 7, 8);
    expect(await sessions()).toMatchObject([
      { name: "Pod #1", lifecycle: "upcoming", confirmedRegistrationCount: 4 },
      { name: "Pod #2", lifecycle: "upcoming", confirmedRegistrationCount: 4 },
    ]);
  });

  test("undoing a start leaves the line running", async () => {
    const { owner, join, series, sessions, settle } = await setup();
    await join(1, 2);
    await owner.mutation(rounds.rewindLatestRound, {
      tournamentId: (await sessions())[0]._id,
    });
    await settle();
    await join(3, 4);
    expect((await sessions()).map((row) => row.lifecycle)).toEqual([
      "upcoming",
      "in_progress",
    ]);
    expect((await series())!.repeats).toBe(true);
  });

  test("the line decides what is shared, whichever session the organizer is on", async () => {
    const { owner, event, tournamentId, join, sessions } = await setup();
    await join(1, 2);
    const session = { tournamentId: (await sessions())[0]._id };
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      name: "Evening pod",
    });
    await owner.mutation(lifecycle.updateTournamentVisibility, {
      ...event,
      visibility: "private",
    });
    const about = () => owner.query(api.series.forTournament, session);
    expect(await about()).toMatchObject({
      name: "Evening pod",
      repeats: true,
      repeatHours: today,
      line: { _id: tournamentId, lifecycle: "upcoming" },
      newest: { _id: tournamentId, visibility: "private" },
      registering: { _id: tournamentId },
      upcoming: [],
    });
    await owner.mutation(lifecycle.cancelTournament, event);
    expect(await about()).toMatchObject({
      line: { _id: tournamentId, lifecycle: "cancelled" },
      newest: { _id: tournamentId },
      registering: null,
    });
  });

  test("personal invitations rule out Keep running", async () => {
    const { owner, event } = await setup();
    const setRepeats = (repeats: boolean) =>
      owner.mutation(api.series.setRepeats, { ...event, repeats });
    const setInviteOnly = (inviteOnly: boolean) =>
      owner.mutation(lifecycle.updateTournamentSetup, { ...event, inviteOnly });
    await expect(setInviteOnly(true)).rejects.toThrow(
      "Turn off Keep running first",
    );
    await setRepeats(false);
    await setInviteOnly(true);
    await expect(setRepeats(true)).rejects.toThrow("Invite only for Pod first");
    await setInviteOnly(false);
    await setRepeats(true);
  });

  test("a paid one is created only while the organization can be paid", async () => {
    const { t, owner, organizationId, event, read, sessions, settle } =
      await setup();
    const { createdBy } = await read();
    const account = await rawSeed(t, "payouts without Stripe", (ctx) =>
      ctx.db.insert("organizationStripeAccounts", {
        organizationId,
        stripeAccountId: "acct_test_series",
        country: "us",
        transfersCapabilityStatus: "active",
        payoutsReady: true,
        createdBy,
        updatedAt: Date.now(),
      }),
    );
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      entryFeeCents: 1500,
    });
    // Staff take these players' money themselves.
    const addPlayer = async (n: number) => {
      await owner.mutation(registrations.addGuest, {
        ...event,
        displayName: `Player ${n}`,
      });
      await settle();
    };
    for (const n of [1, 2]) await addPlayer(n);
    expect(await sessions()).toMatchObject([{ entryFeeCents: 1500 }]);
    const setReady = (payoutsReady: boolean) =>
      rawSeed(t, "change payouts", (ctx) =>
        ctx.db.patch("organizationStripeAccounts", account, { payoutsReady }),
      );
    await setReady(false);
    for (const n of [3, 4]) await addPlayer(n);
    expect(await sessions()).toHaveLength(1);
    await expect(
      owner.mutation(api.series.createSession, event),
    ).rejects.toThrow("Stripe account");
    await setReady(true);
    await owner.mutation(api.series.createSession, event);
    await settle();
    expect(await sessions()).toHaveLength(2);
  });

  test("an inactive organization creates none", async () => {
    const { t, organizationId, tournamentId, as, event, sessions } =
      await setup();
    for (const n of [1, 2])
      await as(n).mutation(registrations.registerSelf, event);
    await t.run((ctx) =>
      ctx.db.patch("organizations", organizationId, { status: "archived" }),
    );
    await t.mutation(internal.series.seat, { lineId: tournamentId });
    expect(await sessions()).toEqual([]);
  });

  test("a convention's sessions stay on its schedule", async () => {
    const { t, owner, as, organizationId, settle } = await setup();
    const conventionId = await owner.mutation(
      api.conventions.lifecycle.createConvention,
      {
        organizationId,
        name: "Con",
        startDate: Date.now(),
        endDate: Date.now() + 86_400_000,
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
        name: "Draft",
        onDemand: today,
        repeats: true,
        playerCapacity: 2,
        format: "standard",
        phases: [{ phaseOrder: 1, phaseRoundMode: "dynamic" }],
      },
    );
    await owner.mutation(lifecycle.publishTournament, { tournamentId });
    const fill = async (...players: number[]) => {
      for (const n of players)
        await as(n).mutation(registrations.registerSelf, { tournamentId });
      await settle();
    };
    await fill(1, 2);
    const newest = () =>
      t.run((ctx) => ctx.db.query("tournaments").order("desc").first());
    expect(await newest()).toMatchObject({ name: "Draft #1", conventionId });
    const attached = await t.run(async (ctx) =>
      (await ctx.db.query("conventionAuditEvents").take(50)).filter(
        (row) => row.event.type === "tournament_attached",
      ),
    );
    expect(attached.map((row) => row.actorRole)).toEqual([
      "organizer",
      "system",
    ]);
    for (const n of [3, 4])
      await as(n).mutation(registrations.registerSelf, { tournamentId });
    await t.run((ctx) =>
      ctx.db.patch("conventions", conventionId, { lifecycle: "completed" }),
    );
    await settle();
    expect((await newest())?.name).toBe("Draft #1");
    await expect(
      owner.mutation(api.series.createSession, { tournamentId }),
    ).rejects.toThrow("is over");
  });
});

describe("a series' own link", () => {
  test("each code always opens the page it was printed for", async () => {
    const { t, as, join, read, series, sessions } = await setup();
    const parent = (await series())!;
    await join(1, 2);
    const line = await read();
    const [first] = await sessions();
    for (const client of [t, as(1), as(3)]) {
      const opens = (code: string) =>
        client.query(invites.resolveJoinCode, { code });
      for (const { publicCode } of [line, first])
        expect(await opens(publicCode)).toEqual({ publicCode });
      expect(await opens(parent.publicCode)).toEqual({
        seriesCode: parent.publicCode,
      });
    }
    for (const { publicCode } of [line, first]) {
      const page = await t.query(lifecycle.getPublicTournament, { publicCode });
      expect(page?.series).toEqual({ publicCode: parent.publicCode });
    }
  });

  test("the page shows the line, a player's place in it and their seat", async () => {
    const { t, as, join, addGuest, read, series, sessions } = await setup({
      checkIn: true,
    });
    const { publicCode } = (await series())!;
    await join(1, 2);
    await addGuest(3);
    const [first] = await sessions();
    const page = async (client: { query: typeof t.query }) =>
      (await client.query(api.series.get, { publicCode }))!;
    expect(await page(t)).toMatchObject({
      name: "Pod",
      publicCode,
      line: {
        publicCode: (await read()).publicCode,
        lifecycle: "upcoming",
        registeredCount: 1,
        playerCapacity: 2,
        place: null,
        canClaim: false,
        checkInMinutes: 5,
        repeats: true,
      },
      sessions: [
        {
          publicCode: first.publicCode,
          name: "Pod #1",
          lifecycle: "upcoming",
          forming: true,
          checkedIn: false,
        },
      ],
    });
    expect((await page(t)).sessions[0].checkInBy).toBeUndefined();
    expect((await page(as(1))).sessions[0]).toMatchObject({
      entryStatus: "confirmed",
      checkInBy: expect.any(Number),
      checkedIn: false,
    });
    await as(1).mutation(api.tournaments.player.checkInSelf, {
      tournamentId: first._id,
    });
    const own = (await page(as(1))).sessions[0];
    expect(own.checkedIn).toBe(true);
    expect(own.checkInBy).toBeUndefined();
    expect((await page(as(3))).line).toMatchObject({ canClaim: true });
    await as(4).mutation(registrations.registerSelf, {
      tournamentId: (await read())._id,
    });
    expect((await page(as(4))).line).toMatchObject({
      entryStatus: "confirmed",
      place: 2,
    });
  });

  test("a closed line leaves the page to its sessions", async () => {
    const { t, owner, event, join, series } = await setup();
    const { publicCode } = (await series())!;
    await join(1, 2);
    await owner.mutation(lifecycle.cancelTournament, event);
    expect(await t.query(api.series.get, { publicCode })).toMatchObject({
      name: "Pod",
      line: null,
      sessions: [{ name: "Pod #1" }],
    });
  });

  test("a session links to its series only when the viewer could open more there", async () => {
    const { owner, as, t, event, join, series, sessions } = await setup();
    await join(1, 2);
    const [{ publicCode }] = await sessions();
    const parent = (await series())!.publicCode;
    const link = async (n?: number, inviteCode?: string) =>
      (
        await (n ? as(n) : t).query(lifecycle.getPublicTournament, {
          publicCode,
          inviteCode,
        })
      )?.series;
    expect(await link()).toEqual({ publicCode: parent });
    await owner.mutation(lifecycle.updateTournamentVisibility, {
      ...event,
      visibility: "private",
    });
    expect(await link(3)).toBeNull();
    const code = await owner.mutation(invites.createInviteLink, event);
    expect(await link(3, code)).toEqual({
      publicCode: parent,
      inviteCode: code,
    });
    await owner.mutation(invites.regenerateInviteLink, event);
    expect(await link(3, code)).toBeNull();
  });

  test("a session with room stays listed however many full ones follow it", async () => {
    const { t, join, series, sessions, stored } = await setup({
      checkIn: true,
    });
    const { publicCode } = (await series())!;
    await join(1, 2);
    const first = await stored((await sessions())[0]._id);
    await rawSeed(t, "a long day of full sessions", async (ctx) => {
      const { _id, _creationTime, ...copy } = first;
      await seedSeatsTaken(ctx, first, 1);
      for (let i = 0; i < 60; i++) {
        const id = await ctx.db.insert("tournaments", {
          ...copy,
          publicCode: `X${i}`,
        });
        await seedSeatsTaken(ctx, { ...copy, _id: id }, copy.playerCapacity);
      }
    });
    const page = await t.query(api.series.get, { publicCode });
    expect(page?.sessions).toHaveLength(51);
    expect(page?.sessions.at(-1)?._id).toBe(first._id);
  });

  test("finished sessions stay listed behind private ones, ten at most", async () => {
    const { t, join, series, sessions, stored } = await setup();
    const { publicCode } = (await series())!;
    await join(1, 2);
    const first = await stored((await sessions())[0]._id);
    const add = (count: number, visibility: "public" | "private") =>
      rawSeed(t, `${count} finished ${visibility} sessions`, async (ctx) => {
        await ctx.db.patch("tournaments", first._id, {
          lifecycle: "completed",
        });
        const { _id, _creationTime, ...copy } = first;
        for (let i = 0; i < count; i++)
          await ctx.db.insert("tournaments", {
            ...copy,
            publicCode: `${visibility}${i}`,
            lifecycle: "completed",
            registration: "closed",
            visibility,
          });
      });
    const ids = async () =>
      (await t.query(api.series.get, { publicCode }))?.sessions.map(
        (session) => session._id,
      );
    await add(20, "private");
    expect(await ids()).toEqual([first._id]);
    await add(12, "public");
    expect(await ids()).toHaveLength(10);
  });

  test("a free seat held for the queue says so", async () => {
    const { t, owner, event, tournamentId, series } = await setup({
      onDemand: false,
    });
    await owner.mutation(api.series.addTimes, {
      ...event,
      startDates: [nextWeek],
    });
    const { publicCode } = (await series())!;
    const busy = async () =>
      (await t.query(api.series.get, { publicCode }))?.sessions[0].queueBusy;
    expect(await busy()).toBe(false);
    await rawSeed(t, "a seat offered to the queue", (ctx) =>
      patchTournament(ctx, tournamentId, {
        automaticWaitlist: true,
        confirmedRegistrationCount: 1,
        openOffers: 1,
      }),
    );
    expect(await busy()).toBe(true);
  });

  test("a player's own session stays listed however many follow it", async () => {
    const { t, as, owner, event, join, series, sessions } = await setup();
    const { publicCode } = (await series())!;
    await join(1, 2);
    const [first] = await sessions();
    await owner.mutation(lifecycle.updateTournamentVisibility, {
      ...event,
      visibility: "private",
    });
    await rawSeed(t, "a long day of private sessions", async (ctx) => {
      const { _id, _creationTime, ...copy } = (await ctx.db.get(
        "tournaments",
        first._id,
      ))!;
      for (let i = 0; i < 60; i++)
        await ctx.db.insert("tournaments", {
          ...copy,
          publicCode: `X${i}`,
          visibility: "private",
        });
      await ctx.db.patch("tournaments", _id, { visibility: "private" });
    });
    const page = await as(1).query(api.series.get, { publicCode });
    expect(page?.sessions.map((row) => row._id)).toContain(first._id);
    expect(
      await as(1).query(invites.resolveJoinCode, { code: publicCode }),
    ).toEqual({ seriesCode: publicCode });
  });

  test("a draft or unknown series opens nothing", async () => {
    const { t, owner, event, series } = await setup({ publish: false });
    const { publicCode } = (await series())!;
    expect(await t.query(api.series.get, { publicCode })).toBeNull();
    expect(
      await t.query(invites.resolveJoinCode, { code: publicCode }),
    ).toBeNull();
    expect(await t.query(api.series.get, { publicCode: "ZZZZZZ" })).toBeNull();
    expect(await owner.query(api.series.forTournament, event)).toMatchObject({
      name: "Pod",
      publicCode,
      repeats: true,
    });
  });

  test("one invite link opens the line and every private session until it is replaced", async () => {
    const { owner, as, event, settle, series, sessions } = await setup();
    const { publicCode } = (await series())!;
    await owner.mutation(lifecycle.updateTournamentVisibility, {
      ...event,
      visibility: "private",
    });
    const code = await owner.mutation(invites.createInviteLink, event);
    for (const n of [1, 2])
      await as(n).mutation(registrations.registerSelf, {
        ...event,
        inviteCode: code,
      });
    await settle();
    const [first] = await sessions();
    expect(first.visibility).toBe("private");
    const session = { tournamentId: first._id };
    const late = as(3);
    expect(
      await late.query(invites.resolveJoinCode, { code: publicCode }),
    ).toBeNull();
    expect(await late.query(invites.resolveJoinCode, { code })).toEqual({
      seriesCode: publicCode,
      inviteCode: code,
    });
    const page = await late.query(api.series.get, {
      publicCode,
      inviteCode: code,
    });
    expect(page).toMatchObject({
      line: { lifecycle: "upcoming" },
      sessions: [{ name: "Pod #1" }],
    });
    // Without the link, a player sees only the session they are in.
    const own = await as(1).query(api.series.get, { publicCode });
    expect(own?.sessions.map((row) => row.name)).toEqual(["Pod #1"]);
    await expect(
      late.mutation(registrations.registerSelf, event),
    ).rejects.toThrow();
    await late.mutation(registrations.registerSelf, {
      ...event,
      inviteCode: code,
    });

    // Rotating or removing it from any session changes the one link.
    expect(await owner.query(invites.getInviteLink, session)).toEqual({ code });
    const rotated = await owner.mutation(invites.regenerateInviteLink, session);
    expect(await owner.query(invites.getInviteLink, event)).toEqual({
      code: rotated,
    });
    expect(await as(4).query(invites.resolveJoinCode, { code })).toBeNull();
    await owner.mutation(invites.disableInviteLink, event);
    expect(await owner.query(invites.getInviteLink, session)).toBeNull();
  });
});

test("a copy starts its own series that repeats like the original", async () => {
  const { t, owner, event, series } = await setup();
  const preview = () => owner.query(lifecycle.previewTournamentCopy, event);
  const { revision } = await preview();
  // Turning it off since the copy was reviewed means reviewing it again.
  await owner.mutation(api.series.setRepeats, { ...event, repeats: false });
  expect((await preview()).revision).not.toBe(revision);
  await owner.mutation(api.series.setRepeats, { ...event, repeats: true });
  const { publicCode } = await owner.mutation(lifecycle.cloneTournament, {
    ...event,
    revision,
    hours: {
      opensAt: "2027-03-14T10:00:00.000",
      closesAt: "2027-03-14T20:00:00.000",
    },
    decklistDeadline: null,
    registrationClosesAt: null,
    refundDeadline: null,
  });
  const copy = await t.run(async (ctx) => {
    const tournament = await ctx.db
      .query("tournaments")
      .withIndex("by_publicCode", (q) => q.eq("publicCode", publicCode))
      .unique();
    return await ctx.db.get("eventSeries", tournament!.seriesId!);
  });
  expect(copy!._id).not.toBe((await series())!._id);
  expect(copy!.repeats).toBe(true);
});

test("deleting a test session that hasn't started lets the next one form", async () => {
  const { owner, event, join, sessions, settle } = await setup({
    isTestEvent: true,
    repeats: false,
  });
  await owner.mutation(registrations.setCheckInEnabled, {
    ...event,
    enabled: true,
  });
  await join(1, 2, 3, 4);
  const [{ _id: tournamentId }, ...others] = await sessions();
  expect(others).toEqual([]);
  await owner.mutation(lifecycle.deleteTournament, { tournamentId });
  await settle();
  const [next] = await sessions();
  expect(next._id).not.toBe(tournamentId);
  expect(next.formingFrom).toBeDefined();
});

test("deleting a test event's line leaves its sessions playing", async () => {
  const { t, owner, as, event, tournamentId, join, read, series, settle } =
    await setup({ isTestEvent: true });
  await join(1, 2, 3, 4);
  await owner.mutation(registrations.setCheckInEnabled, {
    ...event,
    enabled: true,
  });
  await join(5, 6);
  const { _id: seriesId } = (await series())!;
  await owner.mutation(lifecycle.deleteTournament, event);
  await settle();
  const left = await t.run((ctx) =>
    ctx.db
      .query("tournaments")
      .withIndex("by_seriesId", (q) => q.eq("seriesId", seriesId))
      .take(10),
  );
  expect(left.map((row) => row._id)).not.toContain(tournamentId);
  expect(left).toHaveLength(3);
  expect(
    await owner.query(api.series.forTournament, { tournamentId: left[0]._id }),
  ).toMatchObject({ line: null });
  // One still checking in goes on to play.
  const forming = { tournamentId: left[2]._id };
  for (const n of [5, 6])
    await as(n).mutation(api.tournaments.player.checkInSelf, forming);
  await settle();
  expect((await read(forming.tournamentId)).lifecycle).toBe("in_progress");
});

test("deleting the last session deletes its series and invite link", async () => {
  const { t, owner, event } = await setup({ publish: false });
  await owner.mutation(invites.createInviteLink, event);
  await owner.mutation(lifecycle.deleteTournament, event);
  const left = await t.run(async (ctx) => [
    await ctx.db.query("eventSeries").first(),
    await ctx.db.query("eventSeriesInvites").first(),
  ]);
  expect(left).toEqual([null, null]);
});

describe("organizer review and suspension", () => {
  async function decided(options: Parameters<typeof setup>[0] = {}) {
    const context = await setup(options);
    const { t, organizationId } = context;
    const by = { organizationId, reviewer: "Operator" };
    const reviews = internal.organizationReviews;
    const inviteCode = await context.owner.mutation(
      invites.createInviteLink,
      context.event,
    );
    return {
      ...context,
      inviteCode,
      suspend: () => t.mutation(reviews.suspend, { ...by, reason: "Misuse" }),
      reinstate: () => t.mutation(reviews.reinstate, by),
      review: (reviewStatus: "unreviewed" | "rejected") =>
        rawSeed(t, "the operator has not approved this name", (ctx) =>
          ctx.db.patch("organizations", organizationId, { reviewStatus }),
        ),
    };
  }

  test("a full line waits out a suspension, then its session starts", async () => {
    const context = await decided();
    const { as, event, settle, read, sessions } = context;
    for (const n of [1, 2])
      await as(n).mutation(registrations.registerSelf, event);
    await context.suspend();
    await settle();
    expect(await read()).toMatchObject({
      lifecycle: "upcoming",
      suspended: true,
    });
    expect(await sessions()).toEqual([]);

    await context.reinstate();
    await settle();
    expect(await sessions()).toMatchObject([{ lifecycle: "in_progress" }]);
  });

  // The sweep only revisits marked events, so one it hasn't reached yet has to
  // be marked by whatever the suspension stopped.
  test("a start refused before the sweep arrives is not lost", async () => {
    const context = await decided();
    const { t, as, event, tournamentId, read, sessions, settle } = context;
    for (const n of [1, 2])
      await as(n).mutation(registrations.registerSelf, event);
    await t.mutation(internal.series.seat, { lineId: tournamentId });
    const [{ _id }] = await sessions();
    await context.suspend();
    await rawSeed(t, "a session the sweep has not reached", (ctx) =>
      ctx.db.patch("tournaments", _id, { suspended: undefined }),
    );
    await t.mutation(internal.series.start, { tournamentId: _id });
    expect(await read(_id)).toMatchObject({
      lifecycle: "upcoming",
      suspended: true,
    });
    await context.reinstate();
    await settle();
    expect((await read(_id)).lifecycle).toBe("in_progress");
  });

  test("a line still closes after its last start during a suspension", async () => {
    const context = await decided();
    const { join, read, settle } = context;
    await join(1);
    await context.suspend();
    await settle();
    vi.setSystemTime(today.closesAt + 1);
    await context.t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await read()).lifecycle).toBe("cancelled");
  });

  test("a suspended series opens only for the players in it", async () => {
    const context = await decided();
    const { as, owner, tournamentId, inviteCode, join, series } = context;
    await join(1);
    const { publicCode } = (await series())!;
    const page = (viewer: typeof owner) =>
      viewer.query(api.series.get, { publicCode, inviteCode });
    const resolve = (code: string) =>
      as(2).query(invites.resolveJoinCode, { code });
    expect(await page(as(2))).toMatchObject({
      organizationName: "Test Org",
      organizerReviewed: true,
      suspended: false,
    });

    await context.suspend();
    // At once, without waiting for scheduled work.
    await expect(
      as(2).mutation(registrations.registerSelf, { tournamentId, inviteCode }),
    ).rejects.toThrow("not open for registration");
    for (const stranger of [as(2), owner])
      expect(await page(stranger)).toBeNull();
    expect(await resolve(inviteCode)).toBeNull();
    expect(await resolve(publicCode)).toBeNull();
    expect(await page(as(1))).toMatchObject({
      organizationName: null,
      suspended: true,
      line: { entryStatus: "confirmed" },
      sessions: [],
    });

    await context.reinstate();
    await context.settle();
    expect(await resolve(inviteCode)).toMatchObject({ seriesCode: publicCode });
  });

  test("an unreviewed organizer's private series is labelled, and a rejected one opens nothing more", async () => {
    const context = await decided();
    const { owner, event, as, inviteCode } = context;
    await owner.mutation(lifecycle.updateTournamentVisibility, {
      ...event,
      visibility: "private",
    });
    await context.review("unreviewed");
    const { publicCode } = (await context.series())!;
    const page = () => as(9).query(api.series.get, { publicCode, inviteCode });
    expect(await page()).toMatchObject({
      organizationName: "Test Org",
      organizerReviewed: false,
    });
    const fill = async (...players: number[]) => {
      for (const n of players)
        await as(n).mutation(registrations.registerSelf, {
          ...event,
          inviteCode,
        });
      await context.settle();
    };
    await fill(1, 2);
    expect(await context.sessions()).toMatchObject([{ visibility: "private" }]);

    await context.review("rejected");
    expect(await page()).toMatchObject({ organizationName: null });
    await fill(3, 4);
    expect(await context.sessions()).toHaveLength(1);
    await expect(
      owner.mutation(api.series.createSession, event),
    ).rejects.toThrow("name was not approved");
  });

  test("cancelling an on-demand draft leaves no link to it", async () => {
    const { t, owner, event, as, inviteCode, read } = await decided({
      publish: false,
    });
    await owner.mutation(lifecycle.cancelTournament, event);
    expect(
      await as(1).query(invites.resolveJoinCode, { code: inviteCode }),
    ).toBeNull();
    // Turning the series back on would make a link that opens the draft too.
    expect((await read()).seriesId).toBeUndefined();
    expect(
      await t.run((ctx) => ctx.db.query("eventSeries").first()),
    ).toBeNull();
    await expect(
      owner.mutation(api.series.setRepeats, { ...event, repeats: true }),
    ).rejects.toThrow("Only on-demand events have a line.");
    for (const mint of [invites.createInviteLink, invites.regenerateInviteLink])
      await expect(owner.mutation(mint, event)).rejects.toThrow(
        "A cancelled tournament cannot get a new invite link.",
      );
  });

  test("cancelling a test session reset to setup keeps the link to the line", async () => {
    const { t, owner, as, inviteCode, join, series, sessions } = await decided({
      isTestEvent: true,
    });
    await join(1, 2);
    const { publicCode } = (await series())!;
    const [{ _id }] = await sessions();
    await rawSeed(t, "as resetting a generated test event leaves it", (ctx) =>
      ctx.db.patch("tournaments", _id, { lifecycle: "setup" }),
    );
    await owner.mutation(lifecycle.cancelTournament, { tournamentId: _id });
    expect(
      await as(3).query(invites.resolveJoinCode, { code: inviteCode }),
    ).toMatchObject({ seriesCode: publicCode });
    expect(
      await as(3).query(api.series.get, { publicCode, inviteCode }),
    ).toMatchObject({ line: { name: "Pod" }, sessions: [] });
  });

  test("a cancelled session still manages the link its series shares", async () => {
    const { owner, join, sessions, inviteCode } = await decided();
    await join(1, 2);
    const event = { tournamentId: (await sessions())[0]._id };
    await owner.mutation(lifecycle.cancelTournament, event);
    expect(await owner.mutation(invites.regenerateInviteLink, event)).not.toBe(
      inviteCode,
    );
  });
});
