import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { capture } from "./outbox";
import { deliverySlots, leaseMs, retryAt } from "./model/delivery";
import { recordFact } from "./model/outbox";
import { participationCounts } from "./model/participation";
import {
  organizerReinstate,
  organizerDrop,
  organizerIdentity,
  playerIdentity,
  playOutCurrentRound,
  seedTournamentWithPlayers,
  patchTournament,
  tournamentState,
} from "./specHelpers";
import { createConvexTest, drainDeliveries } from "./specHelpers.runtime";

const { rounds, timer } = api.tournaments;
const jobs = internal.outbox;
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

async function fixture(playerCount = 2, autoPublishPairings = true) {
  const t = createConvexTest(true);
  const { tournamentId, registrationIds } = await seedTournamentWithPlayers(t, {
    name: "Private event",
    playerCount,
    autoPublishPairings,
  });
  const organizer = t.withIdentity(organizerIdentity);
  const start = () =>
    organizer.mutation(rounds.startTournament, { tournamentId });
  const configure = (
    i: number,
    response: "temporary" | "permanent" | "accepted" | "uncertain" = "accepted",
    retryAfterMs?: number,
  ) =>
    t.mutation(jobs.configureCapture, {
      registrationId: registrationIds[i],
      enabled: true,
      response,
      retryAfterMs,
    });
  const events = () => t.run((ctx) => ctx.db.query("domainEvents").take(100));
  const deliveries = () =>
    t.run(async (ctx) =>
      (await ctx.db.query("deliveries").take(100)).filter(
        (d) => d.channel === "push",
      ),
    );
  const attempts = () =>
    t.run((ctx) => ctx.db.query("deliveryAttempts").take(100));
  const pages = () => t.run((ctx) => ctx.db.query("outboxConsumers").take(10));
  const claim = async () => {
    const [job] = await pages();
    await t.mutation(jobs.fanOut, { id: job._id });
    await t.mutation(jobs.pump, {});
    const [d] = await deliveries();
    return { id: d._id, attempt: d.attempt };
  };
  return {
    t,
    tournamentId,
    registrationIds,
    organizer,
    start,
    configure,
    events,
    deliveries,
    attempts,
    pages,
    claim,
  };
}

test("publication is the only pairing consumer, five minutes before the first clock start", async () => {
  const {
    t,
    tournamentId,
    organizer,
    configure,
    start,
    events,
    deliveries,
    attempts,
    pages,
  } = await fixture(3, false);
  for (let i = 0; i < 3; i++) await configure(i);
  const roundId = await start();
  expect(await pages()).toEqual([]);
  const player = t.withIdentity(playerIdentity(1));
  expect(
    (
      await player.query(api.tournaments.player.getMyCurrentMatch, {
        tournamentId,
      })
    ).kind,
  ).toBe("pairings_pending");
  await expect(
    organizer.mutation(timer.startTimer, { tournamentId }),
  ).rejects.toThrow("not been published");
  await organizer.mutation(rounds.publishPairings, { roundId });
  await organizer.mutation(rounds.publishPairings, { roundId });
  await drainDeliveries(t);
  expect(await deliveries()).toHaveLength(3);
  for (const d of await deliveries())
    expect(d).toMatchObject({
      channel: "push",
      state: "accepted",
      attempt: 1,
      roundId,
    });
  expect(
    (await attempts()).filter((row) => row.capture?.table === null),
  ).toMatchObject([
    { capture: { round: 1, table: null }, outcome: "accepted" },
  ]);
  expect((await pages()).length).toBe(1);
  vi.setSystemTime(Date.now() + 300_000);
  const now = Date.now();
  await organizer.mutation(timer.startTimer, {
    tournamentId,
    durationMs: 50 * 60_000,
  });
  expect(
    (await t.run((ctx) => tournamentState(ctx, tournamentId)))?.roundTimer,
  ).toMatchObject({ startedAt: now, endsAt: now + 50 * 60_000 });
  expect(
    (await t.query(jobs.diagnostics, { now: now + 60_000 })).oldestPageAgeMs,
  ).toBeNull();
  for (const fn of [
    timer.pauseTimer,
    timer.resumeTimer,
    timer.startTimer,
    timer.clearTimer,
    timer.startTimer,
  ])
    await organizer.mutation(fn, { tournamentId });
  const facts = await events();
  const kinds = facts.map((e) => e.fact.kind);
  for (const kind of [
    "tournament_started",
    "pairings_generated",
    "pairings_published",
    "round_started",
    "result_recorded",
  ])
    expect(kinds.filter((k) => k === kind)).toHaveLength(1);
  expect(kinds.filter((k) => k === "timer_changed")).toHaveLength(6);
  expect(facts.find((e) => e.fact.kind === "round_started")?.occurredAt).toBe(
    now,
  );
  expect(
    facts.find((e) => e.fact.kind === "pairings_generated")?.correlationId,
  ).toBe(
    facts.find((e) => e.fact.kind === "tournament_started")?.correlationId,
  );
  expect(JSON.stringify(facts)).not.toMatch(
    /Private event|Player |@|token|"name"|note/i,
  );
  expect(await deliveries()).toHaveLength(3);
  await playOutCurrentRound(t, tournamentId);
  expect(
    (await events()).filter((e) => e.fact.kind === "timer_changed").at(-1)
      ?.fact,
  ).toEqual({
    kind: "timer_changed",
    roundId,
    operation: "cleared",
    timer: null,
  });
});

