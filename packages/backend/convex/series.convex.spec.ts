import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  organizerIdentity,
  playerIdentity,
  seedOrganizer,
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

// A two-player on-demand event that keeps running, unless told otherwise.
async function setup(
  options: {
    onDemand?: boolean;
    repeats?: boolean;
    startDate?: number;
    name?: string;
    isTestEvent?: boolean;
    publish?: boolean;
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
      startDate: options.startDate ?? Date.now(),
      onDemand,
      repeats: onDemand ? (options.repeats ?? true) : undefined,
      playerCapacity: 2,
      format: "standard",
      phases: [{ phaseOrder: 1, phaseRoundMode: "dynamic" }],
    },
  );
  const event = { tournamentId };
  if (options.publish !== false)
    await owner.mutation(lifecycle.publishTournament, event);
  const as = (n: number) => t.withIdentity(playerIdentity(n));
  // Runs the work due now without reaching the end of the event's day.
  const settle = async () => {
    for (let i = 0; i < 30; i++) {
      vi.advanceTimersByTime(1);
      await t.finishInProgressScheduledFunctions();
    }
  };
  async function join(session: Id<"tournaments">, ...players: number[]) {
    for (const n of players)
      await as(n).mutation(registrations.registerSelf, {
        tournamentId: session,
      });
    await settle();
  }
  // Adds a player who has an account but has yet to claim the seat, which
  // holds a full event.
  async function addGuest(session: Id<"tournaments">, n: number) {
    await as(n).mutation(api.users.upsertMe, {});
    await owner.mutation(registrations.enrollPlayer, {
      tournamentId: session,
      email: playerIdentity(n).email,
    });
    await settle();
  }
  const read = async (id = tournamentId) =>
    (await t.run((ctx) => ctx.db.get("tournaments", id)))!;
  const series = async () => {
    const { seriesId } = await read();
    return seriesId
      ? await t.run((ctx) => ctx.db.get("eventSeries", seriesId))
      : null;
  };
  // Oldest first.
  const sessions = async () => {
    const parent = await series();
    return await t.run((ctx) =>
      ctx.db
        .query("tournaments")
        .withIndex("by_seriesId", (q) => q.eq("seriesId", parent!._id))
        .take(10),
    );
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
    series,
    sessions,
  };
}

