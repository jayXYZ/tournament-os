import { adjudicate } from "./adjudicationFixtures.runtime";
import * as clocks from "./model/clock";
import { deliverySlots, pushBatchSize } from "./model/delivery";
import { MAX_TOURNAMENT_PLAYERS } from "./model/registrations";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { defaults } from "./model/push";
import { message, send, sendBatch, receipt } from "./model/pushProvider";
import { createConvexTest, drainDeliveries } from "./specHelpers.runtime";
import {
  matchForPlayer,
  organizerDrop,
  organizerIdentity,
  playerIdentity,
  rawSeed,
  seedOrganizer,
  seedTournamentWithPlayers,
} from "./specHelpers";

const push = api.push;
const { rounds, timer } = api.tournaments;
const jobs = internal.outbox;
const device = {
  installation: "12345678-abcd-4040-a111-123456789012",
  permission: "allowed",
  subject: "player-1",
  token: "ExpoPushToken[controlA]",
  platform: "ios",
  environment: "development",
  prefer: true,
} as const;
const second = {
  ...device,
  installation: "12345678-abcd-4040-a111-123456789013",
  token: "ExpoPushToken[controlB]",
};
const all = { ...defaults.push, round: true, reminder: true };
const settings = { ...defaults, enabled: true, push: all, inApp: all };
const now = Date.parse("2026-05-08T14:59:00Z");
const network = vi.fn<typeof fetch>();
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  vi.stubEnv("EXPO_ACCESS_TOKEN", "");
  vi.stubEnv("PUSH_ENVIRONMENT", "");
  network.mockReset();
  vi.stubGlobal("fetch", network);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

async function fixture(autoPublishPairings = true, playerCount = 2) {
  const t = createConvexTest(true);
  const { tournamentId, registrationIds } = await seedTournamentWithPlayers(t, {
    name: "Hidden event",
    autoPublishPairings,
    playerCount,
  });
  const staff = t.withIdentity(organizerIdentity);
  const player = t.withIdentity(playerIdentity(1));
  const opponent = t.withIdentity(playerIdentity(2));
  const event = { tournamentId };
  const start = () => staff.mutation(rounds.startTournament, event);
  const clock = () =>
    staff.mutation(timer.startTimer, { ...event, durationMs: 60000 });
  const schedule = (minutes: number | null) =>
    staff.mutation(push.schedule, { ...event, minutes });
  const drain = () => drainDeliveries(t);
  const deliveries = () =>
    t.run(async (ctx) =>
      (await ctx.db.query("deliveries").take(100)).map((d) => {
        if (d.channel !== "push") throw new Error("Unexpected email");
        return d;
      }),
    );
  const devices = () => player.query(push.devices, {});
  async function claim() {
    const pages = await t.run((ctx) =>
      ctx.db.query("outboxConsumers").take(24),
    );
    for (const page of pages) await t.mutation(jobs.fanOut, { id: page._id });
    await t.mutation(jobs.pump, {});
    const d = (await deliveries()).find((d) => d.state === "leased")!;
    return { id: d._id, attempt: d.attempt };
  }
  const optIn = async () => {
    await player.mutation(push.save, { settings });
    await player.mutation(push.register, device);
  };
  return {
    t,
    staff,
    player,
    opponent,
    tournamentId,
    registrationIds,
    event,
    start,
    clock,
    schedule,
    drain,
    deliveries,
    devices,
    claim,
    optIn,
  };
}

test("a suspended event sends no alerts and takes no player results", async () => {
  const {
    t,
    player,
    tournamentId,
    registrationIds,
    optIn,
    start,
    claim,
    deliveries,
  } = await fixture();
  await optIn();
  await start();
  const lease = await claim();
  const { organizationId } = (await t.run((ctx) =>
    ctx.db.get("tournaments", tournamentId),
  ))!;
  await t.mutation(internal.organizationReviews.suspend, {
    organizationId,
    reviewer: "Operator",
    reason: "Impersonation",
  });
  await t.mutation(internal.organizationReviews.copySuspension, {
    organizationId,
    table: "tournaments",
  });
  expect(await t.mutation(jobs.begin, lease)).toBeNull();
  expect(await deliveries()).toMatchObject([
    { state: "suppressed", suppression: "access" },
  ]);
  const match = await matchForPlayer(t, tournamentId, 1, registrationIds[0]);
  await expect(
    player.mutation(api.tournaments.player.reportMyMatchResult, {
      matchId: match._id,
      myGameWins: 2,
      opponentGameWins: 0,
      gameDraws: 0,
    }),
  ).rejects.toThrow("This event is suspended");
});

test("a clock that runs out during a suspension reminds nobody", async () => {
  const { t, player, event, check, reminders } = await timed();
  const { organizationId } = (await t.run((ctx) =>
    ctx.db.get("tournaments", event.tournamentId),
  ))!;
  await t.mutation(internal.organizationReviews.suspend, {
    organizationId,
    reviewer: "Operator",
    reason: "Impersonation",
  });
  await t.mutation(internal.organizationReviews.copySuspension, {
    organizationId,
    table: "tournaments",
  });
  vi.setSystemTime(now + 480000);
  await check();
  expect(await reminders()).toEqual([]);
  expect(
    await player.query(api.tournaments.player.getMyCurrentMatch, event),
  ).toMatchObject({
    tournament: { suspended: true },
    alerts: { reminder: false },
  });
});