test("rollback, push off, automatic publication and held completion never enqueue email or historical alerts", async () => {
  vi.stubEnv("INVITATION_MAIL_MODE", "capture");
  const { t, start, tournamentId, events, pages } = await fixture();
  const before = await events();
  await expect(
    t.run(async (ctx) => {
      await recordFact(ctx, tournamentId, { kind: "tournament_cancelled" });
      throw new Error("rollback");
    }),
  ).rejects.toThrow("rollback");
  expect(await events()).toEqual(before);
  await start();
  expect((await events()).map((e) => e.fact)).toContainEqual(
    expect.objectContaining({
      kind: "pairings_published",
      release: "automatic",
    }),
  );
  expect(await pages()).toHaveLength(0);
  // Inspect both channels, including invitation email, with capture enabled.
  expect(await t.run((ctx) => ctx.db.query("deliveries").first())).toBeNull();
  const other = await fixture(2, false);
  await other.configure(0);
  await other.start();
  await playOutCurrentRound(other.t, other.tournamentId);
  expect((await other.events()).map((e) => e.fact)).toContainEqual(
    expect.objectContaining({
      kind: "pairings_published",
      release: "completion",
    }),
  );
  expect(await other.pages()).toHaveLength(0);
  expect(
    await other.t.run((ctx) => ctx.db.query("deliveries").first()),
  ).toBeNull();
});

test("interrupted pages resume with the original audience and no double claim", async () => {
  const { t, configure, start, registrationIds, pages, deliveries, attempts } =
    await fixture(36);
  for (let i = 0; i < 35; i++) await configure(i);
  await start();
  const [job] = await pages();
  await t.mutation(jobs.fanOut, { id: job._id });
  expect((await pages())[0].cursor).toBeTruthy();
  expect((await deliveries()).length).toBeLessThan(35);
  // Simulate losing both the initial call and the page continuation.
  // Without sweep recovery the final seats must now remain undelivered.
  await t.run(async (ctx) => {
    const queued = await ctx.db.system.query("_scheduled_functions").take(20);
    const pending = queued.filter(
      (row) => row.name.endsWith("fanOut") && row.state.kind === "pending",
    );
    expect(pending).toHaveLength(2);
    for (const row of pending) await ctx.scheduler.cancel(row._id);
  });
  await configure(35);
  await t.mutation(jobs.sweep, {});
  await Promise.all([t.mutation(jobs.pump, {}), t.mutation(jobs.pump, {})]);
  expect(await attempts()).toHaveLength((await deliveries()).length);
  await drainDeliveries(t);
  expect((await deliveries()).map((d) => d.registrationId).sort()).toEqual(
    registrationIds.slice(0, 35).sort(),
  );
  expect((await attempts()).map((a) => a.outcome)).toEqual(
    Array(35).fill("accepted"),
  );
  expect((await pages())[0].dueAt).toBeUndefined();
});

