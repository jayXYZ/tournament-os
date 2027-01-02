import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { defaults } from "./model/push";
import { createConvexTest } from "./specHelpers.runtime";
import {
  matchForPlayer,
  organizerDrop,
  organizerIdentity,
  playOutCurrentRound,
  playerIdentity,
  rawSeed,
  seedTournamentWithPlayers,
} from "./specHelpers";

const { rounds, timer, player: playerApi } = api.tournaments;
const query = playerApi.getMyAlerts;
const all = { tournament: true, pairing: true, round: true, reminder: true };
const now = Date.parse("2026-05-08T14:59:00Z");
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
});
afterEach(() => vi.useRealTimers());

async function fixture(
  autoPublishPairings = true,
  playerCount = 2,
  options: Pick<
    Parameters<typeof seedTournamentWithPlayers>[1],
    "format" | "phases"
  > = {},
) {
  const t = createConvexTest(true);
  const { tournamentId, registrationIds } = await seedTournamentWithPlayers(t, {
    name: "Friday Modern",
    autoPublishPairings,
    playerCount,
    ...options,
  });
  const staff = t.withIdentity(organizerIdentity);
  const player = t.withIdentity(playerIdentity(1));
  // What alerts read must always agree with the player's own view.
  const event = { tournamentId };
  async function observe(number = 1) {
    const player = t.withIdentity(playerIdentity(number));
    const alerts = await player.query(query, {});
    const view = await player.query(playerApi.getMyCurrentMatch, event);
    expect(alerts).toHaveLength(1);
    const [found] = alerts;
    expect(found).toMatchObject({
      myRegistrationId: view.myRegistrationId,
      myRegistrationStatus: view.myRegistrationStatus,
      tournament: {
        name: view.tournament.name,
        lifecycle: view.tournament.lifecycle,
      },
    });
    expect(found.kind === "match").toBe(view.kind === "match");
    expect(found.kind === "pairings_pending").toBe(
      view.kind === "pairings_pending",
    );
    if (found.kind === "match" && view.kind === "match") {
      expect(view.round).toMatchObject(found.round);
      expect(view.match).toMatchObject(found.match);
      expect(found.match.alertsRetired).toBe(view.match.alertsRetired);
      expect(view.me).toMatchObject(found.me);
    }
    if (view.alerts) expect(found.alerts).toEqual(view.alerts);
    return { ...found, view: view.kind };
  }
  return {
    t,
    staff,
    player,
    tournamentId,
    registrationIds,
    event,
    observe,
    start: () => staff.mutation(rounds.startTournament, event),
  };
}

test("only the viewer's own active seats appear", async () => {
  const { t, staff, player, tournamentId, registrationIds } = await fixture(
    true,
    4,
  );
  expect(await t.query(query, {})).toEqual([]);
  expect(await t.withIdentity(playerIdentity(9)).query(query, {})).toEqual([]);
  expect(await staff.query(query, {})).toEqual([]);
  const [mine] = await player.query(query, {});
  expect(mine).toEqual({
    kind: "waiting",
    publicCode: expect.any(String),
    tournament: { name: "Friday Modern", lifecycle: "upcoming" },
    myRegistrationId: registrationIds[0],
    myRegistrationStatus: "active",
  });
  await staff.mutation(rounds.startTournament, { tournamentId });
  expect(await player.query(query, {})).toHaveLength(1);
  await organizerDrop(staff, registrationIds[0]);
  expect(await player.query(query, {})).toEqual([]);
});