test("permission recovery, reinstall, idempotent refresh and shared phone transfer never expose a token", async () => {
  const { player, opponent, devices, t, optIn, start, claim, deliveries } =
    await fixture();
  expect((await player.query(push.settings, {}))?.settings.enabled).toBe(false);
  await player.mutation(push.register, {
    ...device,
    permission: "denied",
    token: undefined,
  });
  expect(await devices()).toMatchObject([{ available: false }]);
  await optIn();
  await player.mutation(push.register, device);
  expect(await devices()).toHaveLength(1);
  expect(JSON.stringify(await devices())).not.toContain(device.token);
  await player.mutation(push.register, {
    ...device,
    installation: second.installation,
  });
  expect(await devices()).toHaveLength(1);
  await start();
  const lease = await claim();
  await opponent.mutation(push.register, { ...device, subject: "player-2" });
  expect(await devices()).toEqual([]);
  expect(await t.mutation(jobs.begin, lease)).toBeNull();
  expect(await deliveries()).toMatchObject([
    { state: "suppressed", suppression: "destination" },
  ]);
  await expect(opponent.mutation(push.register, device)).rejects.toThrow(
    "Account changed",
  );
  await t.mutation(push.detach, { installation: device.installation });
  expect(await opponent.query(push.devices, {})).toEqual([]);
});

test("one preferred phone, rotation, stale receipts and account-bound taps through rewind", async () => {
  const {
    t,
    staff,
    player,
    opponent,
    devices,
    optIn,
    start,
    claim,
    deliveries,
    event,
  } = await fixture();
  await optIn();
  await player.mutation(push.register, second);
  const [b, a] = await devices();
  expect(b.preferred).toBe(true);
  await start();
  const lease = await claim();
  await player.mutation(push.prefer, { id: a.id });
  const request = await t.mutation(jobs.begin, lease);
  expect(request?.preview?.body).toBe(
    "Tournament started. Your pairing is ready.",
  );
  expect(request?.token).toBeUndefined();
  expect((await deliveries())[0].installationId).toBe(a.id);
  await t.mutation(jobs.finish, { ...lease, response: "accepted" });
  await player.mutation(push.register, {
    ...device,
    token: "ExpoPushToken[controlC]",
    prefer: false,
  });
  await t.mutation(jobs.receipt, {
    ...lease,
    confirmation: "undeliverable",
    invalid: true,
  });
  expect((await devices()).find((d) => d.id === a.id)?.available).toBe(true);
  expect(await t.mutation(jobs.retry, { id: lease.id })).toBe(false);
  const target = { reference: request!.preview!.reference };
  expect(await t.query(push.resolve, target)).toBeNull();
  expect(await opponent.query(push.resolve, target)).toBeNull();
  expect(await player.query(push.resolve, target)).toMatchObject({
    kind: "match",
  });
  await staff.mutation(rounds.rewindLatestRound, event);
  await start();
  expect(await player.query(push.resolve, target)).toBeNull();
  expect(network).not.toHaveBeenCalled();
});

test("held start, release and first timer are distinct and defaults narrow per event", async () => {
  const {
    t,
    player,
    opponent,
    staff,
    tournamentId,
    start,
    clock,
    drain,
    deliveries,
    event,
    optIn,
  } = await fixture(false);
  await optIn();
  await player.mutation(push.save, {
    settings: { ...settings, detailed: true },
  });
  const roundId = await start();
  const [{ match }] = await staff.query(rounds.listRoundPairings, { roundId });
  await staff.mutation(rounds.changeTable, {
    roundId,
    matchId: match._id,
    from: 1,
    to: 173,
    expectedRevision: 0,
    expectedOccupant: null,
  });
  await drain();
  expect(await deliveries()).toMatchObject([
    { notice: "tournament", state: "accepted" },
  ]);
  const reference = (await deliveries())[0].reference;
  expect(await player.query(push.resolve, { reference })).toMatchObject({
    kind: "tournament",
  });
  await staff.mutation(rounds.publishPairings, { roundId });
  const [page] = await t.run((ctx) =>
    ctx.db.query("outboxConsumers").order("desc").take(1),
  );
  await t.mutation(jobs.fanOut, { id: page._id });
  await t.mutation(jobs.pump, {});
  const d = (await deliveries())[1];
  const lease = { id: d._id, attempt: d.attempt };
  const next = await t.mutation(jobs.begin, lease);
  expect(next?.preview?.body).toMatch(/^Table 173 · Player$/);
  expect(JSON.stringify(next?.preview)).not.toMatch(/Hidden|@|controlA/);
  await t.mutation(jobs.finish, { ...lease, response: "accepted" });
  await clock();
  await drain();
  await staff.mutation(timer.pauseTimer, event);
  await staff.mutation(timer.resumeTimer, event);
  await clock();
  await drain();
  expect((await deliveries()).map((d) => d.notice)).toEqual([
    "tournament",
    "pairing",
    "round",
  ]);
  const args = { ownerId: tournamentId };
  await player.mutation(push.override, {
    ...args,
    channels: { push: { ...all, round: false }, inApp: all },
  });
  expect((await player.query(push.settings, args))?.effective.push.round).toBe(
    false,
  );
  expect((await opponent.query(push.settings, args))?.limits).toBeUndefined();
  await player.mutation(push.save, {
    settings: { ...settings, enabled: false },
  });
  expect(
    (await player.query(push.settings, args))?.effective.push.pairing,
  ).toBe(false);
  await player.mutation(push.override, { ...args, channels: null });
  expect((await player.query(push.settings, args))?.limits).toBeUndefined();
});

test("push turned off after a worker claims the send stops it", async () => {
  const { player, t, optIn, start, claim } = await fixture();
  await optIn();
  await start();
  const lease = await claim();
  await player.mutation(push.save, {
    settings: { ...settings, enabled: false },
  });
  expect(await t.mutation(jobs.begin, lease)).toBeNull();
});

