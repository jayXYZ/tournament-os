import assert from "node:assert/strict";
import { loadavg } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import { api } from "../../packages/backend/convex/_generated/api.js";
import {
  follow,
  isConflict,
  sameIds,
  settled,
  tally,
  watchSocket,
} from "./attempts.mjs";
import { approveOrganization, isolated } from "./local.mjs";

// Registration alone, so a burst can repeat without a whole tournament.
// Every confirmed entry updates the seat count on the tournament document,
// so simultaneous entries conflict and Convex retries the losers.
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    // Players who submit together. One is the serial control.
    width: { type: "string", default: "8" },
    // Milliseconds between players within a wave. Zero is simultaneous.
    stagger: { type: "string", default: "0" },
    // Register over WebSockets, as the web app does. The native app sends
    // one HTTP request, like the default here, and never resends it.
    socket: { type: "boolean", default: false },
    // Create every account first, as signing in does. Otherwise the burst
    // also allocates each account's profile number from one shared counter.
    accounts: { type: "boolean", default: false },
  },
});
const allowed = [17, 128, 512, 2048];
const sizes = positionals.length ? positionals.map(Number) : allowed;
const width = Number(values.width);
const stagger = Number(values.stagger);
assert(sizes.every((size) => allowed.includes(size)));
assert(Number.isInteger(width) && width >= 1 && width <= 16);
assert(Number.isInteger(stagger) && stagger >= 0 && stagger <= 1000);

const { registrations, lifecycle, rounds } = api.tournaments;
const identifier = "tournaments/registrations:registerSelf";
const ms = (start) => Math.round(performance.now() - start);
const load = () => loadavg()[0].toFixed(1);

