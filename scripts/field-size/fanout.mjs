import assert from "node:assert/strict";
import { loadavg } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import { api } from "../../packages/backend/convex/_generated/api.js";
import { DESKS, planBurst, winnerFirst } from "./burst.mjs";
import { isolated } from "./local.mjs";
import { organizer, separateTiebreaks } from "./steps.mjs";
import { now, subscribe } from "./subscribers.mjs";
import {
  amplification,
  answered,
  arrivals,
  byFunction,
  caughtUp,
  metered,
  mib,
  quantiles,
  usageTable,
} from "./usage.mjs";
import {
  BOARD,
  EVENT,
  eventPage,
  holders,
  MATCHES,
  MY_MATCH,
  MY_PLACE,
  pairingsPage,
  playerView,
  SHEET,
  STANDINGS,
  UNPAIRED,
} from "./watchers.mjs";

// How one organizer write reaches everyone watching a full event. Each
// watcher is a separate WebSocket holding the queries its page holds.
const { values } = parseArgs({
  options: {
    size: { type: "string", default: "2048" },
    // Signed-in players with Player View open on a wide screen.
    players: { type: "string", default: "64" },
    // Anonymous visitors on the event page's Matches tab.
    spectators: { type: "string", default: "64" },
    // Organizers with the pairings board open.
    staff: { type: "string", default: "2" },
    // Results entered eight at a time in the scoring burst.
    results: { type: "string", default: "64" },
  },
});
const [size, players, spectators, staff, results] = [
  "size",
  "players",
  "spectators",
  "staff",
  "results",
].map((name) => Number(values[name]));
assert([128, 2048].includes(size));
for (const count of [players, spectators, staff])
  assert(Number.isInteger(count) && count >= 1 && count <= 512);
assert(players >= 8 && players <= size / 2);
// Each organizer needs an invitation, and those are rate limited.
assert(staff <= 8);
assert(results >= DESKS && results % DESKS === 0 && results <= size / 2 - 2);

const { lifecycle, registrations, rounds, testing, timer } = api.tournaments;
// SQLite writes are throttled locally. Keep that out of the measurements.
// Only writes that touch the whole field need the longer pause.
const settle = (field = false) =>
  sleep(size === 2048 ? (field ? 4000 : 1000) : 300);
const ids = (kind, count) =>
  Array.from(
    { length: count },
    (_, i) => kind + String(i + 1).padStart(3, "0"),
  );

