import assert from "node:assert/strict";
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { loadavg } from "node:os";
import { isDeepStrictEqual } from "node:util";
import { setTimeout as sleep } from "node:timers/promises";
import { api, internal } from "../../packages/backend/convex/_generated/api.js";
import { approveOrganization, isolated } from "../field-size/local.mjs";

const { lifecycle, registrations } = api.tournaments;
const { fixture } = internal;

function instrument(dir) {
  copyFileSync("scripts/outbox/fixture.ts", dir + "/fixture.ts");
  // Restore just the recovery sweep. Keep catalog refresh disabled.
  const cron = readFileSync("packages/backend/convex/crons.ts", "utf8");
  const sweep =
    'crons.interval(\n  "Recover outbox work",\n  { seconds: 15 },\n  internal.outbox.sweep,\n  {},\n);';
  assert(cron.includes(sweep));
  writeFileSync(
    dir + "/crons.ts",
    `import { cronJobs } from "convex/server";
     import { internal } from "./_generated/api";
     const crons = cronJobs();
     ${sweep}
     export default crons;`,
  );
  function replace(file, from, to) {
    const path = dir + "/" + file + ".ts";
    const parts = readFileSync(path, "utf8").split(from);
    assert.equal(parts.length, 2, "Unexpected adapter: " + file);
    writeFileSync(path, parts.join(to));
  }
  replace(
    "model/invitationMail",
    'env.INVITATION_MAIL_MODE === "capture"',
    "true",
  );
  replace("model/invitationMail", "env.WEB_APP_ORIGIN", '"https://127.0.0.1"');
  replace(
    "outbox",
    "const result = await sendEmail(next, args.attempt);",
    `
      if(next.mode!=="capture") throw Error("Capture only");
      await new Promise(resolve=>setTimeout(resolve,10000));
      const result={response:"uncertain"};
    `,
  );
  replace(
    "outbox",
    "const tickets = await provider.sendBatch(messages);",
    `
      if(messages.length || ready.some(r=>r.token || r.preview) || args.leases.length>16)
        throw Error("Expected synthetic batch");
      await new Promise(resolve=>setTimeout(resolve,250));
      const tickets=[];
    `,
  );
  replace(
    "outbox",
    "await provider.send(next.token, next.preview)",
    '(()=>{throw Error("No individual push")})()',
  );
}

async function until(ready, ms) {
  const start = performance.now();
  while (!(await ready())) {
    if (performance.now() - start > 120000)
      throw Error("Outbox did not settle");
    await sleep(ms);
  }
}