test("concurrent pumps respect the push limit and refill released slots", async () => {
  const count = deliverySlots.push + 2;
  const { t, configure, start, pages, attempts, deliveries } =
    await fixture(count);
  for (let i = 0; i < count; i++) await configure(i);
  await start();
  const [job] = await pages();
  for (let i = 0; i < count; i++) {
    await t.mutation(jobs.fanOut, { id: job._id });
    if ((await pages())[0].dueAt === undefined) break;
  }

  await Promise.all([t.mutation(jobs.pump, {}), t.mutation(jobs.pump, {})]);
  expect(await attempts()).toHaveLength(deliverySlots.push);
  expect((await deliveries()).filter((d) => d.state === "ready")).toHaveLength(
    2,
  );
  await drainDeliveries(t);
  expect(await attempts()).toHaveLength(count);
  expect(
    (await deliveries()).filter((d) => d.state === "accepted"),
  ).toHaveLength(count);
});

test("a batch wakes once for suppressions and once per distinct retry time", async () => {
  const { t, start, claim, configure, deliveries, registrationIds } =
    await fixture(6);
  for (let i = 0; i < 6; i++)
    await configure(i, "temporary", i < 4 ? 10000 : 30000);
  await start();
  await claim();
  for (const registrationId of registrationIds.slice(0, 2))
    await t.mutation(jobs.configureCapture, {
      registrationId,
      enabled: false,
      response: "accepted",
    });
  const pumps = () =>
    t.run(async (ctx) =>
      (await ctx.db.system.query("_scheduled_functions").take(30))
        .filter((job) => job.name.endsWith("pump"))
        .map((job) => job.scheduledTime),
    );
  const before = await pumps();
  const leases = (await deliveries()).map((d) => ({
    id: d._id,
    attempt: d.attempt,
  }));
  vi.setSystemTime(Date.now() + 1000);
  await t.action(jobs.dispatchPush, { leases });
  const now = Date.now();
  // One immediate wake for the two suppressions, one for the four finishes.
  expect((await pumps()).sort((a, b) => a - b)).toEqual(
    [...before, now, now + 10000, now + 30000, now].sort((a, b) => a - b),
  );
});

test("a rewound round cannot send its retry to the replacement table", async () => {
  const {
    t,
    tournamentId,
    organizer,
    start,
    configure,
    claim,
    deliveries,
    attempts,
  } = await fixture();
  await configure(0, "temporary");
  const roundId = await start();
  const old = await claim();
  const [d] = await deliveries();
  await t.run((ctx) =>
    ctx.db.patch("tournamentMatches", d.matchId!, { tableNumber: 7 }),
  );
  const request = await t.mutation(jobs.begin, old);
  if (!request || "to" in request) throw new Error("Expected pairing");
  expect(capture(request).preview).toBe("Round 1 · Table 7");
  await t.mutation(jobs.finish, { ...old, response: "temporary" });
  await organizer.mutation(rounds.rewindLatestRound, { tournamentId });
  await configure(0);
  const replacement = await start();
  expect(replacement).not.toBe(roundId);
  const match = await t.run((ctx) =>
    ctx.db
      .query("tournamentMatches")
      .withIndex("by_tournamentRoundId", (q) =>
        q.eq("tournamentRoundId", replacement),
      )
      .unique(),
  );
  await t.run((ctx) =>
    ctx.db.patch("tournamentMatches", match!._id, { tableNumber: 12 }),
  );
  await drainDeliveries(t);
  expect(await deliveries()).toMatchObject([
    { roundId, state: "suppressed", suppression: "assignment" },
    { roundId: replacement, state: "accepted" },
  ]);
  expect(
    (await attempts()).filter((a) => a.outcome === "accepted"),
  ).toMatchObject([{ capture: { table: 12 } }]);
});