describe("a series that keeps running", () => {
  test("a player too late for one session is first in the next", async () => {
    const { t, owner, event, tournamentId, join, read, sessions } =
      await setup();
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      format: "modern",
      entryFeeCents: 0,
    });
    await join(tournamentId, 1);
    expect(await sessions()).toHaveLength(1);
    await join(tournamentId, 2);
    const first = await read();
    expect(first.lifecycle).toBe("in_progress");
    const [, second, ...rest] = await sessions();
    expect(rest).toEqual([]);
    expect(second).toMatchObject({
      name: "Pod #2",
      lifecycle: "registration",
      startDate: today.closesAt,
      onDemand: today,
      confirmedRegistrationCount: 0,
      playerCapacity: 2,
      format: "modern",
      autoPublishPairings: true,
      organizationId: first.organizationId,
    });
    expect(second.publicCode).not.toBe(first.publicCode);

    // A player from the first can also play in the second.
    await join(second._id, 3, 1);
    expect((await sessions()).map((row) => [row.name, row.lifecycle])).toEqual([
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

  test("changing the open session changes the ones after it", async () => {
    const { owner, tournamentId, join, sessions } = await setup();
    await join(tournamentId, 1, 2);
    await owner.mutation(lifecycle.updateTournamentSetup, {
      tournamentId: (await sessions())[1]._id,
      name: "Late pod",
      format: "legacy",
    });
    await join((await sessions())[1]._id, 3, 4);
    expect((await sessions())[2]).toMatchObject({
      name: "Late pod #2",
      format: "legacy",
    });
  });

  test("nothing opens when it is off, and turning it on opens one", async () => {
    const { owner, event, tournamentId, join, read, sessions, settle } =
      await setup({ repeats: false });
    await join(tournamentId, 1, 2);
    expect((await read()).lifecycle).toBe("in_progress");
    expect(await sessions()).toHaveLength(1);
    await owner.mutation(api.series.setRepeats, { ...event, repeats: true });
    await settle();
    expect((await sessions())[1]).toMatchObject({
      name: "Pod #2",
      lifecycle: "registration",
    });
    const next = (await sessions())[1]._id;
    await owner.mutation(api.series.setRepeats, { ...event, repeats: false });
    await join(next, 3, 4);
    expect(await sessions()).toHaveLength(2);
  });

  test("only organizers can turn it on or off", async () => {
    const { event, as, tournamentId, join } = await setup();
    await join(tournamentId, 1);
    await expect(
      as(1).mutation(api.series.setRepeats, { ...event, repeats: false }),
    ).rejects.toThrow();
    await expect(
      as(1).query(api.series.forTournament, event),
    ).rejects.toThrow();
  });

  test("an early start opens the next, and cancelling that stops the series", async () => {
    const { t, owner, event, tournamentId, join, series, sessions, settle } =
      await setup();
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      playerCapacity: 4,
    });
    await join(tournamentId, 1, 2, 3);
    await owner.mutation(rounds.startTournament, event);
    await settle();
    const [, second] = await sessions();
    expect(second.lifecycle).toBe("registration");
    await owner.mutation(lifecycle.cancelTournament, {
      tournamentId: second._id,
    });
    expect((await series())!.repeats).toBe(false);
    await t.mutation(internal.series.openNext, {
      seriesId: (await series())!._id,
    });
    expect(await sessions()).toHaveLength(2);

    await owner.mutation(api.series.setRepeats, { ...event, repeats: true });
    await settle();
    expect((await sessions()).map((row) => row.name)).toEqual([
      "Pod",
      "Pod #2",
      "Pod #3",
    ]);
  });

  test("cancelling a session under way leaves the series running", async () => {
    const { owner, event, tournamentId, join, series, sessions } =
      await setup();
    await join(tournamentId, 1, 2);
    await owner.mutation(lifecycle.cancelTournament, event);
    expect((await series())!.repeats).toBe(true);
    expect((await sessions()).map((row) => row.lifecycle)).toEqual([
      "cancelled",
      "registration",
    ]);
  });

  test("a full session that check-in holds opens one next session", async () => {
    const { owner, event, tournamentId, as, join, read, sessions, settle } =
      await setup();
    await owner.mutation(registrations.setCheckInEnabled, {
      ...event,
      enabled: true,
    });
    await join(tournamentId, 1, 2);
    expect((await read()).lifecycle).toBe("registration");
    expect(await sessions()).toHaveLength(2);
    // A seat opens again and is taken again. The second still has room.
    await as(1).mutation(registrations.cancelMyRegistration, event);
    await settle();
    await join(tournamentId, 3);
    expect(await sessions()).toHaveLength(2);
  });

  test("rewinding round one keeps the next session", async () => {
    const { owner, event, tournamentId, join, series, sessions, settle } =
      await setup();
    await join(tournamentId, 1, 2);
    await owner.mutation(rounds.rewindLatestRound, event);
    await settle();
    expect((await sessions()).map((row) => row.lifecycle)).toEqual([
      "registration",
      "registration",
    ]);
    expect((await series())!.repeats).toBe(true);
  });

  test("the last session ends with the day and none follows", async () => {
    const { t, tournamentId, join, sessions, series, settle } = await setup();
    await join(tournamentId, 1, 2);
    vi.advanceTimersByTime(today.closesAt + 1000 - Date.now());
    await t.finishInProgressScheduledFunctions();
    await settle();
    expect((await sessions()).map((row) => row.lifecycle)).toEqual([
      "in_progress",
      "cancelled",
    ]);
    await t.mutation(internal.series.openNext, {
      seriesId: (await series())!._id,
    });
    expect(await sessions()).toHaveLength(2);
  });

  test("a session filled before its day opens the next as the day begins", async () => {
    const { t, owner, event, sessions, read, settle } = await setup({
      startDate: Date.parse("2027-03-08T12:00Z"),
      isTestEvent: true,
    });
    await owner.mutation(registrations.setCheckInEnabled, {
      ...event,
      enabled: true,
    });
    await owner.mutation(api.tournaments.testing.seedTestPlayers, {
      ...event,
      count: 2,
    });
    await settle();
    expect((await read()).confirmedRegistrationCount).toBe(2);
    expect(await sessions()).toHaveLength(1);
    vi.advanceTimersByTime(today.closesAt + 1000 - Date.now());
    await t.finishInProgressScheduledFunctions();
    await settle();
    expect(await sessions()).toHaveLength(2);
  });

  test("a queue, personal invitations or a set date rule it out", async () => {
    const { owner, event, tournamentId, join, series, sessions } =
      await setup();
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
      startDate: nextWeek,
    });
    expect((await series())!.repeats).toBe(false);
    await expect(
      owner.mutation(api.series.setRepeats, { ...event, repeats: true }),
    ).rejects.toThrow("Only on-demand events");

    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      onDemand: true,
      startDate: Date.now(),
      inviteOnly: true,
    });
    await expect(
      owner.mutation(api.series.setRepeats, { ...event, repeats: true }),
    ).rejects.toThrow("Turn off Keep running first");
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      inviteOnly: false,
    });
    await join(tournamentId, 1, 2);
    expect(await sessions()).toHaveLength(1);
  });

  test("moving the open session to a set date keeps another one running", async () => {
    const { owner, event, tournamentId, join, series, sessions, settle } =
      await setup();
    await join(tournamentId, 1, 2);
    await owner.mutation(rounds.rewindLatestRound, event);
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      onDemand: false,
      startDate: nextWeek,
    });
    await settle();
    expect((await series())!.repeats).toBe(true);
    expect(await sessions()).toHaveLength(2);
  });

  test("an inactive organization opens nothing", async () => {
    const { t, organizationId, tournamentId, join, series, sessions } =
      await setup({ repeats: false });
    await join(tournamentId, 1, 2);
    const { _id: seriesId } = (await series())!;
    await t.run(async (ctx) => {
      await ctx.db.patch("eventSeries", seriesId, {
        repeats: true,
      });
      await ctx.db.patch("organizations", organizationId, {
        status: "archived",
      });
    });
    await t.mutation(internal.series.openNext, { seriesId });
    expect(await sessions()).toHaveLength(1);
  });

  test("a convention's next session stays on its schedule", async () => {
    const { t, owner, organizationId, join } = await setup();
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
        name: "Draft #7",
        onDemand: true,
        repeats: true,
        playerCapacity: 2,
        format: "standard",
        phases: [{ phaseOrder: 1, phaseRoundMode: "dynamic" }],
      },
    );
    await owner.mutation(lifecycle.publishTournament, { tournamentId });
    await join(tournamentId, 1, 2);
    const next = await t.run((ctx) =>
      ctx.db.query("tournaments").order("desc").first(),
    );
    expect(next).toMatchObject({ name: "Draft #8", conventionId });
    const attached = await t.run(async (ctx) =>
      (await ctx.db.query("conventionAuditEvents").take(50)).filter(
        (row) => row.event.type === "tournament_attached",
      ),
    );
    expect(attached.map((row) => row.actorRole)).toEqual([
      "organizer",
      "system",
    ]);
  });
});