test("held pairings stay hidden until they are published", async () => {
  const { t, staff, start, observe, tournamentId, registrationIds } =
    await fixture(false);
  expect((await observe()).kind).toBe("waiting");
  const roundId = await start();
  const match = await matchForPlayer(t, tournamentId, 1, registrationIds[0]);
  const { view: _view, ...pending } = await observe();
  expect(pending.kind).toBe("pairings_pending");
  expect(Object.keys(pending).sort()).toEqual([
    "alerts",
    "kind",
    "myRegistrationId",
    "myRegistrationStatus",
    "publicCode",
    "tournament",
  ]);
  expect(JSON.stringify(pending)).not.toContain(match._id);
  await staff.mutation(rounds.publishPairings, { roundId });
  const released = await observe();
  expect(released).toMatchObject({
    kind: "match",
    round: { roundNumber: 1 },
    match: { _id: match._id, tableNumber: match.tableNumber },
    me: { isBye: false },
  });
  // Nothing about the opponent.
  expect(JSON.stringify(released)).not.toContain(registrationIds[1]);
  expect(JSON.stringify(released)).not.toContain(playerIdentity(2).name);
});

test("a result, the next round and a rewind follow the player's view", async () => {
  const { t, staff, player, start, observe, event, registrationIds } =
    await fixture();
  const roundId = await start();
  const match = await matchForPlayer(
    t,
    event.tournamentId,
    1,
    registrationIds[0],
  );
  await player.mutation(playerApi.reportMyMatchResult, {
    matchId: match._id,
    myGameWins: 2,
    opponentGameWins: 0,
  });
  expect(await observe()).toMatchObject({
    match: { matchStatus: "completed" },
  });
  await staff.mutation(rounds.completeRound, { roundId });
  expect((await observe()).kind).toBe("waiting");
  await staff.mutation(rounds.generateNextRound, event);
  const next = await observe();
  expect(next).toMatchObject({ kind: "match", round: { roundNumber: 2 } });
  expect(next).not.toMatchObject({ match: { _id: match._id } });
  // Back on the first match, whose round has already been announced.
  await staff.mutation(rounds.rewindLatestRound, event);
  expect(await observe()).toMatchObject({
    match: { _id: match._id, alertsRetired: true },
  });
});

test.each([
  { format: "draft" as const, playerMeeting: false, opening: "draft" },
  {
    format: "standard" as const,
    playerMeeting: true,
    opening: "player_meeting",
  },
])(
  "a whole $format event follows each player's view",
  async ({ format, playerMeeting, opening }) => {
    const phase = {
      phaseRoundMode: "fixed" as const,
      phaseTotalRounds: 1,
      playerMeeting,
    };
    const { t, staff, player, observe, event } = await fixture(true, 3, {
      format,
      phases: [
        { ...phase, phaseOrder: 1 },
        { ...phase, phaseOrder: 2 },
      ],
    });
    const seen: string[] = [];
    for (let step = 0; step < 12; step++) {
      const board = await staff.query(rounds.getPairingsBoard, event);
      if (board.tournament.lifecycle === "completed") break;
      for (const number of [1, 2, 3]) {
        const found = await observe(number);
        const state =
          found.kind === "match" && found.me.isBye ? "bye" : found.view;
        if (!seen.includes(state)) seen.push(state);
      }
      const round = await staff.query(rounds.getCurrentRound, event);
      if (round?.roundStatus === "in_progress")
        await playOutCurrentRound(t, event.tournamentId);
      else
        await staff.mutation(rounds.advance, {
          ...event,
          expectedTarget: board.advanceTarget,
        });
    }
    // Over for everyone, so nobody is left listening to it.
    expect(await player.query(query, {})).toEqual([]);
    expect(seen.sort()).toEqual(
      ["between_rounds", "bye", "match", "not_started", opening].sort(),
    );
  },
);

test("a late player waits out the rounds they missed", async () => {
  const { t, staff, observe, start, event } = await fixture(true, 4);
  await start();
  const player = { displayName: "Late", email: playerIdentity(5).email };
  const args = { ...event, player };
  await staff.mutation(api.tournaments.registrations.admitLatePlayer, {
    ...args,
    reason: "Travel delay",
    expected: await staff.query(
      api.tournaments.registrations.previewLateEntry,
      args,
    ),
  });
  await t.withIdentity(playerIdentity(5)).mutation(api.users.upsertMe, {});
  expect(await observe(5)).toMatchObject({ kind: "waiting", view: "no_match" });
});