async function timed() {
  vi.setSystemTime(now - 60000);
  const f = await fixture();
  await f.optIn();
  await f.opponent.mutation(push.save, { settings });
  await f.opponent.mutation(push.register, { ...second, subject: "player-2" });
  await f.schedule(2);
  const roundId = await f.start();
  await f.drain();
  const matchId = (await f.deliveries())[0].matchId!;
  vi.setSystemTime(now);
  await f.clock();
  const check = () => f.t.mutation(jobs.checkDeadline, { matchId });
  const reminders = async () =>
    (await f.deliveries()).filter((d) => d.notice === "reminder");
  return { ...f, roundId, matchId, check, reminders };
}
// Until the match is reported, the clock decides whether a reminder holds.
test("alerts stop following the clock once the result is in", async () => {
  const { player, matchId, check, reminders } = await timed();
  vi.setSystemTime(now + 180_000);
  await check();
  expect(await reminders()).toHaveLength(2);
  const clockRead = vi.spyOn(clocks, "tournamentClock");
  const alerts = () => player.query(api.tournaments.player.getMyAlerts, {});
  try {
    expect(await alerts()).toMatchObject([{ alerts: { reminder: true } }]);
    expect(clockRead).toHaveBeenCalled();
    await player.mutation(api.tournaments.player.reportMyMatchResult, {
      matchId,
      myGameWins: 2,
      opponentGameWins: 0,
    });
    clockRead.mockClear();
    expect(await alerts()).toMatchObject([{ alerts: { reminder: false } }]);
    expect(clockRead).not.toHaveBeenCalled();
  } finally {
    clockRead.mockRestore();
  }
});

test("15:00 + five minutes + two minutes, pause, reopen and single delivery after restart", async () => {
  const {
    t,
    staff,
    event,
    player,
    matchId,
    roundId,
    check,
    reminders,
    drain,
    clock,
  } = await timed();
  await staff.mutation(timer.setMatchTimeExtension, { matchId, minutes: 5 });
  vi.setSystemTime(now + 480000 - 1);
  await check();
  expect(await reminders()).toEqual([]);
  await staff.mutation(timer.pauseTimer, event);
  vi.setSystemTime(now + 480000);
  await check();
  expect(await reminders()).toEqual([]);
  await staff.mutation(timer.resumeTimer, event);
  await staff.mutation(rounds.setTableEmpty, {
    roundId,
    matchId,
    empty: true,
    expectedRevision: 0,
  });
  vi.advanceTimersByTime(1);
  await check();
  expect(await reminders()).toEqual([]);
  await staff.mutation(rounds.setTableEmpty, {
    roundId,
    matchId,
    empty: false,
    expectedRevision: 1,
  });
  await check();
  expect(await reminders()).toHaveLength(2);
  expect(
    await player.query(api.tournaments.player.getMyCurrentMatch, event),
  ).toMatchObject({ alerts: { reminder: true } });
  await t.mutation(jobs.pump, {});
  for (const d of await reminders())
    await t.action(jobs.dispatch, { id: d._id, attempt: d.attempt });
  expect(await reminders()).toMatchObject([
    { state: "accepted" },
    { state: "accepted" },
  ]);
  const reference = (await reminders())[0].reference;
  const d = (await reminders())[0];
  const viewer =
    d.registrationId ===
    (await player.query(api.tournaments.player.getMyCurrentMatch, event))
      .myRegistrationId
      ? player
      : t.withIdentity(playerIdentity(2));
  expect(await viewer.query(push.resolve, { reference })).toMatchObject({
    kind: "report",
    matchId,
  });
  await clock();
  await drain();
  expect(await reminders()).toMatchObject([{ handoffs: 1 }, { handoffs: 1 }]);
});

test("opponent report beats a retry, while opting out leaves the scoreboard intact", async () => {
  const { t, player, opponent, matchId, check, reminders, event } =
    await timed();
  vi.setSystemTime(now + 180000);
  await check();
  await t.mutation(jobs.pump, {});
  const [a, b] = await reminders();
  const lease = { id: a._id, attempt: a.attempt };
  expect(await t.mutation(jobs.begin, lease)).toBeTruthy();
  vi.setSystemTime(now + 181000);
  await t.mutation(jobs.finish, { ...lease, response: "temporary" });
  await opponent.mutation(api.tournaments.player.reportMyMatchResult, {
    matchId,
    myGameWins: 2,
    opponentGameWins: 1,
  });
  await t.action(jobs.dispatch, { id: b._id, attempt: b.attempt });
  vi.setSystemTime(now + 191000);
  await t.mutation(jobs.pump, {});
  await t.action(jobs.dispatch, { id: a._id, attempt: a.attempt + 1 });
  expect(await reminders()).toMatchObject([
    { state: "suppressed" },
    { state: "suppressed" },
  ]);
  expect(
    await player.query(api.tournaments.player.getMyCurrentMatch, event),
  ).toMatchObject({ kind: "match", match: { matchStatus: "completed" } });
});

test("overtime extension, removal, schedule replacement, role checks and opt-out fence stale jobs", async () => {
  const { t, player, staff, matchId, check, reminders, schedule, event } =
    await timed();
  await expect(
    player.mutation(push.schedule, { ...event, minutes: 0 }),
  ).rejects.toThrow();
  for (const value of [-1, 0.5, Infinity])
    await expect(schedule(value)).rejects.toThrow();
  vi.setSystemTime(now + 180000);
  await check();
  await t.mutation(jobs.pump, {});
  const old = await reminders();
  await staff.mutation(timer.setMatchTimeExtension, { matchId, minutes: 5 });
  for (const d of old)
    expect(
      await t.mutation(jobs.begin, { id: d._id, attempt: d.attempt }),
    ).toBeNull();
  vi.setSystemTime(now + 480000);
  await check();
  expect((await reminders()).map((d) => d.state)).toEqual([
    "suppressed",
    "suppressed",
  ]);
  await staff.mutation(timer.clearMatchTimeExtension, { matchId });
  await schedule(0);
  await player.mutation(push.save, {
    settings: { ...settings, enabled: false },
  });
  await check();
  await t.mutation(jobs.pump, {});
  const pending = (await reminders()).filter((d) => d.state === "leased");
  expect(pending).toHaveLength(1);
  await schedule(null);
  expect(
    await t.mutation(jobs.begin, {
      id: pending[0]._id,
      attempt: pending[0].attempt,
    }),
  ).toBeNull();
});