test("the shared result revision retires both seats, corrections keep their actual revision and omit notes", async () => {
  const {
    t,
    organizer,
    start,
    configure,
    claim,
    deliveries,
    registrationIds,
    events,
  } = await fixture();
  await configure(0);
  await configure(1);
  await start();
  await claim();
  const [d] = await deliveries();
  const args = {
    matchId: d.matchId!,
    playerOneRegistrationId: registrationIds[0],
    playerTwoRegistrationId: registrationIds[1],
    playerOneGameWins: 2,
    playerTwoGameWins: 0,
  };
  await organizer.mutation(rounds.recordMatchResult, args);
  await organizer.mutation(rounds.recordMatchResult, {
    ...args,
    playerTwoGameWins: 1,
    note: "private correction",
  });
  await drainDeliveries(t);
  expect((await deliveries()).map((d) => d.suppression)).toEqual([
    "finished",
    "finished",
  ]);
  const revisions = await t.run((ctx) =>
    ctx.db.query("matchResultRevisions").take(3),
  );
  const results = (await events()).filter(
    (e) => e.fact.kind === "result_recorded",
  );
  expect(results).toMatchObject([
    { version: 1, fact: { revisionId: revisions[0]._id } },
    {
      version: 2,
      fact: {
        revisionId: revisions[1]._id,
        previousRevisionId: revisions[0]._id,
      },
    },
  ]);
  expect(JSON.stringify(results)).not.toContain("private correction");
});

test("lease recovery fences workers, parks uncertain sends and reconciles reordered receipts", async () => {
  const { t, start, configure, claim, deliveries, attempts } = await fixture();
  await configure(0);
  await start();
  const first = await claim();
  vi.setSystemTime(Date.now() + 16_000);
  await t.mutation(jobs.sweep, {});
  expect(await t.mutation(jobs.begin, first)).toBeNull();
  const second = { ...first, attempt: 2 };
  expect(await t.mutation(jobs.begin, second)).toMatchObject({ key: first.id });
  expect(await t.mutation(jobs.begin, second)).toBeNull();
  vi.setSystemTime(Date.now() + 16_000);
  await t.mutation(jobs.sweep, {});
  await t.mutation(jobs.finish, { ...second, response: "temporary" });
  expect(await deliveries()).toMatchObject([{ state: "parked" }]);
  expect(await t.mutation(jobs.retry, { id: first.id })).toBe(false);
  for (const confirmation of [
    "undeliverable",
    "confirmed",
    "confirmed",
    "undeliverable",
  ] as const)
    await t.mutation(jobs.receipt, { ...second, confirmation });
  await t.mutation(jobs.finish, { ...second, response: "permanent" });
  expect(await deliveries()).toMatchObject([
    { state: "accepted", confirmation: "confirmed" },
  ]);
  expect(await attempts()).toMatchObject([
    { outcome: "abandoned" },
    { outcome: "uncertain", confirmation: "confirmed" },
  ]);
});

test("the temporary retry budget honors provider delays and stops at expiry", async () => {
  const { t, start, configure, deliveries, attempts } = await fixture();
  await configure(0, "temporary", 20_000);
  await configure(1, "temporary", 75_000);
  await start();
  await drainDeliveries(t);
  const log = await attempts();
  expect(log).toHaveLength(3);
  const retry = log.find((a) => a.retryAt !== undefined)!;
  expect(retry.retryAt! - retry.finishedAt!).toBe(20_000);
  expect((await deliveries()).map((d) => d.state)).toEqual([
    "failed",
    "failed",
  ]);
  const blocked = (await deliveries()).find((d) => d.attempt === 1)!;
  expect(await t.mutation(jobs.retry, { id: blocked._id })).toBe(false);
  vi.setSystemTime(blocked.expiresAt);
  expect(await t.mutation(jobs.retry, { id: blocked._id })).toBe(false);
  expect(await deliveries()).toMatchObject([
    { state: "failed" },
    { state: "failed" },
  ]);
  expect([1, 2, 3, 4].map((n) => retryAt("invitation", n, 0, 3600000))).toEqual(
    [60000, 300000, 1800000, undefined],
  );
});