describe("a series' own link", () => {
  test("each code always opens the page it was printed for", async () => {
    const { t, as, tournamentId, join, series, sessions } = await setup();
    const parent = (await series())!;
    await join(tournamentId, 1, 2);
    const [first, second] = await sessions();
    for (const client of [t, as(1), as(3)]) {
      const opens = (code: string) =>
        client.query(invites.resolveJoinCode, { code });
      expect(await opens(first.publicCode)).toEqual({
        publicCode: first.publicCode,
      });
      expect(await opens(second.publicCode)).toEqual({
        publicCode: second.publicCode,
      });
      expect(await opens(parent.publicCode)).toEqual({
        seriesCode: parent.publicCode,
      });
    }
    const page = await t.query(lifecycle.getPublicTournament, {
      publicCode: first.publicCode,
    });
    expect(page?.seriesCode).toBe(parent.publicCode);
  });

  test("the page shows a player's seats and the session with room", async () => {
    const { t, as, tournamentId, join, addGuest, series, sessions } =
      await setup();
    const { publicCode } = (await series())!;
    await join(tournamentId, 1, 2);
    const [first, second] = await sessions();
    await addGuest(second._id, 3);
    const page = (client: { query: typeof t.query }) =>
      client.query(api.series.get, { publicCode });
    expect(await page(t)).toMatchObject({
      name: "Pod",
      publicCode,
      sessions: [
        {
          publicCode: second.publicCode,
          name: "Pod #2",
          lifecycle: "registration",
          registeredCount: 1,
          canClaim: false,
        },
        { publicCode: first.publicCode, lifecycle: "in_progress" },
      ],
    });
    expect((await page(as(1)))!.sessions.map((row) => row.entryStatus)).toEqual(
      [undefined, "confirmed"],
    );
    expect((await page(as(3)))!.sessions.map((row) => row.canClaim)).toEqual([
      true,
      false,
    ]);
  });

  test("a draft or unknown series opens nothing", async () => {
    const { t, owner, event, series } = await setup({ publish: false });
    const { publicCode } = (await series())!;
    expect(await t.query(api.series.get, { publicCode })).toBeNull();
    expect(
      await t.query(invites.resolveJoinCode, { code: publicCode }),
    ).toBeNull();
    expect(await t.query(api.series.get, { publicCode: "ZZZZZZ" })).toBeNull();
    expect(await owner.query(api.series.forTournament, event)).toEqual({
      name: "Pod",
      publicCode,
      repeats: true,
    });
  });

  test("one invite link opens every private session until it is replaced", async () => {
    const { owner, as, event, tournamentId, join, series, sessions } =
      await setup();
    const { publicCode } = (await series())!;
    await owner.mutation(lifecycle.updateTournamentVisibility, {
      ...event,
      visibility: "private",
    });
    const code = await owner.mutation(invites.createInviteLink, event);
    for (const n of [1, 2])
      await as(n).mutation(registrations.registerSelf, {
        tournamentId,
        inviteCode: code,
      });
    await join(tournamentId);
    const [, second] = await sessions();
    expect(second.visibility).toBe("private");
    const next = { tournamentId: second._id };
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
    expect(page?.sessions).toHaveLength(2);
    // Without the link, a player sees only the session they are in.
    const own = await as(1).query(api.series.get, { publicCode });
    expect(own?.sessions.map((row) => row.name)).toEqual(["Pod"]);
    await expect(
      late.mutation(registrations.registerSelf, next),
    ).rejects.toThrow();
    await late.mutation(registrations.registerSelf, {
      ...next,
      inviteCode: code,
    });

    // Rotating or removing it from any session changes the one link.
    expect(await owner.query(invites.getInviteLink, next)).toEqual({ code });
    const rotated = await owner.mutation(invites.regenerateInviteLink, next);
    expect(await owner.query(invites.getInviteLink, event)).toEqual({
      code: rotated,
    });
    expect(await as(4).query(invites.resolveJoinCode, { code })).toBeNull();
    await owner.mutation(invites.disableInviteLink, event);
    expect(await owner.query(invites.getInviteLink, next)).toBeNull();
  });

  test("an event that goes on demand keeps its invite link", async () => {
    const { t, owner, event, series } = await setup({
      onDemand: false,
      startDate: nextWeek,
    });
    expect(await series()).toBeNull();
    const code = await owner.mutation(invites.createInviteLink, event);
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      onDemand: true,
      startDate: Date.now(),
    });
    const parent = (await series())!;
    expect(parent.repeats).toBe(false);
    expect(await owner.query(invites.getInviteLink, event)).toEqual({ code });
    expect(await t.query(invites.resolveJoinCode, { code })).toEqual({
      seriesCode: parent.publicCode,
      inviteCode: code,
    });
    // A set start again changes nothing about the link.
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      onDemand: false,
      startDate: nextWeek,
    });
    expect((await series())!._id).toBe(parent._id);
    expect(await owner.query(invites.getInviteLink, event)).toEqual({ code });
  });
});

test("a copy starts its own series that repeats like the original", async () => {
  const { t, owner, event, series } = await setup();
  const { revision } = await owner.query(
    lifecycle.previewTournamentCopy,
    event,
  );
  const { publicCode } = await owner.mutation(lifecycle.cloneTournament, {
    ...event,
    revision,
    date: "2027-03-14",
    decklistDeadline: null,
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

test("deleting the open test session stops the series", async () => {
  const { owner, tournamentId, join, series, sessions } = await setup({
    isTestEvent: true,
  });
  await join(tournamentId, 1, 2);
  await owner.mutation(lifecycle.deleteTournament, {
    tournamentId: (await sessions())[1]._id,
  });
  expect(await sessions()).toHaveLength(1);
  expect((await series())!.repeats).toBe(false);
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