test("Expo tickets, ambiguous responses, provider delays and permanent token failures use safe fields", async () => {
  vi.stubEnv("EXPO_ACCESS_TOKEN", "fixture");
  const alert = {
    body: "Your pairing is ready.",
    reference: crypto.randomUUID(),
    expiresAt: now + 60000,
  };
  expect(message(device.token, alert).data).toEqual({
    reference: alert.reference,
  });
  const sendOnce = () => send(device.token, alert);
  network.mockResolvedValueOnce(
    Response.json({ data: [{ status: "ok", id: "ticket" }] }),
  );
  expect(await sendOnce()).toEqual({
    response: "accepted",
    providerRef: "ticket",
  });
  network.mockResolvedValueOnce(
    Response.json({
      data: {
        ticket: { status: "error", details: { error: "DeviceNotRegistered" } },
      },
    }),
  );
  expect(await receipt("ticket")).toEqual({
    confirmation: "undeliverable",
    invalid: true,
  });
  network.mockResolvedValueOnce(
    new Response(null, { status: 429, headers: { "Retry-After": "30" } }),
  );
  expect(await sendOnce()).toEqual({
    response: "temporary",
    retryAfterMs: 30000,
  });
  network.mockRejectedValueOnce(new Error(device.token));
  expect(await sendOnce()).toEqual({ response: "uncertain" });
  network.mockResolvedValueOnce(new Response(null, { status: 500 }));
  expect(await sendOnce()).toEqual({ response: "uncertain" });
});

test.each([400, 413])(
  "an Expo batch rejection (%i) retries separately and stops at a single rejection",
  async (status) => {
    vi.stubEnv("EXPO_ACCESS_TOKEN", "fixture");
    vi.stubEnv("PUSH_ENVIRONMENT", "development");
    const { opponent, optIn, start, deliveries, drain } = await fixture();
    await optIn();
    await opponent.mutation(push.save, { settings });
    await opponent.mutation(push.register, { ...second, subject: "player-2" });
    const sends: string[][] = [];
    network.mockImplementation(async (url, init) => {
      if (String(url).endsWith("/getReceipts"))
        return Response.json({ data: { first: { status: "ok" } } });
      const requests: { to: string }[] = JSON.parse(String(init?.body));
      sends.push(requests.map((request) => request.to));
      if (requests.length > 1 || requests[0].to === second.token)
        return new Response(null, { status });
      return Response.json({ data: [{ status: "ok", id: "first" }] });
    });
    await start();
    await drain();
    expect(sends[0].sort()).toEqual([device.token, second.token]);
    expect(sends.slice(1).sort()).toEqual([[device.token], [second.token]]);
    const rows = await deliveries();
    expect(rows.map((d) => d.handoffs)).toEqual([2, 2]);
    expect(rows.map((d) => d.state).sort()).toEqual(["accepted", "failed"]);
  },
);

test("a batch maps each ticket to its device and parks incomplete responses", async () => {
  vi.stubEnv("EXPO_ACCESS_TOKEN", "fixture");
  vi.stubEnv("PUSH_ENVIRONMENT", "development");
  const { t, opponent, optIn, start, deliveries, drain, devices } =
    await fixture();
  await optIn();
  await opponent.mutation(push.save, { settings });
  await opponent.mutation(push.register, { ...second, subject: "player-2" });
  network
    .mockImplementationOnce(async (_, init) => {
      const requests: { to: string }[] = JSON.parse(String(init?.body));
      return Response.json({
        data: requests.map(({ to }) =>
          to === device.token
            ? { status: "ok", id: "one" }
            : { status: "error", details: { error: "DeviceNotRegistered" } },
        ),
      });
    })
    .mockResolvedValueOnce(Response.json({ data: { one: { status: "ok" } } }));
  await start();
  await drain();
  const requests = JSON.parse(String(network.mock.calls[0][1]?.body));
  expect(requests).toHaveLength(2);
  expect(network).toHaveBeenCalledTimes(2);
  expect((await devices())[0].available).toBe(true);
  expect((await opponent.query(push.devices, {}))[0].available).toBe(false);
  expect((await deliveries()).map((d) => d.state).sort()).toEqual([
    "accepted",
    "failed",
  ]);
  expect(
    (await t.run((ctx) => ctx.db.query("deliveryAttempts").take(2))).filter(
      (a) => a.confirmation === "confirmed",
    ),
  ).toHaveLength(1);
  network.mockResolvedValueOnce(
    Response.json({ data: [{ status: "ok", id: "unmatched" }] }),
  );
  expect(await sendBatch(requests)).toEqual([
    { response: "uncertain" },
    { response: "uncertain" },
  ]);
});

test.each([17, 128, 512, MAX_TOURNAMENT_PLAYERS, 2 * MAX_TOURNAMENT_PLAYERS])(
  "provider simulation hands off %i pushes before expiry at 250ms ticket latency",
  async (count) => {
    vi.stubEnv("EXPO_ACCESS_TOKEN", "fixture");
    network.mockImplementation(async (_, init) => {
      const requests: unknown[] = JSON.parse(String(init?.body));
      await new Promise((resolve) => setTimeout(resolve, 250));
      return Response.json({
        data: requests.map(() => ({ status: "ok", id: "receipt" })),
      });
    });
    let accepted = 0;
    const slots = deliverySlots.push;
    for (let offset = 0; offset < count; offset += slots) {
      const wave = Array.from(
        { length: Math.min(slots, count - offset) },
        (_, i) =>
          message(device.token, {
            body: "Your pairing is ready.",
            reference: String(offset + i),
            expiresAt: now + 60000,
          }),
      );
      const batches = [];
      for (let i = 0; i < wave.length; i += pushBatchSize)
        batches.push(sendBatch(wave.slice(i, i + pushBatchSize)));
      await vi.runAllTimersAsync();
      accepted += (await Promise.all(batches))
        .flat()
        .filter((ticket) => ticket.response === "accepted").length;
    }
    expect(accepted).toBe(count);
    expect(network).toHaveBeenCalledTimes(Math.ceil(count / pushBatchSize));
    expect(Date.now() - now).toBeLessThan(60000);
  },
);

