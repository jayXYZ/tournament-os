import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { api } from "../../packages/backend/convex/_generated/api.js";
import { approveOrganization } from "./local.mjs";
import { METRICS, metered, runCost } from "./usage.mjs";

const { rounds, testing } = api.tournaments;

// An organizer whose organization may publish events.
export async function organizer(client) {
  const owner = client("Staff");
  const { organizationId } = await owner.mutation(
    api.organizations.createOrganizerOrganization,
    { name: "Local Field" },
  );
  await approveOrganization(owner, organizationId);
  return { owner, organizationId };
}

// Log every public function's transaction metrics, in the disposable copy
// only. The function log has bytes and documents, but one transaction may also
// make no more than 4,096 database calls, and large fields meet that first.
export function logMetrics(dir) {
  const path = dir + "/_generated/server.js";
  let source = readFileSync(path, "utf8");
  for (const kind of ["query", "mutation"]) {
    const target = `export const ${kind} = ${kind}Generic;`;
    assert.equal(source.split(target).length, 2, target);
    source = source.replace(
      target,
      `export const ${kind} = (spec) => ${kind}Generic({
        ...spec,
        async handler(ctx, args) {
          const result = await spec.handler(ctx, args);
          console.log("${METRICS}", JSON.stringify(await ctx.meta.getTransactionMetrics()));
          return result;
        },
      });`,
    );
  }
  writeFileSync(path, source);
}

// Seeded players and accounts are both numbered from 1, and both numbers feed
// the same seeded tiebreaker. Equal numbers tie, and random document IDs then
// decide who meets whom. In the disposable copy only, give seeded players keys
// no account has, so the same tables are watched in every run.
export function separateTiebreaks(dir) {
  const path = dir + "/model/testing.ts";
  const source = readFileSync(path, "utf8");
  const target = "tiebreakRandom(tournament.seed, String(playerNumber))";
  assert.equal(source.split(target).length, 2, target);
  writeFileSync(
    path,
    source.replace(
      target,
      'tiebreakRandom(tournament.seed, "seeded " + playerNumber)',
    ),
  );
}

// Measure single calls. `cost` takes a label for the table, a row for the
// round or repeat, and the function whose run to report.
export function costs(functionLogs) {
  const tables = {};
  return {
    async cost(label, row, name, work) {
      // Convex retries a conflict. Only the run that succeeded is the call.
      const succeeded = (entry) =>
        entry.kind === "Completion" &&
        entry.identifier === "tournaments/" + name &&
        !entry.occInfo &&
        !entry.error &&
        !entry.cachedResult;
      let wall;
      const { result, entries } = await metered(
        functionLogs,
        async () => {
          const start = performance.now();
          const answer = await work().catch((cause) => {
            throw Error(`${label} ${row} failed`, { cause });
          });
          wall = Math.round(performance.now() - start);
          return answer;
        },
        {
          quiet: 100,
          ready: (entries) => entries.some(succeeded),
        },
      );
      (tables[label] ??= {})[row] = {
        "client ms": wall,
        ...runCost(entries.filter(succeeded), "tournaments/" + name),
      };
      return result;
    },
    print() {
      for (const [label, rows] of Object.entries(tables)) {
        console.log("\n" + label);
        console.table(rows);
      }
    },
  };
}

// Simulate every open match. Large rounds finish in scheduled batches.
export async function scoreRound(owner, tournamentId, roundId) {
  await owner.mutation(testing.generateTestRoundResults, { tournamentId });
  for (const deadline = Date.now() + 30000; ; await sleep(500)) {
    const rows = await owner.query(rounds.listRoundPairings, { roundId });
    if (rows.every((row) => row.match.matchStatus === "completed")) return;
    assert(Date.now() < deadline, "Results are still missing");
  }
}