test("the clock, a due reminder and settings reach the alerts", async () => {
  vi.setSystemTime(now - 60000);
  const { t, staff, player, start, observe, event, registrationIds } =
    await fixture();
  await player.mutation(api.push.save, {
    settings: {
      ...defaults,
      inApp: all,
    },
  });
  await staff.mutation(api.push.schedule, { ...event, minutes: 2 });
  await start();
  const match = await matchForPlayer(
    t,
    event.tournamentId,
    1,
    registrationIds[0],
  );
  expect((await observe()).alerts).toEqual({
    inApp: all,
    clockStarted: false,
    reminder: false,
  });
  vi.setSystemTime(now);
  await staff.mutation(timer.startTimer, { ...event, durationMs: 60000 });
  expect((await observe()).alerts).toMatchObject({
    clockStarted: true,
    reminder: false,
  });
  // The clock plus two minutes.
  vi.setSystemTime(now + 180000);
  await t.mutation(internal.outbox.checkDeadline, { matchId: match._id });
  expect((await observe()).alerts).toMatchObject({ reminder: true });
  await player.mutation(api.push.setAlert, {
    ownerId: event.tournamentId,
    alert: "pairing",
    on: false,
  });
  expect((await observe()).alerts?.inApp).toEqual({ ...all, pairing: false });
});

test("suspended, cleaned-up and finished events alert nobody", async () => {
  const { t, staff, player, start, event } = await fixture();
  await start();
  const set = (patch: { suspended?: true; pendingCleanup?: "delete" }) =>
    rawSeed(t, "the flag alone is under test", (ctx) =>
      ctx.db.patch("tournaments", event.tournamentId, patch),
    );
  await set({ suspended: true });
  expect(await player.query(query, {})).toEqual([]);
  await set({ suspended: undefined, pendingCleanup: "delete" });
  expect(await player.query(query, {})).toEqual([]);
  await set({ pendingCleanup: undefined });
  expect(await player.query(query, {})).toHaveLength(1);
  await staff.mutation(api.tournaments.lifecycle.cancelTournament, event);
  expect(await player.query(query, {})).toEqual([]);
});

test("every event the viewer is playing in is listed", async () => {
  const { t, staff, player, tournamentId } = await fixture();
  const { organizationId } = (await t.run((ctx) =>
    ctx.db.get("tournaments", tournamentId),
  ))!;
  const second = await staff.mutation(
    api.tournaments.lifecycle.createTournamentWithPhases,
    {
      organizationId,
      name: "Sunday Draft",
      startDate: now + 1000,
      playerCapacity: 16,
      format: "standard",
      phases: [{ phaseOrder: 1, phaseRoundMode: "fixed", phaseTotalRounds: 3 }],
    },
  );
  await staff.mutation(api.tournaments.lifecycle.publishTournament, {
    tournamentId: second,
  });
  await player.mutation(api.tournaments.registrations.registerSelf, {
    tournamentId: second,
  });
  const names = async () =>
    (await player.query(query, {})).map((event) => event.tournament.name);
  expect(await names()).toEqual(["Friday Modern", "Sunday Draft"]);
});

test("cancelled and dropped entries never crowd out the events being played", async () => {
  const { t, player, registrationIds } = await fixture();
  await rawSeed(t, "more finished entries than one read takes", async (ctx) => {
    const { _id, _creationTime, ...entry } = (await ctx.db.get(
      "tournamentRegistrations",
      registrationIds[0],
    ))!;
    for (let i = 0; i < 70; i++)
      await ctx.db.insert("tournamentRegistrations", {
        ...entry,
        // Sooner than the one being played, so they would be read first.
        tournamentStartDate: 1 + i,
        ...(i % 2
          ? { entryStatus: "cancelled" }
          : { participationStatus: "dropped" }),
      });
  });
  const found = await player.query(query, {});
  expect(found.map((event) => event.myRegistrationId)).toEqual([
    registrationIds[0],
  ]);
});