test("dispatch integrates an Expo ticket, invalid receipt and fallback on the next notice only", async () => {
  vi.stubEnv("EXPO_ACCESS_TOKEN", "fixture");
  vi.stubEnv("PUSH_ENVIRONMENT", "development");
  const { player, devices, optIn, start, drain, deliveries, clock } =
    await fixture();
  await optIn();
  await player.mutation(push.register, second);
  network
    .mockResolvedValueOnce(
      Response.json({ data: [{ status: "ok", id: "ref" }] }),
    )
    .mockResolvedValueOnce(
      Response.json({
        data: {
          ref: { status: "error", details: { error: "DeviceNotRegistered" } },
        },
      }),
    );
  await start();
  await drain();
  expect(await deliveries()).toMatchObject([
    { state: "accepted", confirmation: "undeliverable", handoffs: 1 },
  ]);
  expect(network).toHaveBeenCalledTimes(2);
  expect((await devices()).map((d) => d.available)).toEqual([false, true]);
  network.mockRejectedValueOnce(new Error("uncertain"));
  await clock();
  await drain();
  expect((await deliveries())[1]).toMatchObject({
    state: "parked",
    handoffs: 1,
  });
  expect(network).toHaveBeenCalledTimes(3);
  expect(JSON.parse(String(network.mock.calls[2][1]?.body))[0].to).toEqual(
    device.token,
  );
});

test("a bye has no invented table, completion opens only that released history row", async () => {
  const { t, registrationIds, staff, start, claim, deliveries } = await fixture(
    true,
    3,
  );
  for (let i = 1; i <= 3; i++) {
    const user = t.withIdentity(playerIdentity(i));
    await user.mutation(push.save, { settings });
    await user.mutation(push.register, {
      ...device,
      subject: playerIdentity(i).subject,
      installation: crypto.randomUUID(),
      token: `ExpoPushToken[control${i}]`,
    });
  }
  const roundId = await start();
  await claim();
  const rows = await staff.query(rounds.listRoundPairings, { roundId });
  const bye = rows.find((r) => r.players.length === 1)!;
  const d = (await deliveries()).find((d) => d.matchId === bye.match._id)!;
  const lease = { id: d._id, attempt: d.attempt };
  const next = await t.mutation(jobs.begin, lease);
  expect(next?.preview?.body).toEqual("Tournament started. You have a bye.");
  const owner = t.withIdentity(
    playerIdentity(registrationIds.indexOf(d.registrationId) + 1),
  );
  await t.mutation(jobs.finish, { ...lease, response: "accepted" });
  expect(
    await owner.query(push.resolve, { reference: d.reference }),
  ).toMatchObject({ kind: "history", round: 1 });
});

test.each(["award", "empty", "cancel", "rewind", "staff score", "drop"])(
  "%s beats an outstanding reminder and a retry",
  async (change) => {
    const {
      t,
      staff,
      matchId,
      roundId,
      check,
      reminders,
      event,
      registrationIds,
    } = await timed();
    vi.setSystemTime(now + 180000);
    await check();
    await t.mutation(jobs.pump, {});
    const [a, b] = await reminders();
    const lease = { id: a._id, attempt: a.attempt };
    expect(await t.mutation(jobs.begin, lease)).toBeTruthy();
    vi.setSystemTime(now + 181000);
    await t.mutation(jobs.finish, { ...lease, response: "temporary" });
    const registrationId = registrationIds[0];
    switch (change) {
      case "award":
        await adjudicate(staff, { kind: "forfeit", matchId, registrationId });
        break;
      case "empty":
        await staff.mutation(rounds.setTableEmpty, {
          matchId,
          roundId,
          empty: true,
          expectedRevision: 0,
        });
        break;
      case "cancel":
        await staff.mutation(api.tournaments.lifecycle.cancelTournament, event);
        break;
      case "rewind":
        await staff.mutation(rounds.rewindLatestRound, event);
        break;
      case "drop":
        await organizerDrop(staff, registrationId);
        break;
      case "staff score": {
        const score = {
          matchId,
          playerOneRegistrationId: registrationId,
          playerTwoRegistrationId: registrationIds[1],
          playerOneGameWins: 2,
          playerTwoGameWins: 0,
        };
        await staff.mutation(rounds.recordMatchResult, score);
        await staff.mutation(rounds.recordMatchResult, {
          ...score,
          playerTwoGameWins: 1,
          note: "Correction",
        });
      }
    }
    await t.action(jobs.dispatch, { id: b._id, attempt: b.attempt });
    vi.setSystemTime(now + 191000);
    await t.mutation(jobs.pump, {});
    await t.action(jobs.dispatch, { id: a._id, attempt: a.attempt + 1 });
    expect(await reminders()).toMatchObject([
      { state: "suppressed" },
      { state: "suppressed" },
    ]);
  },
);

