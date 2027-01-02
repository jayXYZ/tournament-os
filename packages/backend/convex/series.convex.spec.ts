import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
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

// A two-player on-demand event that keeps running, unless told otherwise.
async function setup(
  options: {
    onDemand?: boolean;
    repeats?: boolean;
    startDate?: number;
    name?: string;
    draft?: boolean;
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
    (await t.run((ctx) => tournamentState(ctx, id)))!;
  // As stored, so that it can be inserted again.
  const stored = async () =>
    (await t.run((ctx) => ctx.db.get("tournaments", tournamentId)))!;
  const series = async () => {
    const { seriesId } = await read();
    return seriesId
      ? await t.run((ctx) => ctx.db.get("eventSeries", seriesId))
      : null;
  };
  // Oldest first.
  const sessions = async () => {
    const parent = await series();
    return await t.run(async (ctx) => {
      const rows = await ctx.db
        .query("tournaments")
        .withIndex("by_seriesId", (q) => q.eq("seriesId", parent!._id))
        .take(10);
      return await Promise.all(
        rows.map(async (row) => (await tournamentState(ctx, row._id))!),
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
      lifecycle: "upcoming",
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
      ["Pod #3", "upcoming"],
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

  test("the next session keeps power pairing off", async () => {
    const { t, owner, event, tournamentId, join, sessions } = await setup();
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
    await join(tournamentId, 1, 2);
    const [, second] = await sessions();
    const phases = await t.run((ctx) =>
      ctx.db
        .query("tournamentPhases")
        .withIndex("by_tournamentId_and_phaseOrder", (q) =>
          q.eq("tournamentId", second._id),
        )
        .take(5),
    );
    expect(phases.map((phase) => phase.powerPairFinalRound)).toEqual([false]);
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
      lifecycle: "upcoming",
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
    expect(second.lifecycle).toBe("upcoming");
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
      "upcoming",
    ]);
  });

  test("cancelling a full session that check-in holds leaves it running", async () => {
    const { owner, event, tournamentId, join, series, sessions, settle } =
      await setup();
    await owner.mutation(registrations.setCheckInEnabled, {
      ...event,
      enabled: true,
    });
    await join(tournamentId, 1, 2);
    // The next one waits on another day, so none has room today.
    const second = (await sessions())[1]._id;
    await owner.mutation(lifecycle.updateTournamentSetup, {
      tournamentId: second,
      onDemand: wholeDay(nextWeek),
    });
    await owner.mutation(lifecycle.cancelTournament, event);
    await settle();
    expect((await series())!.repeats).toBe(true);
    expect(await sessions()).toHaveLength(2);
    await owner.mutation(lifecycle.cancelTournament, { tournamentId: second });
    expect((await series())!.repeats).toBe(false);
  });

  test("a session cancelled as it fills is still followed", async () => {
    const { owner, event, tournamentId, as, series, sessions, settle } =
      await setup();
    for (const n of [1, 2])
      await as(n).mutation(registrations.registerSelf, { tournamentId });
    // Before it could start.
    await owner.mutation(lifecycle.cancelTournament, event);
    await settle();
    expect((await series())!.repeats).toBe(true);
    expect((await sessions()).map((row) => row.lifecycle)).toEqual([
      "cancelled",
      "upcoming",
    ]);
  });

  test.each([
    ["an older session moved to a later day", 0, 1],
    ["an older session with room today", 1, 1],
  ])("cancelling the newest stops it despite %s", async (_, moved, gone) => {
    const { owner, event, tournamentId, as, join, series, sessions, settle } =
      await setup();
    await owner.mutation(registrations.setCheckInEnabled, {
      ...event,
      enabled: true,
    });
    await join(tournamentId, 1, 2);
    await as(1).mutation(registrations.cancelMyRegistration, event);
    const ids = (await sessions()).map((row) => row._id);
    await owner.mutation(lifecycle.updateTournamentSetup, {
      tournamentId: ids[moved],
      onDemand: wholeDay(nextWeek),
    });
    await settle();
    await owner.mutation(lifecycle.cancelTournament, {
      tournamentId: ids[gone],
    });
    await settle();
    expect((await series())!.repeats).toBe(false);
    expect(await sessions()).toHaveLength(2);
  });

  test.each([false, true])(
    "undoing the newest session's start turns it off (draft: %s)",
    async (draft) => {
      const {
        t,
        owner,
        event,
        tournamentId,
        as,
        join,
        read,
        series,
        sessions,
      } = await setup({ draft });
      await owner.mutation(registrations.setCheckInEnabled, {
        ...event,
        enabled: true,
      });
      await join(tournamentId, 1, 2);
      await as(1).mutation(registrations.cancelMyRegistration, event);
      // The first has room again, so nothing follows the second.
      const second = { tournamentId: (await sessions())[1]._id };
      await owner.mutation(registrations.setCheckInEnabled, {
        ...second,
        enabled: false,
      });
      await join(second.tournamentId, 3, 4);
      expect(await sessions()).toHaveLength(2);
      expect((await series())!.repeats).toBe(true);
      if (draft) {
        const phase = await t.run((ctx) =>
          ctx.db
            .query("tournamentPhases")
            .withIndex("by_tournamentId_and_phaseOrder", (q) =>
              q.eq("tournamentId", second.tournamentId),
            )
            .first(),
        );
        await owner.mutation(api.tournaments.draft.undoDraft, {
          phaseId: phase!._id,
          expectedRevision:
            (await read(second.tournamentId)).progressionRevision ?? 0,
        });
      } else await owner.mutation(rounds.rewindLatestRound, second);
      expect((await series())!.repeats).toBe(false);
    },
  );

  test("a session that fails to start by itself is still followed", async () => {
    const { t, owner, event, tournamentId, join, read, sessions } =
      await setup();
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      playerCapacity: 4,
    });
    await join(tournamentId, 1, 2, 3);
    const entries = await t.run((ctx) =>
      ctx.db
        .query("tournamentRegistrations")
        .withIndex("by_tournamentId_and_participantId", (q) =>
          q.eq("tournamentId", tournamentId),
        )
        .take(3),
    );
    // Two of the three must meet, and can't sit at two tables.
    for (const [index, entry] of entries.entries())
      await owner.mutation(registrations.setFixedTable, {
        registrationId: entry._id,
        table: index + 1,
        expectedTable: null,
      });
    await join(tournamentId, 4);
    expect((await read()).lifecycle).toBe("upcoming");
    expect((await sessions())[1]).toMatchObject({
      name: "Pod #2",
      lifecycle: "upcoming",
    });
  });

  test("a session moved to another day doesn't hold back the next", async () => {
    const { owner, event, tournamentId, as, join, sessions } = await setup();
    await owner.mutation(registrations.setCheckInEnabled, {
      ...event,
      enabled: true,
    });
    await join(tournamentId, 1, 2);
    await as(1).mutation(registrations.cancelMyRegistration, event);
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      onDemand: wholeDay(nextWeek),
    });
    await join((await sessions())[1]._id, 3, 4);
    expect((await sessions()).map((row) => row.name)).toEqual([
      "Pod",
      "Pod #2",
      "Pod #3",
    ]);
  });

  test("an earlier session with room stays shared after the newest is cancelled", async () => {
    const { t, owner, event, tournamentId, as, join, series, sessions } =
      await setup();
    await owner.mutation(registrations.setCheckInEnabled, {
      ...event,
      enabled: true,
    });
    await join(tournamentId, 1, 2);
    await as(1).mutation(registrations.cancelMyRegistration, event);
    const next = { tournamentId: (await sessions())[1]._id };
    await owner.mutation(lifecycle.cancelTournament, next);
    expect((await series())!.repeats).toBe(true);
    expect(await owner.query(api.series.forTournament, next)).toMatchObject({
      newest: { _id: next.tournamentId, lifecycle: "cancelled" },
      registering: { _id: tournamentId },
    });
    // One with room is described ahead of a newer full one.
    await rawSeed(t, "a newer full session at another price", (ctx) =>
      patchTournament(ctx, next.tournamentId, {
        lifecycle: "upcoming",
        confirmedRegistrationCount: 2,
        entryFeeCents: 900,
      }),
    );
    expect(await owner.query(api.series.forTournament, next)).toMatchObject({
      registering: { _id: tournamentId },
    });
    await rawSeed(t, "the newest cancelled again", (ctx) =>
      ctx.db.patch("tournaments", next.tournamentId, {
        lifecycle: "cancelled",
      }),
    );
    // One already open is described ahead of a newer one that ends first.
    await rawSeed(t, "a newer session opening later the same day", (ctx) =>
      patchTournament(ctx, next.tournamentId, {
        lifecycle: "upcoming",
        registration: "open",
        confirmedRegistrationCount: 0,
        startDate: today.closesAt - 3_600_000,
        onDemand: {
          opensAt: today.closesAt - 7_200_000,
          closesAt: today.closesAt - 3_600_000,
        },
      }),
    );
    expect(await owner.query(api.series.forTournament, next)).toMatchObject({
      registering: { _id: tournamentId },
    });
    // Unless its Player Meeting is under way, so the next one is a better bet.
    const inMeeting = (playerMeetingStatus: "in_progress" | undefined) =>
      rawSeed(t, "the earlier session's meeting", async (ctx) => {
        const phase = await ctx.db
          .query("tournamentPhases")
          .withIndex("by_tournamentId_and_phaseOrder", (q) =>
            q.eq("tournamentId", tournamentId),
          )
          .first();
        await ctx.db.patch("tournamentPhases", phase!._id, {
          playerMeetingStatus,
        });
      });
    await inMeeting("in_progress");
    expect(await owner.query(api.series.forTournament, next)).toMatchObject({
      registering: { _id: next.tournamentId },
    });
    await inMeeting(undefined);
    // Or unless the organizer closed it while another is open.
    await owner.mutation(lifecycle.setRegistration, {
      ...event,
      registration: "closed",
    });
    expect(await owner.query(api.series.forTournament, next)).toMatchObject({
      registering: { _id: next.tournamentId },
    });
    await owner.mutation(lifecycle.setRegistration, {
      ...event,
      registration: "open",
    });
    await rawSeed(t, "the newest cancelled once more", (ctx) =>
      ctx.db.patch("tournaments", next.tournamentId, {
        lifecycle: "cancelled",
      }),
    );
    // The public code of the newest session opens no private one.
    await owner.mutation(lifecycle.updateTournamentVisibility, {
      ...event,
      visibility: "private",
    });
    expect(await owner.query(api.series.forTournament, next)).toMatchObject({
      registering: null,
    });
  });

  test("turned on ahead of time, it opens a session as its hours begin", async () => {
    const { t, owner, event, series, sessions, settle } = await setup({
      startDate: Date.parse("2027-03-08T12:00Z"),
    });
    await owner.mutation(lifecycle.cancelTournament, event);
    expect((await series())!.repeats).toBe(false);
    await owner.mutation(api.series.setRepeats, { ...event, repeats: true });
    await settle();
    expect(await sessions()).toHaveLength(1);
    vi.advanceTimersByTime(today.closesAt + 1000 - Date.now());
    await t.finishInProgressScheduledFunctions();
    await settle();
    expect((await sessions())[1]).toMatchObject({
      name: "Pod #2",
      lifecycle: "upcoming",
    });
  });

  test("a full session that check-in holds opens one next session", async () => {
    const { owner, event, tournamentId, as, join, read, sessions, settle } =
      await setup();
    await owner.mutation(registrations.setCheckInEnabled, {
      ...event,
      enabled: true,
    });
    await join(tournamentId, 1, 2);
    expect((await read()).lifecycle).toBe("upcoming");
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
      "upcoming",
      "upcoming",
    ]);
    expect((await series())!.repeats).toBe(true);
  });

  test("the last session ends after its last start and none follows", async () => {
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

  test("a session filled before it opens is followed as its hours begin", async () => {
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

  test("a queue or personal invitations rule it out", async () => {
    const { owner, event, tournamentId, join, sessions } = await setup();
    for (const conflict of [{ inviteOnly: true }, { automaticWaitlist: true }])
      await expect(
        owner.mutation(lifecycle.updateTournamentSetup, {
          ...event,
          ...conflict,
        }),
      ).rejects.toThrow("Turn off Keep running first");
    await owner.mutation(api.series.setRepeats, { ...event, repeats: false });
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      inviteOnly: true,
    });
    await expect(
      owner.mutation(api.series.setRepeats, { ...event, repeats: true }),
    ).rejects.toThrow("for Pod first");
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      inviteOnly: false,
    });
    await join(tournamentId, 1, 2);
    expect(await sessions()).toHaveLength(1);
  });

  test("the newest session decides, whichever one the organizer is on", async () => {
    const { owner, event, tournamentId, join, sessions, settle } =
      await setup();
    await join(tournamentId, 1, 2);
    const next = { tournamentId: (await sessions())[1]._id };
    const setRepeats = (repeats: boolean) =>
      owner.mutation(api.series.setRepeats, { ...event, repeats });
    await setRepeats(false);
    for (const limit of ["inviteOnly", "automaticWaitlist"]) {
      await owner.mutation(lifecycle.updateTournamentSetup, {
        ...next,
        [limit]: true,
      });
      await expect(setRepeats(true)).rejects.toThrow("for Pod #2 first");
      await owner.mutation(lifecycle.updateTournamentSetup, {
        ...next,
        [limit]: false,
      });
    }

    await setRepeats(true);
    await settle();
    expect(await sessions()).toHaveLength(2);

    // Shared links follow it too.
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...next,
      name: "Evening pod",
    });
    await owner.mutation(lifecycle.updateTournamentVisibility, {
      ...next,
      visibility: "private",
    });
    expect(await owner.query(api.series.forTournament, event)).toMatchObject({
      name: "Evening pod",
      newest: { _id: next.tournamentId, visibility: "private" },
    });
  });

  test("a session ending before the others leaves the series one with room", async () => {
    const { t, owner, event, tournamentId, as, join, sessions, settle } =
      await setup();
    await owner.mutation(registrations.setCheckInEnabled, {
      ...event,
      enabled: true,
    });
    await join(tournamentId, 1, 2);
    await as(1).mutation(registrations.cancelMyRegistration, event);
    const closesAt = Date.now() + 3_600_000;
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      onDemand: { opensAt: today.opensAt, closesAt },
    });
    // The seat left in the first is why none follows the second yet.
    await join((await sessions())[1]._id, 3, 4);
    expect(await sessions()).toHaveLength(2);
    vi.advanceTimersByTime(closesAt + 1 - Date.now());
    await t.finishInProgressScheduledFunctions();
    await settle();
    expect(
      (await sessions()).map((row) => [row.name, row.lifecycle]),
    ).toMatchObject([
      ["Pod", "cancelled"],
      ["Pod #2", expect.any(String)],
      ["Pod #3", "upcoming"],
    ]);
  });

  test("a later last start reopens a series that check-in was holding", async () => {
    const { t, owner, event, tournamentId, join, sessions, settle } =
      await setup({ repeats: false });
    await owner.mutation(registrations.setCheckInEnabled, {
      ...event,
      enabled: true,
    });
    await join(tournamentId, 1, 2);
    await owner.mutation(api.series.setRepeats, { ...event, repeats: true });
    vi.setSystemTime(today.closesAt + 1);
    await t.finishInProgressScheduledFunctions();
    await settle();
    expect(await sessions()).toHaveLength(1);
    const onDemand = {
      opensAt: Date.now() - 3_600_000,
      closesAt: Date.now() + 3_600_000,
    };
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      onDemand,
    });
    await settle();
    expect((await sessions())[1]).toMatchObject({ name: "Pod #2", onDemand });
  });

  test("a series moves with its newest session", async () => {
    const { t, owner, event, tournamentId, join, series, sessions, settle } =
      await setup();
    await join(tournamentId, 1, 2);
    await owner.mutation(lifecycle.updateTournamentSetup, {
      tournamentId: (await sessions())[1]._id,
      onDemand: wholeDay(nextWeek),
    });
    await owner.mutation(api.series.setRepeats, { ...event, repeats: true });
    await settle();
    expect(await sessions()).toHaveLength(2);
    expect((await series())!.repeats).toBe(true);
    vi.setSystemTime(nextWeek);
    await join((await sessions())[1]._id, 3, 4);
    expect((await sessions()).map((row) => row.name)).toEqual([
      "Pod",
      "Pod #2",
      "Pod #3",
    ]);
    await t.finishInProgressScheduledFunctions();
  });

  test("seating a draft opens the next one", async () => {
    const { tournamentId, join, read, sessions } = await setup({ draft: true });
    await join(tournamentId, 1, 2);
    expect((await read()).lifecycle).toBe("in_progress");
    expect((await sessions())[1]).toMatchObject({
      name: "Pod #2",
      format: "draft",
      lifecycle: "upcoming",
    });
  });

  test("a paid session is followed only while the organization can be paid", async () => {
    const {
      t,
      owner,
      organizationId,
      event,
      addGuest,
      read,
      sessions,
      settle,
    } = await setup();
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
    const fill = async (session: Id<"tournaments">, players: number[]) => {
      for (const n of players) await addGuest(session, n);
    };
    await fill(event.tournamentId, [1, 2]);
    const [, second] = await sessions();
    expect(second.entryFeeCents).toBe(1500);
    const setReady = (payoutsReady: boolean) =>
      rawSeed(t, "change payouts", (ctx) =>
        ctx.db.patch("organizationStripeAccounts", account, { payoutsReady }),
      );
    await setReady(false);
    await fill(second._id, [3, 4]);
    expect(await sessions()).toHaveLength(2);
    const restart = () =>
      owner.mutation(api.series.setRepeats, { ...event, repeats: true });
    await expect(restart()).rejects.toThrow("Stripe account");
    await setReady(true);
    await restart();
    await settle();
    expect(await sessions()).toHaveLength(3);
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
        onDemand: today,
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
    await t.run((ctx) =>
      ctx.db.patch("conventions", conventionId, { lifecycle: "completed" }),
    );
    await expect(
      owner.mutation(api.series.setRepeats, { tournamentId, repeats: true }),
    ).rejects.toThrow("is over");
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
    expect(page?.series).toEqual({ publicCode: parent.publicCode });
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
        { publicCode: first.publicCode, lifecycle: "in_progress" },
        {
          publicCode: second.publicCode,
          name: "Pod #2",
          lifecycle: "upcoming",
          registeredCount: 1,
          canClaim: false,
        },
      ],
    });
    expect((await page(as(1)))!.sessions.map((row) => row.entryStatus)).toEqual(
      ["confirmed", undefined],
    );
    expect((await page(as(3)))!.sessions.map((row) => row.canClaim)).toEqual([
      false,
      true,
    ]);
  });

  test("a session links to its series only when it lists another", async () => {
    const { owner, as, t, event, tournamentId, join, read, series, sessions } =
      await setup();
    const { publicCode } = await read();
    const parent = (await series())!.publicCode;
    const link = async (n?: number, inviteCode?: string) =>
      (
        await (n ? as(n) : t).query(lifecycle.getPublicTournament, {
          publicCode,
          inviteCode,
        })
      )?.series;
    expect(await link()).toBeNull();
    await join(tournamentId, 1, 2);
    expect(await link()).toEqual({ publicCode: parent });
    await owner.mutation(lifecycle.updateTournamentVisibility, {
      tournamentId: (await sessions())[1]._id,
      visibility: "private",
    });
    expect(await link(1)).toBeNull();
    const code = await owner.mutation(invites.createInviteLink, event);
    expect(await link(1, code)).toEqual({
      publicCode: parent,
      inviteCode: code,
    });
    await owner.mutation(invites.regenerateInviteLink, event);
    expect(await link(1, code)).toBeNull();
  });

  test("a session with room stays listed however many full ones follow it", async () => {
    const { t, tournamentId, series, stored } = await setup();
    const { publicCode } = (await series())!;
    const first = await stored();
    await rawSeed(t, "a long day of full sessions", async (ctx) => {
      const { _id, _creationTime, ...copy } = first;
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
    expect(page?.sessions.at(-1)?._id).toBe(tournamentId);
  });

  test("finished sessions stay listed behind private ones, ten at most", async () => {
    const { t, tournamentId, series, stored } = await setup();
    const { publicCode } = (await series())!;
    const first = await stored();
    const add = (count: number, visibility: "public" | "private") =>
      rawSeed(t, `${count} finished ${visibility} sessions`, async (ctx) => {
        await ctx.db.patch("tournaments", tournamentId, {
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
    expect(await ids()).toEqual([tournamentId]);
    await add(12, "public");
    expect(await ids()).toHaveLength(10);
  });

  test("a free seat held for the queue says so", async () => {
    const { t, tournamentId, series } = await setup({ repeats: false });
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
    const { t, as, tournamentId, join, series, sessions } = await setup();
    const { publicCode } = (await series())!;
    await join(tournamentId, 1, 2);
    const [first, second] = await sessions();
    await join(second._id, 1);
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
      for (const id of [_id, second._id])
        await ctx.db.patch("tournaments", id, { visibility: "private" });
    });
    const page = await as(1).query(api.series.get, { publicCode });
    expect(page?.sessions.map((row) => row._id)).toContain(tournamentId);
    expect(
      await as(1).query(invites.resolveJoinCode, { code: publicCode }),
    ).toEqual({ seriesCode: publicCode });
    // Their other seat is reason enough to link from this one.
    const own = await as(1).query(lifecycle.getPublicTournament, {
      publicCode: first.publicCode,
    });
    expect(own?.series).toEqual({ publicCode });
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

  test("a full session waits out a suspension, then starts and is followed", async () => {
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
    expect(await sessions()).toHaveLength(1);

    await context.reinstate();
    await settle();
    expect((await sessions()).map((row) => row.lifecycle)).toEqual([
      "in_progress",
      "upcoming",
    ]);
  });

  test("a series whose session started before a suspension resumes after it", async () => {
    const context = await decided({ repeats: false });
    const { t, tournamentId, join, series, settle, sessions } = context;
    await join(tournamentId, 1, 2);
    const seriesId = (await series())!._id;
    await rawSeed(t, "Keep running turned on as the suspension lands", (ctx) =>
      ctx.db.patch("eventSeries", seriesId, { repeats: true }),
    );
    await context.suspend();
    await t.mutation(internal.series.openNext, { seriesId });
    await settle();
    expect(await sessions()).toHaveLength(1);
    await context.reinstate();
    await settle();
    expect(await sessions()).toHaveLength(2);
  });

  // The sweep only revisits marked events, so one it hasn't reached yet has to
  // be marked by whatever the suspension stopped.
  test("a start refused before the sweep arrives is not lost", async () => {
    const context = await decided();
    const { t, as, event, read } = context;
    for (const n of [1, 2])
      await as(n).mutation(registrations.registerSelf, event);
    await context.suspend();
    await rawSeed(t, "an event the sweep has not reached", (ctx) =>
      ctx.db.patch("tournaments", event.tournamentId, { suspended: undefined }),
    );
    await t.mutation(internal.tournaments.lifecycle.startOnDemand, event);
    expect(await read()).toMatchObject({
      lifecycle: "upcoming",
      suspended: true,
    });
  });

  test("an unfilled session still ends after its last start during a suspension", async () => {
    const context = await decided();
    const { tournamentId, join, read, settle } = context;
    await join(tournamentId, 1);
    await context.suspend();
    await settle();
    vi.setSystemTime(today.closesAt + 1);
    await context.t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await read()).lifecycle).toBe("cancelled");
  });

  test("a suspended series opens only for the players in it", async () => {
    const context = await decided();
    const { as, owner, tournamentId, inviteCode, join, series } = context;
    await join(tournamentId, 1);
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
      sessions: [{ entryStatus: "confirmed" }],
    });

    await context.reinstate();
    await context.settle();
    expect(await resolve(inviteCode)).toMatchObject({ seriesCode: publicCode });
  });

  test("an unreviewed organizer's private series is labelled, and a rejected one opens nothing more", async () => {
    const context = await decided();
    const { owner, event, as, tournamentId, inviteCode, join } = context;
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
    for (const n of [1, 2])
      await as(n).mutation(registrations.registerSelf, {
        tournamentId,
        inviteCode,
      });
    await context.settle();
    const [, second] = await context.sessions();
    expect(second).toMatchObject({ visibility: "private" });

    await context.review("rejected");
    expect(await page()).toMatchObject({ organizationName: null });
    for (const n of [3, 4])
      await as(n).mutation(registrations.registerSelf, {
        tournamentId: second._id,
        inviteCode,
      });
    await join(second._id);
    expect((await context.read(second._id)).lifecycle).toBe("in_progress");
    expect(await context.sessions()).toHaveLength(2);
    await expect(
      owner.mutation(api.series.setRepeats, { ...event, repeats: true }),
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
    ).rejects.toThrow("Only on-demand events can keep running.");
    for (const mint of [invites.createInviteLink, invites.regenerateInviteLink])
      await expect(owner.mutation(mint, event)).rejects.toThrow(
        "A cancelled tournament cannot get a new invite link.",
      );
  });

  test("cancelling a test session reset to setup keeps the link to the others", async () => {
    const { t, owner, event, as, tournamentId, inviteCode, join, series } =
      await decided({ isTestEvent: true });
    await join(tournamentId, 1, 2);
    const { publicCode } = (await series())!;
    await rawSeed(t, "as resetting a generated test event leaves it", (ctx) =>
      ctx.db.patch("tournaments", tournamentId, { lifecycle: "setup" }),
    );
    await owner.mutation(lifecycle.cancelTournament, event);
    expect(
      await as(3).query(invites.resolveJoinCode, { code: inviteCode }),
    ).toMatchObject({ seriesCode: publicCode });
    expect(
      (await as(3).query(api.series.get, { publicCode, inviteCode }))!.sessions,
    ).toMatchObject([{ name: "Pod #2" }]);
  });

  test("a cancelled session still manages the link its series shares", async () => {
    const { owner, event, join, tournamentId, inviteCode } = await decided();
    await join(tournamentId, 1, 2);
    await owner.mutation(lifecycle.cancelTournament, event);
    expect(await owner.mutation(invites.regenerateInviteLink, event)).not.toBe(
      inviteCode,
    );
  });
});
