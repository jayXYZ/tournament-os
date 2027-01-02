import assert from "node:assert/strict";
import { loadavg } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import { api } from "../../packages/backend/convex/_generated/api.js";
import { isConflict, sameIds, settled, tally } from "./attempts.mjs";
import { deckFor, publishCatalog, syntheticCatalog } from "./catalog.mjs";
import { isolated } from "./local.mjs";
import { costs, logMetrics, organizer } from "./steps.mjs";
import { now, subscribe } from "./subscribers.mjs";
import {
  answered,
  arrivals,
  byFunction,
  metered,
  quantiles,
  runCost,
  usageTable,
} from "./usage.mjs";

// Every player submits a pasted list while an organizer watches who is still
// missing. The organizer then opens the review and loads every page.
const { values } = parseArgs({
  options: {
    size: { type: "string", default: "2048" },
    // Players who submit together.
    width: { type: "string", default: "8" },
  },
});
const size = Number(values.size);
const width = Number(values.width);
assert([16, 128, 512, 2048].includes(size));
assert(Number.isInteger(width) && width >= 1 && width <= 16);

const { decklists, lifecycle, registrations, rounds } = api.tournaments;
const SUBMIT = "tournaments/decklists:submitMyDecklist";
const MISSING = "tournaments/decklists:listMissingDecklists";
const REVIEW = "tournaments/decklists:listDecklistsForReview";
// One list in sixteen names a card the catalog lacks, which staff must review.
const flagged = (seat) => seat % 16 === 0;

async function rehearse({ client, access, functionLogs }) {
  const { owner, organizationId } = await organizer(client);
  const catalog = await syntheticCatalog();
  await publishCatalog(owner, catalog);
  const event = {
    tournamentId: await owner.mutation(lifecycle.createTournamentWithPhases, {
      organizationId,
      name: "Decklists " + size,
      format: "standard",
      playerCapacity: size,
      startDate: Date.now() + 3600000,
      decklistRequired: true,
      phases: [{ phaseOrder: 1, phaseRoundMode: "fixed", phaseTotalRounds: 3 }],
    }),
  };
  await owner.mutation(lifecycle.publishTournament, event);
  const players = Array.from({ length: size }, (_, i) =>
    client("Player" + String(i + 1).padStart(4, "0")),
  );
  // One at a time. registration.mjs measures registering together.
  const ids = [];
  for (const player of players)
    ids.push(await player.mutation(registrations.registerSelf, event));
  const { field } = await owner.query(rounds.getPairingsBoard, event);
  assert.equal(field.confirmed, size);
  console.log("registered", size);
  await sleep(1000);

  const { cost, print } = costs(functionLogs);
  const missing = await cost(
    "who is missing",
    "before",
    "decklists:listMissingDecklists",
    () => owner.query(decklists.listMissingDecklists, event),
  );
  sameIds(
    missing.map((row) => row.registrationId),
    ids,
  );

  const submit = (seat) =>
    players[seat].mutation(decklists.submitMyDecklist, {
      ...event,
      expectedRegistrationId: ids[seat],
      expectedRevision: 0,
      ...deckFor(seat, flagged(seat)),
    });
  const desk = subscribe(access, [
    { id: "desk", subject: "Staff", queries: [[MISSING, event]] },
  ]);
  const durations = [],
    failed = [];
  let burst;
  try {
    await desk.until((updates) => updates.length > 0, "The missing list");
    const before = loadavg()[0];
    const submissions = async () => {
      const start = now();
      for (let i = 0; i < size; i += width)
        await Promise.all(
          players.slice(i, i + width).map(async (_, j) => {
            const sent = now();
            try {
              await submit(i + j);
            } catch (error) {
              if (!isConflict(error)) throw error;
              failed.push(i + j);
            }
            durations.push(now() - sent);
          }),
        );
      const last = now();
      const [, shown] = await desk.until(
        (updates) =>
          arrivals(
            updates,
            ["desk"],
            MISSING,
            (v) => v.missing === failed.length,
            start,
          ).times[0],
        "The last submission",
      );
      return {
        total: Math.round(last - start),
        // From the last answer to the organizer's list showing it. The list can
        // be first.
        tail: Math.round(start + shown - last),
      };
    };
    burst = await metered(functionLogs, submissions, {
      ready: (entries) => settled(tally(entries, SUBMIT), size, failed.length),
    });
    console.log("\nsubmissions", {
      calls: size,
      width,
      ...burst.result,
      ...quantiles(durations),
      failed: failed.length,
      load: before.toFixed(1) + " to " + loadavg()[0].toFixed(1),
    });
  } finally {
    await desk.close();
  }
  const attempts = tally(burst.entries, SUBMIT);
  console.log("attempts", attempts);
  assert.equal(attempts.committed, size - failed.length);
  console.table(usageTable(burst.entries));
  console.log("largest submission costs", runCost(burst.entries, SUBMIT));
  if (failed.length) {
    process.exitCode = 1;
    for (const seat of failed) await submit(seat);
    console.log("serial recovery", failed.length);
  }
  await sleep(1000);

  // Load every page, as an organizer does by pressing Load more. The web page
  // opens with the first one only.
  const found = [];
  let pages = 0;
  const load = async () => {
    const start = now();
    let cursor = null;
    for (;;) {
      const page = await owner.query(decklists.listDecklistsForReview, {
        ...event,
        now: catalog.release.updatedAt,
        paginationOpts: { numItems: 25, cursor },
      });
      pages++;
      found.push(...page.page);
      if (page.isDone) return { pages, total: Math.round(now() - start) };
      cursor = page.continueCursor;
    }
  };
  const review = await metered(functionLogs, load, {
    ready: (entries) => answered(entries, { [REVIEW]: pages }),
  });
  sameIds(
    found.map((row) => row.registrationId),
    ids.filter((_, seat) => flagged(seat)),
  );
  assert(found.every((row) => row.status !== "legal"));
  const logged = byFunction(review.entries)[REVIEW];
  assert.equal(logged.runs + logged.cached, review.result.pages);
  console.log("\nreview", { ...review.result, flagged: found.length });
  console.table(usageTable(review.entries));
  console.log("largest page costs", runCost(review.entries, REVIEW));

  assert.deepEqual(
    await owner.query(decklists.listMissingDecklists, event),
    [],
  );
  print();
  console.log("verified", { size, node: process.version });
}

await isolated(rehearse, { instrument: logMetrics, quiet: true });