test("rescheduling during a handoff preserves one retry and the other seat’s first in-app reminder", async () => {
  const {
    t,
    staff,
    matchId,
    player,
    opponent,
    event,
    check,
    reminders,
    schedule,
  } = await timed();
  await opponent.mutation(push.save, {
    settings: { ...settings, inApp: { ...all, reminder: false } },
  });
  vi.setSystemTime(now + 180000);
  await check();
  await t.mutation(jobs.pump, {});
  const [a, b] = await reminders();
  for (const d of [a, b])
    expect(
      await t.mutation(jobs.begin, { id: d._id, attempt: d.attempt }),
    ).toBeTruthy();
  const view = api.tournaments.player.getMyCurrentMatch;
  expect((await player.query(view, event)).alerts?.reminder).toBe(true);
  expect((await opponent.query(view, event)).alerts?.reminder).toBe(false);
  await opponent.mutation(push.save, { settings });
  await schedule(1);
  await check();
  expect((await player.query(view, event)).alerts?.reminder).toBe(false);
  expect((await opponent.query(view, event)).alerts?.reminder).toBe(true);
  vi.setSystemTime(now + 181000);
  await t.mutation(jobs.finish, {
    id: a._id,
    attempt: a.attempt,
    response: "temporary",
  });
  await t.mutation(jobs.finish, {
    id: b._id,
    attempt: b.attempt,
    response: "accepted",
  });
  vi.setSystemTime(now + 191000);
  await t.mutation(jobs.pump, {});
  await t.action(jobs.dispatch, { id: a._id, attempt: a.attempt + 1 });
  expect(await reminders()).toMatchObject([
    { handoffs: 2, state: "accepted" },
    { handoffs: 1, state: "accepted" },
  ]);
  expect(
    (await staff.query(rounds.listRoundPairings, { roundId: a.roundId! }))[0]
      .match._id,
  ).toBe(matchId);
});

test("a child delivery resolves the authorized convention from the reference alone", async () => {
  const { t, player, staff, tournamentId, start, claim, optIn } =
    await fixture();
  const tournament = (await t.run((ctx) =>
    ctx.db.get("tournaments", tournamentId),
  ))!;
  const conventionId = await staff.mutation(
    api.conventions.lifecycle.createConvention,
    {
      organizationId: tournament.organizationId,
      name: "Convention",
      startDate: now,
      endDate: now + 86400000,
      playerCapacity: 50,
    },
  );
  await staff.mutation(api.conventions.lifecycle.publishConvention, {
    conventionId,
  });
  await staff.mutation(api.conventions.events.attachTournament, {
    conventionId,
    tournamentId,
  });
  await optIn();
  await start();
  const lease = await claim();
  const request = await t.mutation(jobs.begin, lease);
  const payload = message(device.token, request!.preview!);
  expect(JSON.stringify(payload)).not.toContain("Convention");
  expect(await player.query(push.resolve, payload.data)).toMatchObject({
    kind: "match",
    convention: { kind: "convention" },
  });
});

test("clock observation precedes first-time settings opt-in", async () => {
  const { player, event, start, clock } = await fixture();
  await start();
  await clock();
  const view = api.tournaments.player.getMyCurrentMatch;
  expect((await player.query(view, event)).alerts).toMatchObject({
    clockStarted: true,
    inApp: { round: false },
  });
  await player.mutation(push.save, { settings });
  expect((await player.query(view, event)).alerts).toMatchObject({
    clockStarted: true,
    inApp: { round: true },
  });
});

test("one web alert changes alone, whatever the phone saved since", async () => {
  const { player, t, event } = await fixture();
  const account = async () => (await player.query(push.settings, {}))!.settings;
  await player.mutation(push.setAlert, { alert: "round", on: true });
  expect(await account()).toEqual({
    ...defaults,
    inApp: { ...defaults.inApp, round: true },
  });
  const phone = {
    ...settings,
    detailed: true,
  };
  await player.mutation(push.save, { settings: phone });
  await player.mutation(push.setAlert, { alert: "pairing", on: false });
  expect(await account()).toEqual({
    ...phone,
    inApp: { ...all, pairing: false },
  });

  const ownerId = event.tournamentId;
  const limits = async () =>
    (await player.query(push.settings, { ownerId }))?.limits;
  const setAlert = (on: boolean) =>
    player.mutation(push.setAlert, { ownerId, alert: "round", on });
  await setAlert(false);
  expect(await limits()).toEqual({
    inApp: { ...all, round: false },
    push: all,
  });
  await setAlert(true);
  expect(await limits()).toBeUndefined();
  const muted = { ...all, pairing: false };
  await player.mutation(push.override, {
    ownerId,
    channels: { inApp: all, push: muted },
  });
  await setAlert(false);
  await setAlert(true);
  expect(await limits()).toEqual({ inApp: all, push: muted });
  await expect(
    t
      .withIdentity(playerIdentity(9))
      .mutation(push.setAlert, { ownerId, alert: "round", on: false }),
  ).rejects.toThrow();
});

test("late accepted tickets recover the receipt without resending, and device choice respects the environment", async () => {
  vi.stubEnv("EXPO_ACCESS_TOKEN", "fixture");
  vi.stubEnv("PUSH_ENVIRONMENT", "development");
  const { t, player, devices, optIn, start, claim, deliveries } =
    await fixture();
  await optIn();
  await player.mutation(push.register, {
    ...second,
    environment: "production",
  });
  const [other, preferred] = await devices();
  expect(other.available).toBe(false);
  expect(preferred.preferred).toBe(true);
  await expect(player.mutation(push.prefer, { id: other.id })).rejects.toThrow(
    "unavailable",
  );
  await start();
  const lease = await claim();
  const next = await t.mutation(jobs.begin, lease);
  expect(message(device.token, next!.preview!).priority).toBe("high");
  vi.setSystemTime(now + 16000);
  await t.mutation(jobs.sweep, {});
  expect((await deliveries())[0].state).toBe("parked");
  await t.mutation(jobs.finish, {
    ...lease,
    response: "accepted",
    providerRef: "late-ticket",
  });
  expect(await t.query(jobs.pendingReceipt, lease)).toBe("late-ticket");
  expect(await t.mutation(jobs.retry, { id: lease.id })).toBe(false);
});

test("transferring a token at the device cap keeps the remaining phones", async () => {
  const { player, devices, optIn } = await fixture();
  await optIn();
  for (let i = 0; i < 11; i++)
    await player.mutation(push.register, {
      ...device,
      installation: crypto.randomUUID(),
      token: `ExpoPushToken[capacity${i}]`,
    });
  await player.mutation(push.register, {
    ...device,
    installation: crypto.randomUUID(),
  });
  expect(await devices()).toHaveLength(12);
});

