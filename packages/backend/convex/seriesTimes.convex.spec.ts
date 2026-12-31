import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { api, internal } from "./_generated/api";
import {
  organizerIdentity,
  playerIdentity,
  rawSeed,
  seedOrganizer,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

const { invites, lifecycle, registrations } = api.tournaments;

const HOUR = 60 * 60 * 1000;
const ten = Date.parse("2027-03-06T10:00Z");
const noon = ten + 2 * HOUR;
const two = ten + 4 * HOUR;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(ten - 48 * HOUR);
});
afterEach(() => {
  vi.useRealTimers();
});

// A scheduled event at ten o'clock, unpublished unless told otherwise.
async function setup(options: { publish?: boolean; onDemand?: boolean } = {}) {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const owner = t.withIdentity(organizerIdentity);
  const tournamentId = await owner.mutation(
    lifecycle.createTournamentWithPhases,
    {
      organizationId,
      name: "Learn to Play",
      startDate: ten,
      onDemand: options.onDemand,
      playerCapacity: 8,
      format: "modern",
      decklistRequired: true,
      enforceDecklistLegality: false,
      phases: [
        {
          phaseOrder: 1,
          phaseRoundMode: "fixed",
          phaseTotalRounds: 3,
          phaseCutoff: { kind: "top_X_players", playerCount: 4 },
        },
        {
          phaseOrder: 2,
          phaseType: "single_elimination",
          phaseRoundMode: "dynamic",
        },
      ],
    },
  );
  const event = { tournamentId };
  if (options.publish) await owner.mutation(lifecycle.publishTournament, event);
  const addTimes = (...startDates: number[]) =>
    owner.mutation(api.series.addTimes, { tournamentId, startDates });
  const read = async (id = tournamentId) =>
    (await t.run((ctx) => ctx.db.get("tournaments", id)))!;
  // In the order they were added.
  const sessions = async () => {
    const { seriesId } = await read();
    return await t.run((ctx) =>
      ctx.db
        .query("tournaments")
        .withIndex("by_seriesId", (q) => q.eq("seriesId", seriesId!))
        .take(100),
    );
  };
  const patch = (fields: object, id = tournamentId) =>
    rawSeed(t, "session state", (ctx) =>
      ctx.db.patch("tournaments", id, fields),
    );
  return { t, owner, event, tournamentId, addTimes, read, sessions, patch };
}

