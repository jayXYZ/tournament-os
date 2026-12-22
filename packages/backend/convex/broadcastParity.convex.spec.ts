import { expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import {
  broadcast as b,
  broadcastFixture,
  startBroadcast,
} from "./broadcastHelpers.runtime";
import { playOutCurrentRound, rawSeed } from "./specHelpers";

const { rounds, timer } = api.tournaments;
type Fixture = Awaited<ReturnType<typeof broadcastFixture>>;
type Production = Awaited<ReturnType<typeof startBroadcast>>;

// Compare persisted competition state, including the publication facts and
// scheduled consumers that drive notifications. Map generated IDs in insertion
// order within each table, preserving references and mutation grouping.
async function competition({ t }: Fixture, enabled: boolean) {
  const rows = await t.run(async ({ db }) => ({
    events: await db.query("tournaments").collect(),
    registrations: await db.query("tournamentRegistrations").collect(),
    phases: await db.query("tournamentPhases").collect(),
    rounds: await db.query("tournamentRounds").collect(),
    matches: await db.query("tournamentMatches").collect(),
    seats: await db.query("tournamentMatchPlayers").collect(),
    revisions: await db.query("matchResultRevisions").collect(),
    standings: await db.query("roundStandings").collect(),
    facts: await db.query("domainEvents").collect(),
    intents: await db.query("outboxConsumers").collect(),
    deliveries: await db.query("deliveries").collect(),
    attempts: await db.query("deliveryAttempts").collect(),
    audit: await db.query("tournamentAuditEvents").collect(),
  }));
  // Only the enabled run may create production data or broadcast audit entries.
  const broadcast = await t.run(async ({ db }) => ({
    production: !!(await db.query("broadcastProductions").first()),
    source: !!(await db.query("broadcastSources").first()),
    assignment: !!(await db.query("broadcastAssignments").first()),
  }));
  expect(broadcast).toStrictEqual({
    production: enabled,
    source: enabled,
    assignment: enabled,
  });
  expect(rows.audit.some((row) => row.event.type === "broadcast_changed")).toBe(
    enabled,
  );
  rows.audit = rows.audit.filter(
    (row) => row.event.type !== "broadcast_changed",
  );
  const ids = new Map<string, string>();
  for (const [table, docs] of Object.entries(rows)) {
    docs.forEach((row, index) => ids.set(row._id, table + index));
  }
  rows.facts.forEach(({ correlationId }, index) => {
    if (!ids.has(correlationId)) ids.set(correlationId, "mutation" + index);
  });
  rows.deliveries.forEach((delivery, index) => {
    if (delivery.channel === "push")
      ids.set(delivery.reference, "push" + index);
  });
  ids.set(rows.events[0].publicCode, "test-event");
  return JSON.parse(
    JSON.stringify(rows, (key, value: unknown) => {
      if (key === "_creationTime") return;
      return typeof value === "string" ? (ids.get(value) ?? value) : value;
    }),
  ) as typeof rows;
}

async function feature(f: Production) {
  await f.stage();
  const row = await f.approve();
  expect(row.table).toBe(1);
  const operator = await f.takeOver();
  await f.take();
  await operator.send({ kind: "life", seatId: row.seatA, delta: -3 });
  await operator.send({ kind: "life", seatId: row.seatB, delta: -11 });
  expect(await f.read()).toMatchObject({
    left: { life: 17 },
    right: { life: 9 },
    clock: { kind: "running" },
  });
  await f.organizer.mutation(b.stageGraphic, {
    ...(await f.edit()),
    choice: {
      kind: "match",
      ...row.presentation,
      assignmentId: row.assignmentId,
      cameraLeft: row.seatB,
    },
  });
  await f.take();
  expect(await f.read()).toMatchObject({
    left: { life: 9 },
    right: { life: 17 },
  });
  await operator.send({ kind: "win", seatId: row.seatA });
  await operator.send({ kind: "draw" });
  expect(await f.read()).toMatchObject({
    left: { life: 20, wins: 0 },
    right: { life: 20, wins: 1 },
    draws: 1,
  });
  await operator.send({ kind: "undo" });
  expect(await f.read()).toMatchObject({ draws: 0 });
  await operator.send({
    kind: "correct",
    values: { lifeA: 17, lifeB: 9, winsA: 1, winsB: 1, draws: 0 },
  });
  await operator.send({ kind: "win", seatId: row.seatA });
  expect(await f.read()).toMatchObject({
    kind: "match",
    left: { life: 9, wins: 1 },
    right: { life: 17, wins: 2 },
  });
  return operator;
}

async function recap(f: Production) {
  const state = (await f.desk()).program.assignment!;
  await f.organizer.mutation(b.stageGraphic, {
    ...(await f.edit()),
    choice: {
      kind: "result",
      ...state.presentation,
      assignmentId: state.assignmentId,
      resultRevisionId: state.official!.resultRevisionId,
    },
  });
  await f.take();
  expect(await f.read()).toMatchObject({ kind: "result", table: 1 });
  await f.organizer.mutation(b.clear, f.target);
  expect(await f.read()).toStrictEqual({ kind: "blank" });
}

async function play(enabled: boolean) {
  const fixture = await broadcastFixture({
    playerCount: 28,
    autoPublishPairings: false,
  });
  const { t, organizer, tournamentId, event } = fixture;
  await rawSeed(
    t,
    "Pin the organizer's random pairing seed across separate test databases",
    async ({ db }) => {
      await db.patch(tournamentId, { seed: 77 });
    },
  );
  await t.mutation(internal.outbox.configureCapture, {
    registrationId: fixture.registrationIds[0],
    enabled: true,
    response: "accepted",
  });
  const f = enabled ? await startBroadcast(fixture) : null;
  const roundId =
    f?.roundId ?? (await organizer.mutation(rounds.startTournament, event));
  const draw = await organizer.query(rounds.listRoundPairings, { roundId });
  const { match, players } = draw.find((row) => row.match.tableNumber === 14)!;
  if (f) {
    await organizer.mutation(b.markCandidate, {
      ...(await f.markArgs()),
      selection: await f.selection(13),
    });
    expect((await f.desk()).candidate?.selection.matchId).toBe(match._id);
  }
  await organizer.mutation(rounds.changeTable, {
    roundId,
    matchId: match._id,
    from: 14,
    to: 1,
    expectedOccupant: draw.find((row) => row.match.tableNumber === 1)!.match
      ._id,
    expectedRevision: 0,
  });
  if (f) {
    expect((await f.desk()).candidate?.valid).toBe(false);
    await organizer.mutation(b.markCandidate, {
      ...(await f.markArgs()),
      selection: await f.selection(),
    });
  }
  await organizer.mutation(rounds.publishPairings, { roundId });
  await organizer.mutation(timer.startTimer, event);
  const operator = f && (await feature(f));
  const active = await competition(fixture, enabled);
  expect(active.events[0].roundTimer).toBeDefined();
  expect(active.intents.some((row) => row.consumer === "pairing_push")).toBe(
    true,
  );
  const job = await t.run(({ db }) => db.query("outboxConsumers").first());
  await t.mutation(internal.outbox.fanOut, { id: job!._id });
  await organizer.mutation(rounds.recordMatchResult, {
    matchId: match._id,
    playerOneRegistrationId: players[0].playerId,
    playerTwoRegistrationId: players[1].playerId,
    playerOneGameWins: 2,
    playerTwoGameWins: 1,
  });
  if (f) {
    expect(await operator!.view()).toBeNull();
    await recap(f);
  }
  await organizer.mutation(timer.clearTimer, event);
  await playOutCurrentRound(t, tournamentId);
  const second = await organizer.mutation(rounds.generateNextRound, event);
  await organizer.mutation(rounds.publishPairings, { roundId: second });
  if (f) {
    await f.stage();
    await f.approve();
    await f.take();
    expect(await f.read()).toMatchObject({
      left: { life: 20 },
      right: { life: 20 },
    });
  }
  const next = await competition(fixture, enabled);
  expect(next.deliveries).toMatchObject([
    { channel: "push", simulated: true, state: "ready", handoffs: 0 },
  ]);
  expect(next.attempts).toHaveLength(0);
  expect(next.revisions).toHaveLength(14);
  expect(next.standings).toHaveLength(28);
  expect(next.matches).toHaveLength(28);
  return { active, next };
}

test("broadcasting the held table swap, live match and recap leaves the tournament and notifications unchanged", async () => {
  vi.useFakeTimers();
  try {
    const baseline = await play(false);
    const broadcast = await play(true);
    expect(broadcast).toStrictEqual(baseline);
  } finally {
    vi.useRealTimers();
  }
});