test.each([true, false])(
  "first release records the category actually handed off when push pairing is %s",
  async (pairing) => {
    const { player, t, optIn, start, claim } = await fixture();
    await optIn();
    await start();
    const lease = await claim();
    await player.mutation(push.save, {
      settings: {
        ...settings,
        push: { ...all, pairing, tournament: !pairing },
      },
    });
    const request = await t.mutation(jobs.begin, lease);
    expect(request?.preview?.body).toBe(
      pairing ? "Your pairing is ready." : "Tournament started.",
    );
    const reference = request!.preview!.reference;
    await player.mutation(push.save, { settings });
    expect(await player.query(push.resolve, { reference })).toMatchObject({
      foreground: { notice: pairing ? "pairing" : "tournament" },
    });
  },
);

test("a drafted event's first round announces only the pairing", async () => {
  const { t, staff, event, optIn, start, claim } = await fixture();
  await optIn();
  await rawSeed(t, "a draft event", (ctx) =>
    ctx.db.patch("tournaments", event.tournamentId, { format: "draft" }),
  );
  const { phases } = await staff.query(rounds.getPairingsBoard, event);
  const phaseId = phases[0].phase._id;
  await staff.mutation(api.tournaments.draft.startDraft, { phaseId });
  await staff.mutation(api.tournaments.draft.startDeckBuilding, { phaseId });
  await start();
  const request = await t.mutation(jobs.begin, await claim());
  expect(request?.preview?.body).toBe("Your pairing is ready.");
});

test("publishing held pairings before fanout preserves a start-only subscription", async () => {
  const { t, staff, player, optIn, start, claim, deliveries } =
    await fixture(false);
  await optIn();
  await player.mutation(push.save, {
    settings: { ...settings, push: { ...all, pairing: false } },
  });
  const roundId = await start();
  await staff.mutation(rounds.publishPairings, { roundId });
  const lease = await claim();
  expect((await t.mutation(jobs.begin, lease))?.preview?.body).toBe(
    "Tournament started.",
  );
  expect(await deliveries()).toMatchObject([{ notice: "tournament" }]);
});

test("a later deadline can absorb Retry-After but cannot revive a permanent refusal", async () => {
  const { t, check, reminders, schedule } = await timed();
  vi.setSystemTime(now + 180000);
  await check();
  await t.mutation(jobs.pump, {});
  const [a, b] = await reminders();
  for (const d of [a, b]) {
    const lease = { id: d._id, attempt: d.attempt };
    expect(await t.mutation(jobs.begin, lease)).toBeTruthy();
    vi.setSystemTime(now + 181000);
    await t.mutation(jobs.finish, {
      ...lease,
      response: d === a ? "temporary" : "permanent",
      retryAfterMs: 90000,
    });
  }
  expect(await reminders()).toMatchObject([
    { state: "failed" },
    { state: "failed" },
  ]);
  await schedule(3);
  vi.setSystemTime(now + 240000);
  await check();
  await t.mutation(jobs.pump, {});
  expect(await reminders()).toMatchObject([
    { state: "ready", dueAt: now + 271000 },
    { state: "failed" },
  ]);
  vi.setSystemTime(now + 271000);
  await t.mutation(jobs.pump, {});
  await t.action(jobs.dispatch, { id: a._id, attempt: a.attempt + 1 });
  expect(await reminders()).toMatchObject([
    { state: "accepted", handoffs: 2 },
    { state: "failed", handoffs: 1 },
  ]);
});

test("an expired retry can use its last handoff on a new deadline while an uncertain send stays parked", async () => {
  const { t, staff, matchId, check, reminders } = await timed();
  vi.setSystemTime(now + 180000);
  await check();
  await t.mutation(jobs.pump, {});
  const [a, b] = await reminders();
  for (const d of [a, b]) {
    const lease = { id: d._id, attempt: d.attempt };
    expect(await t.mutation(jobs.begin, lease)).toBeTruthy();
    vi.setSystemTime(now + 181000);
    await t.mutation(jobs.finish, {
      ...lease,
      response: d === a ? "temporary" : "uncertain",
      retryAfterMs: 58000,
    });
  }
  vi.setSystemTime(now + 182000);
  await staff.mutation(timer.setMatchTimeExtension, { matchId, minutes: 5 });
  vi.setSystemTime(now + 241000);
  await t.mutation(jobs.pump, {});
  expect(await reminders()).toMatchObject([
    { state: "suppressed", suppression: "expired", handoffs: 1 },
    { state: "parked", handoffs: 1 },
  ]);
  // A five-minute grant in overtime starts at the grant, then add the offset.
  vi.setSystemTime(now + 182000 + 300000 + 120000);
  await check();
  await t.mutation(jobs.pump, {});
  await t.action(jobs.dispatch, { id: a._id, attempt: a.attempt + 1 });
  expect(await reminders()).toMatchObject([
    { state: "accepted", handoffs: 2 },
    { state: "parked", handoffs: 1 },
  ]);
});

test("a denied operator retry during a pause preserves a permanent refusal through resume", async () => {
  const { t, staff, event, check, reminders } = await timed();
  vi.setSystemTime(now + 180000);
  await check();
  await t.mutation(jobs.pump, {});
  const [a, b] = await reminders();
  for (const d of [a, b]) {
    const lease = { id: d._id, attempt: d.attempt };
    expect(await t.mutation(jobs.begin, lease)).toBeTruthy();
    await t.mutation(jobs.finish, {
      ...lease,
      response: d === a ? "permanent" : "accepted",
    });
  }
  await staff.mutation(timer.pauseTimer, event);
  expect(await t.mutation(jobs.retry, { id: a._id })).toBe(false);
  vi.setSystemTime(now + 182000);
  await staff.mutation(timer.resumeTimer, event);
  await check();
  await t.mutation(jobs.pump, {});
  expect(await reminders()).toMatchObject([
    { state: "failed", handoffs: 1, attempt: 1 },
    { state: "accepted", handoffs: 1, attempt: 1 },
  ]);
});