async function run({ client }, size, count) {
  const staff = client("Staff");
  const { organizationId } = await staff.mutation(
    api.organizations.createOrganizerOrganization,
    { name: "Local Capture" },
  );
  await approveOrganization(staff, organizationId);
  const fields = [];
  for (let n = 0; n < count; n++) {
    const tournamentId = await staff.mutation(
      lifecycle.createTournamentWithPhases,
      {
        organizationId,
        name: "Field " + (n + 1),
        format: "standard",
        playerCapacity: size,
        startDate: Date.now() + 3600000,
        phases: [
          { phaseOrder: 1, phaseRoundMode: "fixed", phaseTotalRounds: 3 },
        ],
      },
    );
    await staff.mutation(lifecycle.updatePairingsAutoPublish, {
      tournamentId,
      autoPublishPairings: true,
    });
    await staff.mutation(lifecycle.publishTournament, { tournamentId });
    const ids = [];
    for (let i = 0; i < size; i++) {
      const player = client("Player" + n + "x" + i);
      ids.push(
        await player.mutation(registrations.registerSelf, { tournamentId }),
      );
    }
    assert.equal(new Set(ids).size, size);
    for (let i = 0; i < size; i += 128)
      await staff.mutation(fixture.routes, { ids: ids.slice(i, i + 128) });
    fields.push({ tournamentId, ids });
  }
  for (let i = 0; i < 5; i++)
    await staff.mutation(api.organizations.inviteMember, {
      organizationId,
      email: "staff" + i + "@field.invalid",
      role: "staff",
    });
  await until(async () => {
    const { samples } = await staff.query(internal.outbox.diagnostics, {
      now: Date.now(),
    });
    return (
      samples.filter((d) => d.channel === "email" && d.state === "sending")
        .length === 4
    );
  }, 50);
  const load = [loadavg()[0]];
  await staff.mutation(fixture.release, {
    ids: fields.map((f) => f.tournamentId),
  });
  await until(() => staff.query(fixture.idle, {}), 1000);
  load.push(loadavg()[0]);
  const report = (ownerId) => staff.query(fixture.report, { ownerId });
  const mail = await report(organizationId);
  const pushes = [];
  const results = [];
  let releasedAt = Infinity;
  for (const { tournamentId, ids } of fields) {
    const { events, attempts, deliveries } = await report(tournamentId);
    assert.equal(events.length, 1);
    const [event] = events;
    assert.equal(event.fact.release, "automatic");
    releasedAt = Math.min(releasedAt, event.occurredAt);
    const expected = new Set(ids);
    const recipients = new Map();
    for (const d of deliveries) {
      assert.equal(d.eventId, event._id);
      assert(expected.has(d.registrationId));
      recipients.set(d.id, d.registrationId);
    }
    pushes.push(...attempts);
    const hands = attempts.filter((a) => a.handoffAt !== undefined);
    const seen = new Set(hands.map((a) => recipients.get(a.deliveryId)));
    assert(!seen.has(undefined));
    // A late retry counts again above, but must not move the first handoff.
    const first = new Map();
    for (const { deliveryId, handoffAt } of hands)
      first.set(
        deliveryId,
        Math.min(first.get(deliveryId) ?? Infinity, handoffAt),
      );
    const times = Array.from(first.values(), (at) => at - event.occurredAt);
    results.push({
      firstMs: times.length ? Math.min(...times) : null,
      lastMs: times.length ? Math.max(...times) : null,
      deliveries: deliveries.length,
      attempts: attempts.length,
      handoffs: hands.length,
      missing: size - seen.size,
      duplicate: hands.length - seen.size,
      expired: deliveries.filter((d) => d.suppression === "expired").length,
      accepted: attempts.filter((a) => a.outcome === "accepted").length,
      acceptedDeliveries: deliveries.filter((d) => d.state === "accepted")
        .length,
      receipts: deliveries.filter((d) => d.confirmation).length,
    });
  }
  const mailStalled = (at) =>
    mail.attempts.filter((m) => m.handoffAt <= at && at < m.finishedAt)
      .length === 4;
  const overlap = pushes.filter(
    (a) => a.handoffAt !== undefined && mailStalled(a.handoffAt),
  ).length;
  assert(pushes.every((a) => a.finishedAt >= a.startedAt));
  const intervals = pushes.flatMap((a) => [
    [a.startedAt, 1],
    [a.finishedAt, -1],
  ]);
  let active = 0,
    peak = 0,
    stalledPeak = 0;
  for (const [at, delta] of intervals.sort(
    ([a, x], [b, y]) => a - b || x - y,
  )) {
    active += delta;
    peak = Math.max(active, peak);
    if (mailStalled(at)) stalledPeak = Math.max(active, stalledPeak);
  }
  // The last wake-ups can still be running when the queue empties.
  let jobs;
  await until(async () => {
    jobs = await staff.query(fixture.jobs, {});
    return !jobs.unfinished.some((j) => /^(pending|inProgress) /.test(j));
  }, 250);
  const { batches, unfinished } = jobs;
  const histogram = {};
  for (const n of batches) histogram[n] = (histogram[n] ?? 0) + 1;
  const parked = mail.deliveries.filter((d) => d.state === "parked").length;
  console.log(
    JSON.stringify({
      size,
      count,
      load,
      releasedAt: new Date(releasedAt).toISOString(),
      results,
      overlap,
      peak,
      stalledPeak,
      histogram,
      parked,
      unfinished,
    }),
  );
  if (
    mail.deliveries.length !== 5 ||
    parked !== 5 ||
    mail.attempts.length !== 5 ||
    !mail.attempts.every(
      (m) =>
        m.outcome === "uncertain" &&
        m.finishedAt - m.handoffAt >= 10000 &&
        !m.confirmation,
    )
  ) {
    console.error("Unexpected mail outcomes", {
      size,
      count,
      parked,
      attempts: mail.attempts.length,
    });
    process.exitCode = 1;
  }
  if (
    peak > 64 ||
    overlap === 0 ||
    !batches.every((n) => n > 0 && n <= 16) ||
    batches.reduce((a, b) => a + b, 0) !== pushes.length
  ) {
    console.error("Unexpected push leases or batches", {
      size,
      count,
      peak,
      overlap,
      histogram,
    });
    process.exitCode = 1;
  }
  if (unfinished.length) {
    console.error("Unexpected scheduled jobs", { size, count, unfinished });
    process.exitCode = 1;
  }
  for (const r of results)
    if (
      r.missing ||
      r.duplicate ||
      r.expired ||
      r.accepted !== size ||
      r.acceptedDeliveries !== size ||
      r.deliveries !== size ||
      r.attempts !== size ||
      r.receipts ||
      r.firstMs < 0 ||
      r.lastMs >= 60000
    ) {
      console.error("Unexpected capture results", { size, count, result: r });
      process.exitCode = 1;
    }
  await replayReceipts(staff, fields);
}

// Runs after the timed report. The first copy records a confirmation on each
// accepted attempt. The second must leave every row as it was. Neither may
// add an attempt or handoff.
async function replayReceipts(staff, fields) {
  for (const { tournamentId } of fields) {
    const report = () => staff.query(fixture.report, { ownerId: tournamentId });
    const before = await report();
    const sent = before.attempts.filter((a) => a.outcome === "accepted");
    async function confirmAll() {
      for (let i = 0; i < sent.length; i += 16)
        await Promise.all(
          sent.slice(i, i + 16).map(({ deliveryId, attempt }) =>
            staff.mutation(internal.outbox.receipt, {
              id: deliveryId,
              attempt,
              confirmation: "confirmed",
            }),
          ),
        );
      await until(() => staff.query(fixture.idle, {}), 50);
      return report();
    }
    const first = await confirmAll();
    const second = await confirmAll();
    const handoffs = ({ attempts }) =>
      attempts.filter((a) => a.handoffAt !== undefined).length;
    const result = {
      confirmed: first.deliveries.filter(
        (d) => d.state === "accepted" && d.confirmation === "confirmed",
      ).length,
      addedAttempts: second.attempts.length - before.attempts.length,
      addedHandoffs: handoffs(second) - handoffs(before),
      repeatUnchanged: isDeepStrictEqual(first, second),
    };
    console.log(JSON.stringify({ receiptReplay: result }));
    if (
      result.confirmed !== sent.length ||
      result.addedAttempts ||
      result.addedHandoffs ||
      !result.repeatUnchanged
    ) {
      console.error("Unexpected receipt replay", result);
      process.exitCode = 1;
    }
  }
}

console.log("Node", process.version);
const smoke = process.argv.includes("--smoke");
for (const size of smoke ? [17] : [17, 128, 512, 2048]) {
  for (const count of smoke ? [1] : [1, 2]) {
    console.log("Preparing", size, count, new Date().toISOString());
    await isolated((ctx) => run(ctx, size, count), { instrument });
  }
}