test("a definite refusal can be retried under live gates and cleanup fences late jobs", async () => {
  const {
    t,
    start,
    configure,
    claim,
    deliveries,
    tournamentId,
    organizer,
    events,
    pages,
    attempts,
  } = await fixture();
  await configure(0, "permanent");
  await start();
  const lease = await claim();
  await t.action(jobs.dispatch, lease);
  expect(
    (await t.query(jobs.diagnostics, { now: Date.now() })).samples,
  ).toMatchObject([{ state: "failed" }]);
  expect(await t.mutation(jobs.retry, { id: lease.id })).toBe(true);
  await t.mutation(jobs.pump, {});
  await t.mutation(jobs.configureCapture, {
    registrationId: (await deliveries())[0].registrationId,
    enabled: false,
    response: "accepted",
  });
  await configure(0);
  await t.action(jobs.dispatch, { ...lease, attempt: 2 });
  expect(await deliveries()).toMatchObject([
    { state: "suppressed", suppression: "destination" },
  ]);
  await t.run((ctx) =>
    ctx.db.patch("tournaments", tournamentId, { isTestEvent: true }),
  );
  await organizer.mutation(api.tournaments.lifecycle.deleteTournament, {
    tournamentId,
  });
  await drainDeliveries(t);
  await t.action(jobs.dispatch, lease);
  for (const read of [events, deliveries, pages, attempts])
    expect(await read()).toEqual([]);
});

test("capture records one adjusted deadline, never a reminder after a report or while paused", async () => {
  const {
    t,
    tournamentId,
    organizer,
    start,
    configure,
    events,
    registrationIds,
  } = await fixture(4);
  await configure(0);
  const roundId = await start();
  await drainDeliveries(t);
  const matches = await organizer.query(rounds.listRoundPairings, { roundId });
  const matchId = matches[0].match._id;
  const other = matches[1];
  vi.setSystemTime(Date.now() + 1000);
  await organizer.mutation(timer.startTimer, {
    tournamentId,
    durationMs: 60_000,
  });
  await organizer.mutation(timer.setMatchTimeExtension, {
    matchId,
    minutes: 5,
    reason: "private",
  });
  vi.setSystemTime(Date.now() + 1000);
  await organizer.mutation(timer.pauseTimer, { tournamentId });
  vi.setSystemTime(Date.now() + 60_000);
  await t.mutation(jobs.checkDeadline, { matchId });
  expect((await events()).some((e) => e.fact.kind === "reminder_due")).toBe(
    false,
  );
  vi.setSystemTime(Date.now() + 1000);
  await organizer.mutation(timer.resumeTimer, { tournamentId });
  await organizer.mutation(rounds.recordMatchResult, {
    matchId: other.match._id,
    playerOneRegistrationId: other.players[0].playerId,
    playerTwoRegistrationId: other.players[1].playerId,
    playerOneGameWins: 2,
    playerTwoGameWins: 0,
  });
  // The minute and the five-minute grant, less the second that ran before
  // the pause.
  const deadline = Date.now() + 360_000 - 1000;
  vi.setSystemTime(deadline - 1);
  await t.mutation(jobs.checkDeadline, { matchId });
  expect((await events()).some((e) => e.fact.kind === "reminder_due")).toBe(
    false,
  );
  vi.setSystemTime(deadline);
  await drainDeliveries(t);
  await t.mutation(jobs.checkDeadline, { matchId });
  const due = (await events()).filter((e) => e.fact.kind === "reminder_due");
  expect(due).toMatchObject([{ fact: { matchId, deadline } }]);
  for (const seat of other.players) {
    const player = t.withIdentity(
      playerIdentity(registrationIds.indexOf(seat.playerId) + 1),
    );
    expect(
      await player.query(api.tournaments.player.getMyCurrentMatch, {
        tournamentId,
      }),
    ).toMatchObject({ kind: "match", match: { matchStatus: "completed" } });
  }
});