describe("a scheduled series", () => {
  test("each added time is a session with the same settings", async () => {
    const { t, owner, event, addTimes, sessions, read } = await setup();
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      registrationRequiresApproval: true,
      decklistDeadline: ten - HOUR,
    });
    await owner.mutation(lifecycle.updateTournamentDetails, {
      ...event,
      detailsMarkdown: "Decks provided.",
    });
    await addTimes(two, noon);
    const [first, ...added] = await sessions();
    expect(first._id).toBe(event.tournamentId);
    expect(added.map(({ name, startDate }) => ({ name, startDate }))).toEqual([
      { name: "Learn to Play #2", startDate: noon },
      { name: "Learn to Play #3", startDate: two },
    ]);
    expect(added[0]).toMatchObject({
      lifecycle: "setup",
      format: "modern",
      playerCapacity: 8,
      decklistRequired: true,
      enforceDecklistLegality: false,
      registrationRequiresApproval: true,
      detailsMarkdown: "Decks provided.",
      decklistDeadline: noon - HOUR,
      confirmedRegistrationCount: 0,
      seriesId: (await read()).seriesId,
    });
    expect(added[0].onDemand).toBeUndefined();
    expect(added[0].publicCode).not.toBe(first.publicCode);
    const { phases } = await owner.query(lifecycle.getTournamentSetup, {
      tournamentId: added[0]._id,
    });
    expect(phases).toMatchObject([
      {
        phaseType: "swiss",
        phaseTotalRounds: 3,
        phaseCutoff: { kind: "top_X_players", playerCount: 4 },
      },
      { phaseType: "single_elimination" },
    ]);
    const log = await t.run((ctx) =>
      ctx.db.query("tournamentAuditEvents").take(50),
    );
    const own = log.filter((entry) => entry.tournamentId === added[0]._id);
    expect(
      own.map(({ event: { type }, actorRole }) => [type, actorRole]),
    ).toEqual([
      ["decklist_policy_changed", "organizer"],
      ["decklist_settings_changed", "organizer"],
    ]);
  });

  test("publishing one session publishes the whole timetable", async () => {
    const { t, owner, event, addTimes, sessions } = await setup();
    await addTimes(noon, two);
    const [, second] = await sessions();
    await owner.mutation(lifecycle.publishTournament, {
      tournamentId: second._id,
    });
    expect((await sessions()).map((row) => row.lifecycle)).toEqual([
      "registration",
      "registration",
      "registration",
    ]);
    await expect(
      owner.mutation(lifecycle.publishTournament, event),
    ).rejects.toThrow("locked after publication");
    const { publicCode } = (await owner.query(
      api.series.forTournament,
      event,
    ))!;
    const page = await t.query(api.series.get, { publicCode });
    expect(page?.name).toBe("Learn to Play");
    expect(page?.sessions.map((row) => row.startDate)).toEqual([
      ten,
      noon,
      two,
    ]);
  });

  test("the progress bar's publish step publishes the whole timetable too", async () => {
    const { owner, event, addTimes, sessions } = await setup();
    await addTimes(noon, two);
    const board = await owner.query(
      api.tournaments.rounds.getPairingsBoard,
      event,
    );
    await owner.mutation(api.tournaments.rounds.advance, {
      ...event,
      expectedTarget: board!.advanceTarget!,
    });
    expect(
      (await sessions()).every((row) => row.lifecycle === "registration"),
    ).toBe(true);
  });

  test("a finished event takes no place among those waiting", async () => {
    const { addTimes, sessions, patch } = await setup({ publish: true });
    await patch({ lifecycle: "completed" });
    await addTimes(...Array.from({ length: 50 }, (_, i) => noon + i * HOUR));
    expect(await sessions()).toHaveLength(51);
  });

  test("times added to a published event open at once, in time order", async () => {
    const { t, owner, event, addTimes, sessions, patch } = await setup({
      publish: true,
    });
    await addTimes(two);
    await addTimes(noon);
    const [first, second, third] = await sessions();
    expect([second, third]).toMatchObject([
      { name: "Learn to Play #2", startDate: two, lifecycle: "registration" },
      { name: "Learn to Play #3", startDate: noon, lifecycle: "registration" },
    ]);
    const series = () => owner.query(api.series.forTournament, event);
    expect((await series())?.upcoming.map((row) => row._id)).toEqual([
      first._id,
      third._id,
      second._id,
    ]);
    // A printed code describes the next session with room.
    expect((await series())?.registering?._id).toBe(first._id);
    await patch({ confirmedRegistrationCount: 8 });
    expect((await series())?.registering?._id).toBe(third._id);
    // Those over come last on the page.
    await patch({ lifecycle: "completed" });
    const page = await t.query(api.series.get, {
      publicCode: (await series())!.publicCode,
    });
    expect(page?.sessions.map((row) => row._id)).toEqual([
      third._id,
      second._id,
      first._id,
    ]);
  });

  test("a session that has started can still be repeated later", async () => {
    const { addTimes, sessions, patch } = await setup({ publish: true });
    await patch({
      lifecycle: "in_progress",
      confirmedRegistrationCount: 8,
    });
    await addTimes(noon);
    const [, added] = await sessions();
    expect(added).toMatchObject({
      lifecycle: "registration",
      confirmedRegistrationCount: 0,
    });
  });

  test("an invite link already shared opens every session", async () => {
    const { t, owner, event, addTimes, sessions } = await setup({
      publish: true,
    });
    await owner.mutation(lifecycle.updateTournamentVisibility, {
      ...event,
      visibility: "private",
    });
    const inviteCode = await owner.mutation(invites.createInviteLink, event);
    await addTimes(noon);
    const [, added] = await sessions();
    expect(added.visibility).toBe("private");
    const player = t.withIdentity(playerIdentity(1));
    await player.mutation(registrations.registerSelf, {
      tournamentId: added._id,
      inviteCode,
    });
    expect(
      await t.query(invites.resolveJoinCode, { code: inviteCode }),
    ).toEqual(expect.objectContaining({ inviteCode }));
  });

  test("deadlines keep their distance from the start", async () => {
    const { addTimes, sessions, patch } = await setup({ publish: true });
    await patch({
      decklistDeadline: ten - 60 * HOUR,
      refundDeadline: ten - 24 * HOUR,
    });
    // Two days on, the first is still to come. Two hours on, it is not.
    await addTimes(noon, ten + 48 * HOUR);
    const [, soon, later] = await sessions();
    expect(soon.decklistDeadline).toBeUndefined();
    expect(soon.refundDeadline).toBe(noon - 24 * HOUR);
    expect(later.decklistDeadline).toBe(ten - 12 * HOUR);
    expect(later.refundDeadline).toBe(ten + 24 * HOUR);
  });

  test("it refuses times that can't work and changes nothing", async () => {
    const { addTimes, read } = await setup();
    await expect(addTimes()).rejects.toThrow("Add a start time");
    await expect(addTimes(ten)).rejects.toThrow("at the same time");
    await expect(addTimes(noon, noon)).rejects.toThrow("at the same time");
    await expect(addTimes(Date.now())).rejects.toThrow("still to come");
    await expect(addTimes(NaN)).rejects.toThrow("valid date");
    await expect(
      addTimes(...Array.from({ length: 50 }, (_, i) => noon + i * HOUR)),
    ).rejects.toThrow("up to 50");
    expect((await read()).seriesId).toBeUndefined();
    await addTimes(...Array.from({ length: 49 }, (_, i) => noon + i * HOUR));
    await expect(addTimes(noon + 99 * HOUR)).rejects.toThrow("up to 50");
  });

  test("only an organizer can add times, to an event that has a start", async () => {
    const { t, event, addTimes, patch } = await setup();
    await expect(
      t.withIdentity(playerIdentity(1)).mutation(api.series.addTimes, {
        ...event,
        startDates: [noon],
      }),
    ).rejects.toThrow();
    await patch({ lifecycle: "cancelled" });
    await expect(addTimes(noon)).rejects.toThrow("has been cancelled");
    const waiting = await setup({ onDemand: true });
    await expect(waiting.addTimes(noon)).rejects.toThrow("on-demand");
  });

  test("a series is on demand or scheduled, never both at once", async () => {
    const { owner, event, addTimes, sessions } = await setup();
    await addTimes(noon);
    const goOnDemand = () =>
      owner.mutation(lifecycle.updateTournamentSetup, {
        ...event,
        onDemand: true,
      });
    await expect(goOnDemand()).rejects.toThrow("other start times");
    const [, second] = await sessions();
    await owner.mutation(lifecycle.deleteTournament, {
      tournamentId: second._id,
    });
    await goOnDemand();
    // Undoing an on-demand start leaves a dated session beside a waiting one.
    const waiting = await setup();
    await waiting.addTimes(noon);
    const [, other] = await waiting.sessions();
    await waiting.patch(
      { onDemand: { opensAt: noon - HOUR, closesAt: noon } },
      other._id,
    );
    await expect(waiting.addTimes(two)).rejects.toThrow("on-demand session");
    // Nor can one of two on-demand sessions take a set start.
    await waiting.patch({
      onDemand: { opensAt: noon - HOUR, closesAt: noon },
    });
    await expect(
      waiting.owner.mutation(lifecycle.updateTournamentSetup, {
        ...waiting.event,
        onDemand: false,
        startDate: two,
      }),
    ).rejects.toThrow("waiting on demand");
  });

  test("sharing follows a live session once the newest is over", async () => {
    const { t, owner, event, addTimes, sessions } = await setup({
      publish: true,
    });
    await addTimes(noon, two);
    const [first, second, third] = await sessions();
    await owner.mutation(lifecycle.cancelTournament, {
      tournamentId: third._id,
    });
    for (const { _id } of [first, second])
      await owner.mutation(lifecycle.updateTournamentVisibility, {
        tournamentId: _id,
        visibility: "private",
      });
    expect(await owner.query(api.series.forTournament, event)).toMatchObject({
      newest: { _id: second._id, visibility: "private" },
      registering: { _id: first._id },
    });
    // The page takes its name from the same session, as players see it.
    for (const { _id } of [first, second])
      await owner.mutation(lifecycle.updateTournamentSetup, {
        tournamentId: _id,
        name: "Beginner Pod",
      });
    const { publicCode } = (await owner.query(
      api.series.forTournament,
      event,
    ))!;
    const inviteCode = await owner.mutation(invites.createInviteLink, event);
    const page = await t.query(api.series.get, { publicCode, inviteCode });
    expect(page?.name).toBe("Beginner Pod");
    expect((await t.query(api.series.get, { publicCode }))?.name).toBe(
      "Learn to Play",
    );
    // The cancelled one keeps its number.
    await addTimes(two + HOUR);
    expect((await sessions()).at(-1)?.name).toBe("Beginner Pod #4");
  });

  test("it can't keep running while a session waits at a set time", async () => {
    const { t, owner, event, addTimes, sessions, patch } = await setup({
      publish: true,
    });
    await addTimes(noon);
    const [, second] = await sessions();
    const day = { opensAt: noon - HOUR, closesAt: noon };
    await patch({ onDemand: day, lifecycle: "cancelled" }, second._id);
    const keepRunning = () =>
      owner.mutation(api.series.setRepeats, { ...event, repeats: true });
    await expect(keepRunning()).rejects.toThrow("scheduled sessions");
    await owner.mutation(lifecycle.cancelTournament, event);
    await keepRunning();
    const { seriesId } = second;
    expect(
      await t.run((ctx) => ctx.db.get("eventSeries", seriesId!)),
    ).toMatchObject({ repeats: true });
  });

  test("the page keeps the sessions that finished last", async () => {
    const { t, owner, event, addTimes, sessions, patch } = await setup({
      publish: true,
    });
    const times = (from: number) =>
      Array.from({ length: 12 }, (_, i) => from + i * HOUR);
    await addTimes(...times(noon + 24 * HOUR));
    await addTimes(...times(noon));
    for (const { _id } of await sessions())
      await patch({ lifecycle: "completed" }, _id);
    const { publicCode } = (await owner.query(
      api.series.forTournament,
      event,
    ))!;
    const page = await t.query(api.series.get, { publicCode });
    expect(page?.sessions.map((row) => row.startDate)).toEqual(
      times(noon + 24 * HOUR)
        .reverse()
        .slice(0, 10),
    );
  });

  // Its only other session is cancelled, so the first can keep running.
  async function keepsRunning() {
    const helper = await setup({ publish: true });
    const { t, owner, event, addTimes, read, sessions } = helper;
    await addTimes(noon);
    const [, second] = await sessions();
    await owner.mutation(lifecycle.cancelTournament, {
      tournamentId: second._id,
    });
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      onDemand: true,
    });
    await owner.mutation(api.series.setRepeats, { ...event, repeats: true });
    const seriesId = (await read()).seriesId!;
    const series = () => t.run((ctx) => ctx.db.get("eventSeries", seriesId));
    return { ...helper, seriesId, series };
  }

  test("the next on-demand session never takes a cancelled one's number", async () => {
    const { t, seriesId, sessions, patch } = await keepsRunning();
    vi.setSystemTime(ten);
    await patch({ confirmedRegistrationCount: 8 });
    await t.mutation(internal.series.openNext, { seriesId });
    expect((await sessions()).at(-1)?.name).toBe("Learn to Play #3");
  });

  test("a full session cancelled before the next opens is still followed", async () => {
    const { t, owner, event, seriesId, sessions, patch } = await keepsRunning();
    vi.setSystemTime(ten);
    await patch({ confirmedRegistrationCount: 8 });
    await owner.mutation(lifecycle.cancelTournament, event);
    await t.mutation(internal.series.openNext, { seriesId });
    expect((await sessions()).at(-1)).toMatchObject({
      name: "Learn to Play #3",
      lifecycle: "registration",
    });
  });

  test("cancelling the only on-demand session stops the series", async () => {
    const { owner, event, series } = await keepsRunning();
    expect(await series()).toMatchObject({ repeats: true });
    await owner.mutation(lifecycle.cancelTournament, event);
    expect(await series()).toMatchObject({ repeats: false });
    // Though the last session added was scheduled, it can start again.
    await owner.mutation(api.series.setRepeats, { ...event, repeats: true });
    expect(await series()).toMatchObject({ repeats: true });
  });

  test("the session checked is the one copied", async () => {
    const { t, owner, event, seriesId, sessions, patch } = await keepsRunning();
    vi.setSystemTime(ten);
    await patch({ confirmedRegistrationCount: 8 });
    await t.mutation(internal.series.openNext, { seriesId });
    const third = (await sessions()).at(-1)!;
    await owner.mutation(lifecycle.cancelTournament, {
      tournamentId: third._id,
    });
    // The newest on-demand session decides, whichever the organizer is on.
    await patch({ inviteOnly: true }, third._id);
    await expect(
      owner.mutation(api.series.setRepeats, { ...event, repeats: true }),
    ).rejects.toThrow(
      "Invite only and Automatic waitlist for Learn to Play #3",
    );
    const series = await owner.query(api.series.forTournament, event);
    expect(series?.repeatDay).toEqual(third.onDemand);
  });

  test("an on-demand session keeps running beside a scheduled one under way", async () => {
    const { owner, event, addTimes, sessions, patch } = await setup({
      publish: true,
    });
    await addTimes(noon);
    await patch({ lifecycle: "in_progress" }, (await sessions())[1]._id);
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      onDemand: true,
    });
    await owner.mutation(api.series.setRepeats, { ...event, repeats: true });
    expect(await owner.query(api.series.forTournament, event)).toMatchObject({
      repeats: true,
    });
  });

  test("a public session links to its series past newer private ones", async () => {
    const { t, addTimes, read, sessions, patch } = await setup({
      publish: true,
    });
    await addTimes(...Array.from({ length: 11 }, (_, i) => noon + i * HOUR));
    // Under way or waiting, the page still lists it.
    await patch({ lifecycle: "in_progress" }, (await sessions())[1]._id);
    for (const { _id } of (await sessions()).slice(-10))
      await patch({ visibility: "private" }, _id);
    const { publicCode } = await read();
    const page = await t.query(lifecycle.getPublicTournament, { publicCode });
    expect(page?.series).toMatchObject({ publicCode: expect.any(String) });
  });

  test("a session started early leaves its time free for another", async () => {
    const { addTimes, sessions, patch } = await setup({ publish: true });
    await patch({ lifecycle: "in_progress" });
    await addTimes(ten);
    expect((await sessions()).map((row) => row.startDate)).toEqual([ten, ten]);
  });

  test("a paid event needs payouts ready before it repeats", async () => {
    const { addTimes, patch } = await setup({ publish: true });
    await patch({ entryFeeCents: 500 });
    await expect(addTimes(noon)).rejects.toThrow("Stripe account");
  });
});