async function rehearse({ client, access, functionLogs }) {
  const { owner, organizationId } = await organizer(client);
  const tournamentId = await owner.mutation(testing.createTestTournament, {
    organizationId,
    playerCapacity: size,
    dummyPlayerCount: size - players,
    roundsToGenerate: 3,
    seed: 99,
  });
  const event = { tournamentId };
  await settle(true);
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    reviewStandings: true,
  });
  await owner.mutation(lifecycle.publishTournament, event);
  const watched = new Map();
  for (const name of ids("Player", players))
    watched.set(
      await client(name).mutation(registrations.registerSelf, event),
      name,
    );
  // Separate accounts, because two organizers never share a cached answer.
  for (const name of ids("desk", staff)) {
    await owner.mutation(api.organizations.inviteMember, {
      organizationId,
      email: name + "@field.invalid",
      role: "staff",
    });
    await client(name).mutation(api.users.upsertMe, {});
  }
  const { tournament } = await owner.query(rounds.getPairingsBoard, event);
  await settle(true);
  const roundId = await owner.mutation(rounds.startTournament, event);
  const sheet = (
    await owner.query(rounds.listRoundPairings, { roundId })
  ).filter((row) => row.players.length === 2);
  assert.equal(sheet.length, size / 2);
  await settle(true);

  const watching = {
    players: ids("Player", players),
    spectators: ids("spectator", spectators),
    staff: ids("desk", staff),
  };
  const { matchSlices: slices } = await owner.query(
    rounds.getCurrentRound,
    event,
  );
  const at = { ...event, publicCode: tournament.publicCode, roundId, slices };
  const watchers = [
    ...watching.players.map((id) => ({
      id,
      subject: id,
      queries: playerView(at),
    })),
    ...watching.spectators.map((id) => ({ id, queries: eventPage(at) })),
    ...watching.staff.map((id) => ({
      id,
      subject: id,
      queries: pairingsPage(at),
    })),
  ];
  const held = holders(watchers);
  const everyone = watchers.map(({ id }) => id);
  const pageViewers = [...watching.players, ...watching.spectators];

  const summary = {};
  let audience;
  // `expected` lists who must see what. Times run from just before the last
  // write is sent until each watcher has decoded everything it waits for.
  // One write to the event or round must also answer every holder of the
  // `all` queries again, and the log is not read until it has. A result
  // reaches only one slice of the `sliced` ones.
  async function step(
    label,
    work,
    expected,
    { field, all = [], sliced = [] } = {},
  ) {
    const before = loadavg()[0];
    const { result, entries } = await metered(
      functionLogs,
      async () => {
        const since = await work();
        const seen = await audience.until((updates) => {
          const found = expected.map(([group, query, reached]) =>
            arrivals(updates, group, query, reached, since),
          );
          return found.every(({ missing }) => !missing.length) && found;
        }, label);
        return caughtUp(seen);
      },
      {
        quiet: 1000,
        ready: (entries) =>
          answered(
            entries,
            Object.fromEntries([
              ...all.map((name) => [name, held[name]]),
              ...sliced.map((name) => [name, held[name] / slices]),
            ]),
          ),
      },
    );
    const cost = amplification(entries);
    const latency = quantiles(result);
    summary[label] = {
      "watchers timed": result.length,
      writes: cost.writes,
      "query runs": cost.queries,
      "runs per write": cost.queriesPerWrite,
      "cached answers": cost.cached,
      "read MiB": mib(cost.readBytes),
      "written MiB": mib(cost.writtenBytes),
      "p50 ms": latency.p50,
      "p95 ms": latency.p95,
      "max ms": latency.max,
    };
    console.log("\n" + label, {
      load: before.toFixed(1),
      watched: result.length,
    });
    console.table(usageTable(entries));
    await settle(field);
    return byFunction(entries);
  }
  const write = (work) => async () => {
    const sent = now();
    await work();
    return sent;
  };

  try {
    await step(
      "connect",
      () => {
        const opened = now();
        audience = subscribe(access, watchers);
        return opened;
      },
      watchers.flatMap(({ id, queries }) =>
        queries.map(([query]) => [[id], query, () => true]),
      ),
      { all: Object.keys(held) },
    );
    await step(
      "publish pairings",
      write(() => owner.mutation(rounds.publishPairings, { roundId })),
      [
        [watching.spectators, MATCHES, (v) => v.roundId === roundId],
        [watching.players, MY_MATCH, (v) => v.kind === "match"],
      ],
      { all: [MATCHES, MY_MATCH] },
    );
    // The page closes its unpaired list once the round is published.
    await audience.drop(UNPAIRED);
    delete held[UNPAIRED];
    await settle();

    const enter = (desk, row) => {
      const [a, b] = winnerFirst(row);
      return desk.mutation(rounds.recordMatchResult, {
        matchId: row.match._id,
        playerOneRegistrationId: a.playerId,
        playerTwoRegistrationId: b.playerId,
        playerOneGameWins: 2,
        playerTwoGameWins: 0,
        expectedResultRevisionId: null,
      });
    };
    const desks = Array.from({ length: DESKS }, () => client("Staff"));
    // Every result reaches these, for everyone who holds them.
    const lists = { all: [BOARD], sliced: [MATCHES, SHEET] };
    const shown = (count) => [
      [watching.spectators, MATCHES, (v) => v.scored === count],
      [watching.staff, SHEET, (v) => v.scored === count],
    ];
    const { first, burst, wave, open } = planBurst(sheet, watched, results);
    const scored = (rows) => [
      rows.flatMap((row) =>
        row.players.flatMap(({ playerId }) => watched.get(playerId) ?? []),
      ),
      MY_MATCH,
      (v) => v.status === "completed",
    ];
    await step(
      "one result",
      write(() => enter(owner, first)),
      [...shown(1), scored([first])],
      lists,
    );
    await step(
      `${results} results`,
      async () => {
        let sent;
        for (let i = 0; i < results; i += desks.length) {
          sent = now();
          await Promise.all(
            burst
              .slice(i, i + desks.length)
              .map((row, j) => enter(desks[j], row)),
          );
        }
        return sent;
      },
      [...shown(1 + results), scored(wave)],
      lists,
    );

    const clock = (kind) => [
      [pageViewers, EVENT, (v) => v.timer === kind],
      [watching.staff, BOARD, (v) => v.timer === kind],
    ];
    // The first start also marks the round as started, so its other queries
    // rerun. After that the clock changes alone, and only these show it.
    const clocked = [EVENT, BOARD];
    await step(
      "start timer",
      write(() => owner.mutation(timer.startTimer, event)),
      clock("running"),
      { all: [...clocked, MY_MATCH] },
    );
    const paused = await step(
      "pause timer",
      write(() => owner.mutation(timer.pauseTimer, event)),
      clock("paused"),
      { all: clocked },
    );
    const resumed = await step(
      "resume timer",
      write(() => owner.mutation(timer.resumeTimer, event)),
      clock("running"),
      { all: clocked },
    );

    // More here means another query started reading the clock. Less means the
    // log was cut off.
    const reruns = (rows) =>
      Object.entries(rows)
        .filter(([name]) => held[name])
        .map(([name, row]) => [name, row.runs + row.cached])
        .sort();
    const shows = clocked.map((name) => [name, held[name]]).sort();
    assert.deepEqual(reruns(paused), shows);
    assert.deepEqual(reruns(resumed), shows);

    await step(
      "score the rest in bulk",
      write(() => owner.mutation(testing.generateTestRoundResults, event)),
      [...shown(size / 2), scored(open)],
      { field: true, ...lists },
    );
    await step(
      "complete round, standings held",
      write(() => owner.mutation(rounds.completeRound, { roundId })),
      [[watching.staff, BOARD, (v) => v.step === "generateNextRound"]],
      { field: true, all: [BOARD, MY_MATCH] },
    );
    // Held standings must not have reached anyone.
    assert(
      audience.updates.every(
        ({ query, state }) =>
          (query !== STANDINGS || state.round === null) &&
          (query !== MY_PLACE || state.rank === null),
      ),
    );
    const { token } = await owner.query(rounds.previewStandings, { roundId });
    await step(
      "release standings",
      write(() =>
        owner.mutation(rounds.releaseStandings, {
          roundId,
          expectedToken: token,
        }),
      ),
      [
        [watching.players, STANDINGS, (v) => v.round === 1 && v.rows === size],
        [watching.players, MY_PLACE, (v) => v.rank !== null],
      ],
      { all: [STANDINGS, MY_PLACE] },
    );
  } finally {
    await audience?.close();
  }
  console.log("\nsummary", {
    size,
    sockets: everyone.length,
    players,
    spectators,
    staff,
    "watched tables": sheet.filter((row) =>
      row.players.some(({ playerId }) => watched.has(playerId)),
    ).length,
    slices,
    subscriptions: watchers.reduce((n, w) => n + w.queries.length, 0),
    node: process.version,
  });
  console.table(summary);
}

await isolated(rehearse, { instrument: separateTiebreaks, quiet: true });