test("a guest who claims after release receives no backlog, even before fan-out runs", async () => {
  const {
    t,
    organizer,
    tournamentId,
    configure,
    start,
    deliveries,
    registrationIds,
  } = await fixture();
  const identity = playerIdentity(3);
  const registrationId = await organizer.mutation(
    api.tournaments.registrations.enrollPlayer,
    { tournamentId, email: identity.email },
  );
  await organizer.mutation(api.tournaments.registrations.continueAsGuest, {
    registrationId,
    displayName: "Guest",
  });
  await configure(0);
  await start();
  await t.withIdentity(identity).mutation(api.users.upsertMe, {});
  await t.mutation(jobs.configureCapture, {
    registrationId,
    enabled: true,
    response: "accepted",
  });
  await drainDeliveries(t);
  expect(await deliveries()).toMatchObject([
    { registrationId: registrationIds[0], state: "accepted" },
  ]);
});

test("revoked release, opt-out, and expiry are rechecked at the handoff", async () => {
  const { t, start, claim, configure, deliveries, registrationIds } =
    await fixture(4);
  for (let i = 0; i < 3; i++) await configure(i);
  const roundId = await start();
  await claim();
  await t.mutation(jobs.configureCapture, {
    registrationId: registrationIds[0],
    enabled: false,
    response: "accepted",
  });
  await t.run((ctx) =>
    ctx.db.patch("tournamentRounds", roundId, {
      pairingsPublishedAt: undefined,
    }),
  );
  for (const [index, registrationId] of registrationIds.slice(0, 3).entries()) {
    if (index === 2) vi.setSystemTime(Date.now() + 60_000);
    const d = (await deliveries()).find(
      (d) => d.registrationId === registrationId,
    )!;
    await t.mutation(jobs.sweep, {});
    const current = await t.run((ctx) => ctx.db.get("deliveries", d._id));
    expect(
      await t.mutation(jobs.begin, { id: d._id, attempt: current!.attempt }),
    ).toBeNull();
  }
  expect((await deliveries()).map((d) => d.suppression).sort()).toEqual([
    "assignment",
    "destination",
    "expired",
  ]);
});

test.each([true, false])(
  "reinstating a dropped bye after release cannot inherit its alert (before fan-out %s)",
  async (beforeFanOut) => {
    const {
      t,
      organizer,
      configure,
      start,
      registrationIds,
      deliveries,
      pages,
    } = await fixture(3, false);
    const roundId = await start();
    const rows = await organizer.query(rounds.listRoundPairings, { roundId });
    const registrationId = rows.find((row) => row.players.length === 1)!
      .players[0].playerId;
    await configure(registrationIds.indexOf(registrationId));
    await organizerDrop(organizer, registrationId);
    await organizer.mutation(rounds.publishPairings, { roundId });
    if (!beforeFanOut)
      await t.mutation(jobs.fanOut, { id: (await pages())[0]._id });
    await organizerReinstate(organizer, registrationId);
    await drainDeliveries(t);
    if (beforeFanOut) expect(await deliveries()).toEqual([]);
    else
      expect(await deliveries()).toMatchObject([
        { state: "suppressed", suppression: "access" },
      ]);
  },
);

test("a capacity cut and rewind fit the transaction budget with one fact per change", async () => {
  const t = createConvexTest(true);
  const { tournamentId } = await seedTournamentWithPlayers(t, {
    playerCount: 2,
    name: "Capacity",
    phases: [
      {
        phaseOrder: 1,
        phaseRoundMode: "fixed",
        phaseTotalRounds: 1,
        phaseCutoff: { kind: "top_X_players", playerCount: 2 },
      },
      { phaseOrder: 2, phaseRoundMode: "fixed", phaseTotalRounds: 1 },
    ],
  });
  const organizer = t.withIdentity(organizerIdentity);
  await organizer.mutation(rounds.startTournament, { tournamentId });
  await playOutCurrentRound(t, tournamentId);
  // Expand the completed standings in place so the test exercises only the
  // two full-field mutations, without thousands of separate sign-ins.
  await t.run(async (ctx) => {
    const { _id, _creationTime, ...standing } = (await ctx.db
      .query("roundStandings")
      .first())!;
    const now = Date.now();
    for (let rank = 3; rank <= 2048; rank++) {
      const participantId = await ctx.db.insert("participants", {
        updatedAt: now,
      });
      const playerId = await ctx.db.insert("tournamentRegistrations", {
        tournamentId,
        participantId,
        entryStatus: "confirmed",
        participationStatus: "active",
        playerName: "Test",
        createdAt: now,
        updatedAt: now,
        tiebreakRandom: rank,
        tournamentStartDate: now,
      });
      await ctx.db.insert("roundStandings", { ...standing, rank, playerId });
    }
    await patchTournament(ctx, tournamentId, {
      playerCapacity: 2048,
      confirmedRegistrationCount: 2048,
    });
  });
  await organizer.mutation(rounds.generateNextRound, { tournamentId });
  const eliminated = () =>
    t.run(
      async (ctx) => (await participationCounts(ctx, tournamentId)).eliminated,
    );
  expect(await eliminated()).toBe(2046);
  await organizer.mutation(rounds.rewindLatestRound, { tournamentId });
  expect(await eliminated()).toBe(0);
  const facts = await t.run((ctx) =>
    ctx.db
      .query("domainEvents")
      .withIndex("by_ownerId", (q) => q.eq("ownerId", tournamentId))
      .take(4200),
  );
  expect(
    facts.filter((e) => e.fact.kind === "participation_changed"),
  ).toHaveLength(4092);
}, 30000);