const day = {
  opensAt: Date.parse("2026-05-08T12:00Z"),
  closesAt: Date.parse("2026-05-08T22:00Z"),
};

// Two-player sessions with check-in on, and player 1's phone registered.
async function lineFixture() {
  const t = createConvexTest(true);
  const { organizationId } = await seedOrganizer(t);
  const staff = t.withIdentity(organizerIdentity);
  const player = t.withIdentity(playerIdentity(1));
  const tournamentId = await staff.mutation(
    api.tournaments.lifecycle.createTournamentWithPhases,
    {
      organizationId,
      name: "Hidden event",
      onDemand: day,
      repeats: true,
      playerCapacity: 2,
      format: "standard",
      phases: [{ phaseOrder: 1, phaseRoundMode: "dynamic" }],
    },
  );
  const event = { tournamentId };
  await staff.mutation(api.tournaments.lifecycle.publishTournament, event);
  const settle = async (ms = 0) => {
    vi.advanceTimersByTime(ms);
    for (let i = 0; i < 30; i++) {
      vi.advanceTimersByTime(1);
      await t.finishInProgressScheduledFunctions();
    }
  };
  const join = async (...players: number[]) => {
    for (const n of players)
      await t
        .withIdentity(playerIdentity(n))
        .mutation(api.tournaments.registrations.registerSelf, event);
    await settle();
  };
  const optIn = async (changes: Partial<typeof settings> = {}) => {
    await player.mutation(api.users.upsertMe, {});
    await player.mutation(push.save, { settings: { ...settings, ...changes } });
    await player.mutation(push.register, device);
  };
  const asked = () =>
    t.run(async (ctx) =>
      (await ctx.db.query("deliveries").take(100)).flatMap((d) =>
        d.channel === "push" && d.notice === "check_in" ? [d] : [],
      ),
    );
  const seat = async () =>
    (await player.query(api.tournaments.player.getMySeat, event))!;
  return { t, staff, player, event, settle, join, optIn, asked, seat };
}

test("a seat from a line asks its player once to check in, and opens the session", async () => {
  const { t, player, join, optIn, asked, seat, settle } = await lineFixture();
  await optIn();
  await join(1, 2);
  const { tournamentId, publicCode, checkIn } = await seat();
  // Player 2 has no phone.
  const [sent, ...rest] = await asked();
  expect(rest).toEqual([]);
  expect(sent).toMatchObject({
    ownerId: tournamentId,
    state: "accepted",
    simulated: true,
    expiresAt: checkIn!.by,
  });
  expect(sent).not.toHaveProperty("roundId");
  const resolve = () =>
    player.query(push.resolve, { reference: sent.reference });
  expect(await resolve()).toMatchObject({
    kind: "tournament",
    code: publicCode,
    foreground: { notice: "check_in" },
  });
  expect(
    await t
      .withIdentity(playerIdentity(2))
      .query(push.resolve, { reference: sent.reference }),
  ).toBeNull();
  // Opened too late, it leads to the line, which says what happened.
  await settle(5 * 60_000);
  const late = await resolve();
  expect(late).toMatchObject({ kind: "tournament" });
  expect(late!.code).not.toBe(publicCode);
  expect(await asked()).toHaveLength(1);
});

test("each new deadline asks again, and a check-in or the settings stop it", async () => {
  const { t, staff, player, join, optIn, asked, seat, settle } =
    await lineFixture();
  await optIn();
  await join(1, 2);
  const { tournamentId } = await seat();
  const [first] = await asked();
  // Still waiting to be sent when the player checks in.
  await t.run((ctx) =>
    ctx.db.patch("deliveries", first._id, {
      state: "ready",
      dueAt: Date.now(),
      attempt: 5,
    }),
  );
  await player.mutation(api.tournaments.player.checkInSelf, { tournamentId });
  await t.mutation(jobs.pump, { channel: "push" });
  await t.mutation(jobs.beginPush, { leases: [{ id: first._id, attempt: 6 }] });
  expect(await asked()).toMatchObject([
    { state: "suppressed", suppression: "finished" },
  ]);
  // Staff undo it, which starts the player's time again.
  const entry = await t.run((ctx) =>
    ctx.db.get("tournamentRegistrations", first.registrationId),
  );
  vi.advanceTimersByTime(1000);
  await staff.mutation(api.tournaments.registrations.setAttendance, {
    tournamentId,
    registrationId: first.registrationId,
    expectedRevision: entry!.attendanceRevision!,
    decision: null,
  });
  await settle();
  const again = (await asked()).find((d) => d._id !== first._id);
  expect(again).toMatchObject({
    state: "accepted",
    expiresAt: (await seat()).checkIn!.by,
  });
});

test("a check-in push follows the start switch", async () => {
  for (const changes of [
    { push: { ...all, tournament: false } },
    { enabled: false },
  ]) {
    const { join, optIn, asked, seat } = await lineFixture();
    await optIn(changes);
    await join(1, 2);
    expect((await seat()).checkIn).not.toBeNull();
    expect(await asked()).toEqual([]);
  }
});

test("a live check-in push names neither the event nor its players", async () => {
  vi.stubEnv("EXPO_ACCESS_TOKEN", "secret");
  vi.stubEnv("PUSH_ENVIRONMENT", "development");
  network.mockImplementation(async () =>
    Response.json({ data: [{ status: "ok", id: "ticket" }] }),
  );
  const { join, optIn, seat } = await lineFixture();
  await optIn();
  await join(1, 2);
  const [[, request]] = network.mock.calls;
  expect(JSON.parse(String(request!.body))).toMatchObject([
    {
      to: device.token,
      body: "You have a seat. Check in now to keep it.",
      expiration: Math.floor((await seat()).checkIn!.by! / 1000),
    },
  ]);
  expect(network).toHaveBeenCalledOnce();
});