describe("organization review", () => {
  const review = (
    t: Awaited<ReturnType<typeof setup>>["t"],
    organizationId: Awaited<ReturnType<typeof seedOrganizer>>["organizationId"],
    reviewStatus: "unreviewed" | "rejected",
  ) =>
    rawSeed(t, "the operator's decision", (ctx) =>
      ctx.db.patch("organizations", organizationId, { reviewStatus }),
    );

  test("a published event takes no more times once its organizer's name is rejected", async () => {
    const { t, addTimes, read } = await setup({ publish: true });
    await review(t, (await read()).organizationId, "rejected");
    await expect(addTimes(noon)).rejects.toThrow("was not approved");
    expect((await read()).seriesId).toBeUndefined();
  });

  test("publishing names the session that can't be shown yet", async () => {
    const { t, owner, event, addTimes, read, sessions } = await setup();
    await addTimes(noon);
    await review(t, (await read()).organizationId, "unreviewed");
    await owner.mutation(lifecycle.updateTournamentVisibility, {
      ...event,
      visibility: "private",
    });
    const publish = () => owner.mutation(lifecycle.publishTournament, event);
    await expect(publish()).rejects.toThrow("Learn to Play #2: ");
    // The organizer's board says so before they try.
    const nextStep = async () =>
      (await owner.query(api.tournaments.rounds.getPairingsBoard, event))
        .nextStep;
    expect(await nextStep()).toMatchObject({
      kind: "publishTournament",
      ready: false,
      reason: expect.stringContaining("Learn to Play #2: "),
    });
    expect((await sessions()).map((row) => row.lifecycle)).toEqual([
      "setup",
      "setup",
    ]);
    await owner.mutation(lifecycle.updateTournamentVisibility, {
      tournamentId: (await sessions())[1]._id,
      visibility: "private",
    });
    expect(await nextStep()).toMatchObject({ ready: true, reason: null });
    await publish();
    expect((await sessions()).map((row) => row.lifecycle)).toEqual([
      "registration",
      "registration",
    ]);
  });

  test("a refusal that covers this session doesn't blame another", async () => {
    const { t, owner, event, addTimes, read } = await setup();
    await addTimes(noon);
    await review(t, (await read()).organizationId, "rejected");
    await expect(
      owner.mutation(lifecycle.publishTournament, event),
    ).rejects.toThrow(/^Your organization's name was not approved/);
  });

  test("a name shortened for its number is checked again", async () => {
    const { owner, event, addTimes, read } = await setup();
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      name: `${"Learn to Play ".repeat(13)}and Other Spice`.padStart(198, "A"),
    });
    await expect(addTimes(noon)).rejects.toThrow("not allowed");
    expect((await read()).seriesId).toBeUndefined();
  });

  test("a cancelled draft leaves the timetable and the others stay", async () => {
    const { owner, event, addTimes, read, sessions } = await setup();
    await addTimes(noon);
    const [, second] = await sessions();
    await owner.mutation(lifecycle.cancelTournament, {
      tournamentId: second._id,
    });
    expect((await read(second._id)).seriesId).toBeUndefined();
    await owner.mutation(lifecycle.publishTournament, event);
    expect((await sessions()).map((row) => row.lifecycle)).toEqual([
      "registration",
    ]);
  });
});