test("the recovery sweep never leases expired work again", async () => {
  const { t, configure, start, claim, deliveries, attempts } = await fixture();
  await configure(0);
  await start();
  await claim();
  vi.setSystemTime((await deliveries())[0].expiresAt);
  await t.mutation(jobs.sweep, {});
  await drainDeliveries(t);
  expect(await deliveries()).toMatchObject([
    { state: "suppressed", suppression: "expired", attempt: 1 },
  ]);
  expect(await attempts()).toMatchObject([{ outcome: "abandoned" }]);
});

const loseWorker = (t: ReturnType<typeof createConvexTest>) =>
  t.run(async (ctx) => {
    const queued = await ctx.db.system.query("_scheduled_functions").take(20);
    for (const row of queued)
      if (row.name.endsWith("dispatchPush"))
        await ctx.scheduler.cancel(row._id);
  });

test("a lost worker's alert goes out again without waiting for the sweep", async () => {
  const { t, configure, start, claim, deliveries, attempts } = await fixture();
  await configure(0);
  await start();
  const leasedAt = Date.now();
  await claim();
  await loseWorker(t);
  await drainDeliveries(t);
  expect(await attempts()).toMatchObject([
    { outcome: "abandoned" },
    { outcome: "accepted" },
  ]);
  const [delivery] = await deliveries();
  expect(delivery).toMatchObject({ state: "accepted", attempt: 2 });
  // As soon as the lease ends, to beat the alert's one-minute life.
  const resent = (await attempts())[1].startedAt - leasedAt;
  expect(resent).toBeGreaterThanOrEqual(leaseMs);
  expect(resent).toBeLessThan(leaseMs + 1000);
});

test("a worker lost after its handoff frees its slot without the sweep", async () => {
  const { t, configure, start, claim, deliveries } = await fixture();
  await configure(0);
  await start();
  const leasedAt = Date.now();
  const lease = await claim();
  await loseWorker(t);
  vi.advanceTimersByTime(leaseMs - 1000);
  await t.mutation(jobs.begin, lease);
  // The handoff renewed the lease, so it outlives its first end.
  vi.advanceTimersByTime(leaseMs - 1000);
  await t.finishInProgressScheduledFunctions();
  expect(await deliveries()).toMatchObject([{ state: "sending" }]);
  await drainDeliveries(t);
  expect(await deliveries()).toMatchObject([{ state: "parked", attempt: 1 }]);
  expect(Date.now() - leasedAt).toBeLessThan(2 * leaseMs + 1000);
});

const watches = (t: ReturnType<typeof createConvexTest>) =>
  t.run(async (ctx) =>
    (await ctx.db.system.query("_scheduled_functions").collect()).filter(
      ({ name, state }) =>
        name.endsWith("outbox:watch") && state.kind === "pending",
    ),
  );

