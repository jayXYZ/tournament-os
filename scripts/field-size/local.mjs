import { spawn, spawnSync, execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import {
  readFileSync,
  writeFileSync,
  cpSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { ConvexClient, ConvexHttpClient } from "convex/browser";
import { api, internal } from "../../packages/backend/convex/_generated/api.js";
import { CommandTimeout, diskUsage, retrySetup } from "./guards.mjs";

const port = Number(process.env.FIELD_PORT ?? 43781);
if (!Number.isInteger(port) || port < 1024 || port > 65534)
  throw Error(
    "Set FIELD_PORT to an available loopback port from 1024 to 65534",
  );
const url = `http://127.0.0.1:${port}`;
const issuer = "https://field.invalid";

// The released table as an entrant of a private event reads it: the key their
// seat earns, then the table it opens.
export async function privateStandings(entrant, event) {
  const { getStandingsKey, getStandingsTable } = api.tournaments.player;
  const grant = await entrant.query(getStandingsKey, event);
  return grant === null
    ? null
    : await entrant.query(getStandingsTable, { ...event, key: grant.key });
}

// A live client on its own WebSocket, like a player's browser. Without a
// subject it is an anonymous visitor. Worker threads open these too, so the
// credentials travel as plain data. The caller must close it.
export function connect({ url, key }, subject, options) {
  const ws = new ConvexClient(url, options);
  if (subject)
    ws.setAdminAuth(key, {
      issuer,
      subject,
      name: subject,
      email: subject + "@field.invalid",
      emailVerified: true,
    });
  return ws;
}

// Organizations start unreviewed and cannot publish openly. Rehearsals sign
// off their own, as the platform operator does. Needs an admin client.
export async function approveOrganization(admin, organizationId) {
  const reviews = internal.organizationReviews;
  const request = (await admin.query(reviews.listPending, {})).find(
    (row) => row.organizationId === organizationId,
  );
  await admin.mutation(reviews.approve, {
    organizationId,
    request: request.request,
    reviewer: "Rehearsal",
  });
}

// No deployment selector, project env files, or shared database. The temporary
// project lives under the repo so the bundler can resolve workspace dependencies.
// On CI, `convex deploy` has occasionally hung for its full minute instead of
// taking seconds, so a setup that times out gets one more try from scratch.
export function isolated(run, options) {
  return retrySetup((tracked) => attempt(tracked, options), run);
}

async function attempt(
  run,
  { instrument, captureMail = false, quiet = false } = {},
) {
  const binary =
    process.env.FIELD_BACKEND && resolve(process.env.FIELD_BACKEND);
  if (!binary)
    throw Error("Set FIELD_BACKEND to the convex-local-backend executable");
  const name = "field-" + randomBytes(6).toString("hex");
  const instance = [
    "--instance-name",
    name,
    "--instance-secret",
    randomBytes(32).toString("hex"),
  ];
  const key = execFileSync(binary, ["keygen", "admin-key", ...instance], {
    encoding: "utf8",
  }).trim();
  const cwd = mkdtempSync(resolve("node_modules/.field-"));
  // Keep the executor's Unix socket path short even in deep worktrees.
  const scratch = mkdtempSync("/tmp/field-");
  const env = { PATH: process.env.PATH, HOME: cwd, TMPDIR: scratch };
  const backend = spawn(
    binary,
    [
      ...instance,
      "--disable-beacon",
      "--interface",
      "127.0.0.1",
      "--port",
      String(port),
      "--site-proxy-port",
      String(port + 1),
    ],
    { cwd, env, detached: true, stdio: ["ignore", "ignore", "pipe"] },
  );
  let tail = "";
  backend.stderr.on("data", (chunk) => {
    tail = (tail + chunk).slice(-1500);
  });
  const stopped = once(backend, "exit");
  // The backend starts a Node action executor that inherits stderr. Stop
  // our entire private process group before removing its database and socket.
  let killed = false;
  function killGroup() {
    if (killed || !backend.pid) return;
    killed = true;
    try {
      process.kill(-backend.pid, "SIGKILL");
    } catch (error) {
      // Nothing left to stop. macOS reports EPERM for a group of exited
      // processes.
      if (error.code !== "ESRCH" && error.code !== "EPERM") throw error;
    }
  }
  function stop() {
    process.exitCode = 130;
    killGroup();
  }
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  let peak = 0;
  function checkDisk() {
    try {
      peak = Math.max(peak, diskUsage(cwd, scratch));
    } catch (error) {
      console.error("Unable to measure disposable data:", error.message);
      stop();
    }
    if (peak > 1024 * 1024) {
      console.error("Disposable data exceeded 1 GiB");
      stop();
    }
  }
  const guard = setInterval(checkDisk, 1000);
  let timeout;
  try {
    for (let i = 0; i < 100; i++) {
      if (backend.exitCode !== null || backend.signalCode) throw Error(tail);
      const response = await fetch(url + "/instance_name", {
        redirect: "error",
        signal: AbortSignal.timeout(500),
      }).catch(() => null);
      if (response && (await response.text()) === name) break;
      if (i === 99) throw Error("Local instance not ready: " + tail);
      await sleep(100);
    }
    for (const item of ["package.json", "convex.json", "convex"]) {
      cpSync("packages/backend/" + item, cwd + "/" + item, {
        recursive: true,
        filter: (path) => !path.endsWith("/crons.ts"),
      });
    }
    if (process.argv.includes("--metrics")) {
      // Instrument only the disposable adapters. Log after the real operation
      // to include its access checks, scheduling and audit writes.
      for (const [file, expected] of [
        ["rounds", 4],
        ["registrations", 1],
        ["adjudication", 1],
      ]) {
        const path = cwd + "/convex/tournaments/" + file + ".ts";
        const source = readFileSync(path, "utf8").replace(
          "handler: applyAdjudication,",
          "handler: async (ctx,args) => {return await applyAdjudication(ctx,args);},",
        );
        let count = 0;
        const instrumented = source.replace(
          /(return )?await ((?:(?:advance|completeRound|rewindLatestRound)Transition|release|applyAdjudication|admitLatePlayerEntry)\([^;]+\));/g,
          (_, returns, call) => {
            count++;
            return `const result=await ${call};
            const metrics=await ctx.meta.getTransactionMetrics();
            console.log("transaction",JSON.stringify(Object.fromEntries(Object.entries(metrics).map(([k,v])=>[k,v.used]))));
            ${returns ? "return result;" : ""}`;
          },
        );
        if (count !== expected) throw Error("Unexpected " + file + " adapters");
        writeFileSync(path, instrumented);
      }
    }
    const delayCleanup = process.argv.includes("--delay-cleanup");
    if (delayCleanup) {
      // Only the first drainStandings schedule starts a cleanup. The second
      // continues it.
      for (const [file, job] of [
        ["progression", "cleanupRewoundRows"],
        ["standings", "drainStandings"],
      ]) {
        const path = cwd + "/convex/model/" + file + ".ts";
        const source = readFileSync(path, "utf8");
        const delayed = source.replace(
          RegExp(
            `runAfter\\(\\s*0,(\\s*internal\\.tournaments\\.rounds\\.${job},)`,
          ),
          "runAfter(30000,$1",
        );
        if (source === delayed) throw Error("Missing " + job + " schedule");
        writeFileSync(path, delayed);
      }
    }
    instrument?.(cwd + "/convex");
    symlinkSync(
      resolve("packages/backend/node_modules"),
      cwd + "/node_modules",
    );
    function cli(...args) {
      const result = spawnSync(resolve("node_modules/.bin/convex"), args, {
        encoding: "utf8",
        cwd,
        env: {
          ...env,
          CONVEX_SELF_HOSTED_URL: url,
          CONVEX_SELF_HOSTED_ADMIN_KEY: key,
          CONVEX_DISABLE_TELEMETRY: "1",
        },
        timeout: 60000,
        maxBuffer: 64 * 1024 * 1024,
        stdio: "pipe",
      });
      if (result.error?.code === "ETIMEDOUT") {
        // The output is the only clue to where the command hung.
        timeout = new CommandTimeout(
          [result.error.message, result.stdout, result.stderr].join("\n"),
        );
        throw timeout;
      }
      if (result.error) throw result.error;
      if (result.status !== 0) throw Error(result.stderr);
      // Convex data writes only a diagnostic for an empty table, even
      // with JSON requested. Require that diagnostic before accepting [].
      if (
        args[0] === "data" &&
        !result.stdout.trim() &&
        result.stderr.includes("There are no documents in this table.")
      )
        return "[]";
      return result.stdout;
    }
    cli("env", "set", "CLERK_JWT_ISSUER_DOMAIN", issuer);
    if (captureMail) {
      cli("env", "set", "INVITATION_MAIL_MODE", "capture");
      cli("env", "set", "WEB_APP_ORIGIN", "https://field.invalid");
    }
    cli("deploy", "--yes", "--typecheck", "disable", "--codegen", "disable");
    const client = (subject, name = subject) => {
      const http = new ConvexHttpClient(url, {
        logger:
          (!!instrument && !captureMail && !quiet) ||
          (subject === "Staff" && process.argv.includes("--metrics")),
        fetch: (input, init) => {
          if (killed || backend.exitCode !== null || backend.signalCode)
            throw Error("Local backend stopped");
          return fetch(input, {
            ...init,
            redirect: "error",
            signal: AbortSignal.timeout(30000),
          });
        },
      });
      if (subject)
        http.setAdminAuth(key, {
          issuer,
          subject,
          name,
          email: subject + "@field.invalid",
          emailVerified: true,
        });
      return http;
    };
    const access = { url, key };
    const socket = (subject, options) => connect(access, subject, options);
    // The stream behind `convex logs`. It lists every execution, including
    // write conflicts Convex retried without telling the client.
    async function functionLogs(cursor, signal) {
      const response = await fetch(
        `${url}/api/stream_function_logs?cursor=${cursor}`,
        {
          headers: { Authorization: "Convex " + key },
          redirect: "error",
          signal,
        },
      );
      if (!response.ok) throw Error("Function log " + response.status);
      return await response.json();
    }
    // Only the local oracle sees registration seeds and missed-round IDs.
    function data(table, limit) {
      return JSON.parse(
        cli("data", table, "--format", "json", "--limit", String(limit)),
      );
    }
    // What each player had done through a round. No function returns it.
    function histories(roundId) {
      const { standingsId } = data("tournamentRounds", 64).find(
        (round) => round._id === roundId,
      );
      return new Map(
        data("standingsHistories", 1024)
          .filter((chunk) => chunk.snapshotId === standingsId)
          .flatMap((chunk) => chunk.players)
          .map((player) => [player.playerId, player]),
      );
    }
    const roster = (limit = 2048) => data("tournamentRegistrations", limit);
    function initialRanking() {
      const rows = roster(17);
      return rows
        .sort(
          (a, b) =>
            b.tiebreakRandom - a.tiebreakRandom || a._id.localeCompare(b._id),
        )
        .map((row) => row._id);
    }
    const live = new ConvexClient(url);
    try {
      await run({
        client,
        live,
        url,
        initialRanking,
        roster,
        histories,
        socket,
        access,
        functionLogs,
        data,
        pendingData: delayCleanup ? data : null,
      });
    } finally {
      await live.close();
    }
  } finally {
    clearInterval(guard);
    // A blocking command holds up the disk guard, signals and news of the
    // backend. Catch up on all three before stopping it.
    if (!killed) checkDisk();
    await sleep(50);
    if (timeout) {
      const exit = backend.signalCode ?? backend.exitCode;
      timeout.crashed = !killed && exit !== null;
      console.error("Backend at timeout:", exit ?? "running", tail);
    }
    killGroup();
    await stopped;
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    backend.stderr.destroy();
    rmSync(cwd, { recursive: true, force: true });
    rmSync(scratch, { recursive: true, force: true });
    console.log("cleaned up, sampled peak KiB", peak);
  }
}