async function rehearse({ client, socket, functionLogs, roster, data }, size) {
  const owner = client("Staff");
  const { organizationId } = await owner.mutation(
    api.organizations.createOrganizerOrganization,
    { name: "Local Field" },
  );
  await approveOrganization(owner, organizationId);
  const event = {
    tournamentId: await owner.mutation(lifecycle.createTournamentWithPhases, {
      organizationId,
      name: "Registration " + size,
      format: "standard",
      playerCapacity: size,
      startDate: Date.now() + 3600000,
      phases: [
        {
          phaseOrder: 1,
          phaseRoundMode: "fixed",
          phaseTotalRounds: 3,
          phaseCutoff: null,
        },
      ],
    }),
  };
  await owner.mutation(lifecycle.publishTournament, event);
  const names = Array.from(
    { length: size },
    (_, i) => "Player" + String(i + 1).padStart(4, "0"),
  );
  const players = names.map((name) => client(name));
  const register = (c) => c.mutation(registrations.registerSelf, event);
  if (values.accounts)
    for (const player of players) await player.mutation(api.users.upsertMe, {});

  // This client reconnects and resends an unanswered mutation. Give it
  // the same 30 seconds as an HTTP call before treating it as unanswered.
  let resent = 0,
    dropped = 0;
  async function registerOnSocket(name) {
    const watch = watchSocket();
    const live = socket(name, watch.options);
    const expired = new AbortController();
    try {
      return await Promise.race([
        register(live),
        sleep(30000, null, { signal: expired.signal }).then(() => {
          throw Error("No answer in 30 seconds");
        }),
      ]);
    } finally {
      expired.abort();
      const counts = watch.counts();
      resent += counts.resent;
      dropped += counts.dropped;
      await live.close();
    }
  }

  // First pass. Record conflicts, but never retry here.
  const ids = Array(size),
    failed = [],
    durations = [];
  const tail = await follow(functionLogs);
  const before = load();
  const start = performance.now();
  for (let i = 0; i < size; i += width) {
    await Promise.all(
      names.slice(i, i + width).map(async (name, j) => {
        if (stagger) await sleep(j * stagger);
        const sent = performance.now();
        try {
          ids[i + j] = values.socket
            ? await registerOnSocket(name)
            : await register(players[i + j]);
        } catch (error) {
          if (!isConflict(error)) throw error;
          failed.push(i + j);
        }
        durations.push(ms(sent));
      }),
    );
  }
  const total = ms(start);
  const after = load();
  const attempts = tally(
    await tail.finish((entries) =>
      settled(tally(entries, identifier), size, failed.length),
    ),
    identifier,
  );
  durations.sort((a, b) => a - b);
  const at = (q) => durations[Math.ceil(size * q) - 1];
  console.log("first pass", {
    calls: size,
    width,
    stagger,
    accounts: values.accounts ? "existing" : "new",
    transport: values.socket ? "socket" : "http",
    total,
    p50: at(0.5),
    p95: at(0.95),
    max: durations.at(-1),
    failed: failed.length,
    resent,
    dropped,
    load: before + " to " + after,
    node: process.version,
  });
  console.log("attempts", attempts);
  // The clients saw each exhausted conflict as an error or a disconnect.
  assert.equal(attempts.requests, size);
  assert.equal(attempts.committed, size - failed.length);
  assert.equal(attempts.unanswered, failed.length);
  assert.equal(attempts.exhausted, failed.length + resent);
  assert.equal(attempts.refused, 0);
  // A socket client resends after an exhausted conflict, so its player sees
  // no failure. Count it anyway. Recovery below never clears this status.
  if (failed.length || attempts.exhausted || dropped) process.exitCode = 1;

  // Compare the stored roster, the seat counter and the published facts with
  // the answers the clients received. Facts are history, so a withdrawn
  // entry keeps its confirmation.
  async function checkRoster(expected, withdrawn = []) {
    const { field } = await owner.query(rounds.getPairingsBoard, event);
    assert.equal(field.confirmed, expected.length);
    assert.equal(field.active, expected.length);
    const rows = roster(4096);
    const seated = rows.filter((r) => r.entryStatus === "confirmed");
    sameIds(
      seated.map((r) => r._id),
      expected,
    );
    sameIds(
      rows.map((r) => r._id),
      [...expected, ...withdrawn],
    );
    assert.equal(
      new Set(seated.map((r) => r.participantId)).size,
      expected.length,
    );
    sameIds(
      data("domainEvents", 8192)
        .filter((e) => e.fact.kind === "confirmed")
        .map((e) => e.fact.registrationId),
      [...expected, ...withdrawn],
    );
  }
  const accepted = ids.filter(Boolean);
  await checkRoster(accepted);
  for (const i of failed)
    assert.equal(
      await players[i].query(registrations.getMyRegistration, event),
      null,
    );
  console.log("first pass verified", accepted.length, "of", size);

  if (failed.length) {
    const recovery = performance.now();
    for (const i of failed) ids[i] = await register(players[i]);
    console.log("serial recovery", failed.length, ms(recovery));
    await checkRoster(ids);
  }
  // Each account must own the seat its own request returned.
  for (let i = 0; i < size; i += 8)
    await Promise.all(
      players.slice(i, i + 8).map(async (c, j) => {
        const mine = await c.query(registrations.getMyRegistration, event);
        assert.equal(mine._id, ids[i + j]);
      }),
    );
  await assert.rejects(register(players[0]), /Already registered/);
  await assert.rejects(register(client("Extra")), /at capacity/);

  // Free one seat. Four new accounts each try for it from two devices.
  const leaving = await players[0].query(
    registrations.getMyRegistration,
    event,
  );
  await players[0].mutation(registrations.cancelMyRegistration, {
    ...event,
    expectedRevision: leaving.admissionRevision,
  });
  const racers = Array.from({ length: 8 }, (_, i) => Math.floor(i / 2));
  const race = await Promise.allSettled(
    racers.map((n) => register(client("Racer" + n))),
  );
  const won = race.filter((r) => r.status === "fulfilled");
  const lost = race.filter((r) => r.status === "rejected");
  assert.equal(won.length, 1);
  const exhausted = lost.filter((r) => isConflict(r.reason)).length;
  if (exhausted) process.exitCode = 1;
  for (const { reason } of lost)
    assert(
      isConflict(reason) || /at capacity|Already registered/.test(reason),
      String(reason),
    );
  await checkRoster([...ids.slice(1), won[0].value], [ids[0]]);
  // The seat belongs to the account whose request won, and to no other.
  const winner = racers[race.findIndex((r) => r.status === "fulfilled")];
  for (const n of new Set(racers)) {
    const mine = await client("Racer" + n).query(
      registrations.getMyRegistration,
      event,
    );
    assert.equal(mine?._id, n === winner ? won[0].value : undefined);
  }
  console.log("last seat", { requests: 8, won: 1, exhausted });
  console.log("seats verified", size);
}

for (const size of sizes) {
  console.log("field", size);
  try {
    await isolated((local) => rehearse(local, size));
  } catch (error) {
    console.error(error);
    if (process.exitCode === 130) break;
    process.exitCode = 1;
  }
}