test("one watch covers every lease in a release, and ends with them", async () => {
  const { t, configure, start, pages, deliveries } = await fixture(40);
  for (let i = 0; i < 40; i++) await configure(i);
  await start();
  const [{ _id }] = await pages();
  for (const leased of [32, 40]) {
    await t.mutation(jobs.fanOut, { id: _id });
    await t.mutation(jobs.pump, { channel: "push" });
    const rows = await deliveries();
    expect(rows.filter((d) => d.state === "leased")).toHaveLength(leased);
    // A large release runs hundreds of pumps, which must not add one each.
    expect(await watches(t)).toHaveLength(1);
  }
  await drainDeliveries(t);
  for (const d of await deliveries()) expect(d.state).toBe("accepted");
  expect(await watches(t)).toEqual([]);
  const recorded = t.run((ctx) => ctx.db.query("deliveryWatches").collect());
  expect(await recorded).toEqual([]);
});

test("a channel that empties and fills again keeps its one watch", async () => {
  const { t, configure, start, claim, deliveries } = await fixture();
  await configure(0);
  await start();
  const lease = await claim();
  await loseWorker(t);
  await t.mutation(jobs.begin, lease);
  await t.mutation(jobs.finish, { ...lease, response: "accepted" });
  const [first] = await watches(t);

  vi.advanceTimersByTime(10_000);
  await t.finishInProgressScheduledFunctions();
  await t.run((ctx) =>
    ctx.db.patch("deliveries", lease.id, { state: "ready", dueAt: Date.now() }),
  );
  await t.mutation(jobs.pump, { channel: "push" });
  await loseWorker(t);
  expect(await watches(t)).toEqual([first]);

  // It finds the new lease, and comes back just as that one ends.
  vi.advanceTimersByTime(first.scheduledTime - Date.now());
  await t.finishInProgressScheduledFunctions();
  const [held] = await deliveries();
  expect(held).toMatchObject({ state: "leased", attempt: 2 });
  expect(await watches(t)).toMatchObject([{ scheduledTime: held.dueAt }]);
  vi.advanceTimersByTime(held.dueAt! - Date.now());
  await t.finishInProgressScheduledFunctions();
  expect((await deliveries())[0].attempt).toBe(3);
  expect(await watches(t)).toHaveLength(1);
});

test("a pump that reclaims a lease before its watch leaves one watch", async () => {
  const { t, configure, start, claim, deliveries } = await fixture();
  await configure(0);
  await start();
  await claim();
  await loseWorker(t);
  const [old] = await watches(t);
  vi.setSystemTime(old.scheduledTime);
  await t.mutation(jobs.pump, { channel: "push" });
  await loseWorker(t);
  const [held] = await deliveries();
  expect(held).toMatchObject({ state: "leased", attempt: 2 });
  // The old one still runs, late, and sets nothing.
  await t.mutation(jobs.watch, old.args[0]);
  await t.run((ctx) => ctx.scheduler.cancel(old._id));
  expect(await watches(t)).toMatchObject([{ scheduledTime: held.dueAt }]);
});

test("diagnostics sample both channels together, newest failure first", async () => {
  const { t, configure, start, claim, deliveries, tournamentId } =
    await fixture();
  await configure(0);
  await start();
  await claim();
  const [{ _id, _creationTime, ...push }] = await deliveries();
  const ids = await t.run(async (ctx) => {
    const inserted = [];
    for (let i = 0; i < 12; i++)
      inserted.push(
        await ctx.db.insert(
          "deliveries",
          i % 2
            ? { ...push, state: "failed", dueAt: undefined }
            : {
                ownerId: tournamentId,
                eventId: push.eventId,
                channel: "email",
                mode: "capture",
                state: "failed",
                handoffs: 1,
                attempt: 1,
                expiresAt: Date.now(),
              },
        ),
      );
    return inserted;
  });
  const { samples } = await t.query(jobs.diagnostics, { now: Date.now() });
  expect(samples.map(({ channel, state }) => `${channel} ${state}`)).toEqual([
    "push leased",
    ...Array<string[]>(5).fill(["push failed", "email failed"]).flat(),
  ]);
  expect(samples.slice(1).map(({ id }) => id)).toEqual(ids.slice(2).reverse());
});
