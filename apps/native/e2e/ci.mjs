#!/usr/bin/env node
// Runs the Maestro suite unattended for .github/workflows/native-e2e.yml.
// Setup, credentials and troubleshooting: docs/native-e2e-ci.md.
//
//   node ci.mjs configure   checks the settings and writes the .env.local files
//   node ci.mjs suite       Metro, clears the CI deployment, pushes the
//                           backend, then runs run.mjs on $E2E_DEVICE
//
// The repository is public, and so are its Actions logs. Maestro, the Convex
// CLI and run.mjs can print sign-in links, invite codes and user records,
// so their output goes to a private directory that is deleted before this
// process exits. Only text written in this file or in the flow files, flow file
// names, results and durations reach the log. The one exception is Metro's own
// log when it fails before any link is opened.
import { execFile, spawn } from "node:child_process";
import {
  appendFileSync,
  closeSync,
  existsSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import {
  convexCliEnv,
  isClerkDevelopmentIssuer,
  publicEnv,
} from "./deployment.mjs";

const run = promisify(execFile);

const e2eDir = path.dirname(fileURLToPath(import.meta.url));
const nativeDir = path.resolve(e2eDir, "..");
const repoRoot = path.resolve(nativeDir, "../..");
const backendDir = path.join(repoRoot, "packages/backend");
const metroUrl = (process.env.E2E_METRO_URL ?? "http://127.0.0.1:8081").replace(
  /\/+$/,
  "",
);

const METRO_START_MS = 2 * 60_000;
const BUNDLE_MS = 10 * 60_000;
const CONVEX_READ_MS = 2 * 60_000;
const CONVEX_WRITE_MS = 10 * 60_000;
// The workflow step allows for every limit here, so results are reported.
const SUITE_MS = 60 * 60_000;
// A day less than `reviewAfter` in packages/shared/src/decklist-coverage.ts,
// so the catalog stays current until 22-deck runs.
const CATALOG_MAX_AGE_MS = 8 * 24 * 60 * 60_000;

// An error whose message is safe to print. Any other error's message is
// withheld, because it can quote a command's arguments or output.
class PublicError extends Error {}

// --- Settings --------------------------------------------------------------

export function suiteFlows() {
  return readdirSync(path.join(e2eDir, "flows"))
    .filter((name) => name.endsWith(".yaml"))
    .sort();
}

function hostOf(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

// Returns the settings, or throws naming every setting that is wrong. The
// messages never include a value.
export function readSettings(env, available = suiteFlows()) {
  const problems = [];
  // A Convex deploy key names its deployment before the bar.
  const deployKey = env.E2E_CONVEX_DEPLOY_KEY ?? "";
  const deployment = /^(dev:[a-z0-9-]+)\|\S+$/.exec(deployKey)?.[1];
  if (!deployment) {
    problems.push(
      "E2E_CONVEX_DEPLOY_KEY must be a dev deployment's deploy key (dev:<name>|…).",
    );
  }
  if (!/^sk_test_\S+$/.test(env.CLERK_SECRET_KEY ?? "")) {
    problems.push(
      "CLERK_SECRET_KEY must be a development-instance key (sk_test_…).",
    );
  }
  const convexUrl = env.EXPO_PUBLIC_CONVEX_URL ?? "";
  const convexHost = hostOf(convexUrl);
  if (
    convexUrl !== `https://${convexHost}` ||
    !convexHost.endsWith(".convex.cloud") ||
    (deployment && `dev:${convexHost.split(".")[0]}` !== deployment)
  ) {
    problems.push(
      "EXPO_PUBLIC_CONVEX_URL must be the deploy key's deployment, https://<name>.convex.cloud or its regional form, with no trailing slash.",
    );
  }
  // A Clerk publishable key is its frontend host, base64-encoded.
  const publishableKey = env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY ?? "";
  const clerkHost = /^pk_test_[A-Za-z0-9+/=]+$/.test(publishableKey)
    ? Buffer.from(publishableKey.slice("pk_test_".length), "base64")
        .toString()
        .replace(/\$$/, "")
    : "";
  if (!isClerkDevelopmentIssuer(clerkHost)) {
    problems.push(
      "EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY must be a development-instance key (pk_test_…).",
    );
  }
  const flows = (env.E2E_FLOWS ?? "").split(/\s+/).filter(Boolean);
  if (flows.some((flow) => !available.includes(flow))) {
    problems.push(
      "The flows input must be file names from apps/native/e2e/flows, separated by spaces.",
    );
  }
  if (available.length === 0) {
    problems.push("apps/native/e2e/flows has no flows.");
  }
  if (problems.length > 0) {
    throw new PublicError(problems.join("\n"));
  }
  return {
    deployKey,
    deployment,
    convexUrl,
    publishableKey,
    clerkHost,
    flows: flows.length > 0 ? [...new Set(flows)] : available,
  };
}

// run.mjs and Metro read these files. `wx` refuses to replace a developer's.
function configure() {
  const settings = readSettings(process.env);
  const files = {
    [path.join(backendDir, ".env.local")]: {
      CONVEX_DEPLOYMENT: settings.deployment,
      VITE_CONVEX_URL: settings.convexUrl,
    },
    [path.join(nativeDir, ".env.local")]: {
      EXPO_PUBLIC_CONVEX_URL: settings.convexUrl,
      EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY: settings.publishableKey,
    },
  };
  const existing = Object.keys(files).filter((file) => existsSync(file));
  if (existing.length > 0) {
    throw new PublicError(
      `Refusing to replace ${existing.map((file) => path.relative(repoRoot, file)).join(" and ")}.`,
    );
  }
  for (const [file, values] of Object.entries(files)) {
    const lines = Object.entries(values).map(
      ([key, value]) => `${key}=${value}`,
    );
    writeFileSync(file, `${lines.join("\n")}\n`, { flag: "wx" });
  }
  console.log(`Settings are valid. ${settings.flows.length} flows selected.`);
}

// --- Results ---------------------------------------------------------------

// The fixed text the flows look for. Text built from a code or a link is left
// out.
function flowTexts() {
  const dir = path.join(e2eDir, "flows");
  const texts = readdirSync(dir, { recursive: true })
    .filter((name) => name.endsWith(".yaml"))
    .flatMap((name) =>
      readFileSync(path.join(dir, name), "utf8")
        .replace(/^\s*#.*$/gm, "")
        .match(/"(?:[^"\\\n]|\\.)+"/g),
    )
    .filter((text) => text && !text.includes("${"))
    .map((text) => JSON.parse(text));
  return new Set(texts);
}

// Where Maestro 2.12.1 names what it looked for, when waiting, scrolling and
// tapping. Any other failure, such as a crashed driver, names nothing.
const LOOKED_FOR =
  /Assertion is false: "(.+)"(?:, (?:enabled|disabled))? is (?:not )?visible|No visible element found: "(.+)"|Element not found: (?:Text|Id) matching regex: (.+)/;

const unescapeXml = (text) =>
  text
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");

// Reads only file names, statuses and times from Maestro's JUnit report.
// Failure messages stay out: they quote what a flow looked for, which can
// include a code or a link. `at` is what the flow looked for, and only when
// the public flow files contain exactly that text.
export function flowResults(junit, flows, texts = flowTexts()) {
  const found = new Map();
  for (const [, attributes, body = ""] of junit.matchAll(
    /<testcase\s([^>]*[^>/])(?:\/>|>([\s\S]*?)<\/testcase>)/g,
  )) {
    // Any "<" inside the message is still escaped here.
    const failure = /<failure[^>]*>([^<]*)/.exec(body)?.[1] ?? "";
    const message = unescapeXml(failure);
    const lookedFor = LOOKED_FOR.exec(message)?.slice(1).find(Boolean);
    const attribute = (name) =>
      new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attributes)?.[1] ?? "";
    found.set(path.basename(attribute("file")), {
      passed: attribute("status") === "SUCCESS",
      seconds: Math.round(Number(attribute("time")) || 0),
      at: texts.has(lookedFor) ? lookedFor : undefined,
    });
  }
  return flows.map((flow) => {
    const result = found.get(flow);
    return {
      flow,
      outcome: !result ? "not reported" : result.passed ? "passed" : "failed",
      seconds: result?.seconds ?? 0,
      ...(result?.at && !result.passed ? { at: result.at } : {}),
    };
  });
}

// Says which part of run.mjs a failure belongs to, from the fixed lines it
// prints as it goes.
export function suiteVerdict({ exitCode, timedOut, results, output }) {
  const passed = results.every((result) => result.outcome === "passed");
  if (timedOut) {
    return "The suite ran out of time.";
  }
  if (exitCode !== 0) {
    if (!output.includes("Seeding Convex deployment")) {
      return "The runner refused its configuration, Metro or the simulator.";
    }
    if (!output.includes("Running Maestro on")) {
      return "Seeding the test users and events failed.";
    }
    if (passed) {
      return "Every flow passed, but a backend check after them failed.";
    }
  }
  if (passed) {
    return undefined;
  }
  return results.some((result) => result.outcome === "failed")
    ? "One or more flows did not pass."
    : "Maestro did not report every selected flow.";
}

function report(results, verdict) {
  const count = results.filter((result) => result.outcome === "passed").length;
  const heading = `${count} of ${results.length} flows passed.`;
  for (const { flow, outcome, seconds, at } of results) {
    console.log(
      `${outcome.padEnd(12)}  ${String(seconds).padStart(4)}s  ${flow}${at ? `  at ${JSON.stringify(at)}` : ""}`,
    );
  }
  console.log(heading);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      [
        "## Native Maestro suite",
        "",
        verdict ? `${heading} ${verdict}` : heading,
        "",
        "| Flow | Result | Seconds |",
        "| --- | --- | --- |",
        ...results.map(
          ({ flow, outcome, seconds }) =>
            `| ${flow} | ${outcome} | ${seconds} |`,
        ),
        "",
      ].join("\n"),
    );
  }
}

// --- Suite -----------------------------------------------------------------

// Prints the stage, so a failure whose message is withheld still has a place.
async function stage(name, work) {
  console.log(`▸ ${name}`);
  try {
    return await work();
  } catch (error) {
    if (error instanceof PublicError) {
      throw error;
    }
    throw new PublicError(`${name}: failed. Details are withheld.`);
  }
}

// The CLI's output and errors stay in memory.
async function convex(env, args, timeout = CONVEX_READ_MS) {
  const { stdout } = await run(
    path.join(repoRoot, "node_modules/.bin/convex"),
    args,
    { cwd: backendDir, env, timeout, maxBuffer: 16 * 1024 * 1024 },
  );
  return stdout.trim();
}

async function convexRun(env, functionName, timeout) {
  const output = await convex(
    env,
    [
      "run",
      "--typecheck",
      "disable",
      "--codegen",
      "disable",
      functionName,
      "{}",
    ],
    timeout,
  );
  return output === "" ? null : JSON.parse(output);
}

async function metroRunning() {
  // The catch covers the body too. A busy hosted Mac can send the headers and
  // then take longer than the limit to finish.
  const status = await fetch(`${metroUrl}/status`, {
    signal: AbortSignal.timeout(5000),
  })
    .then((response) => response.text())
    .catch(() => "");
  return status.includes("packager-status:running");
}

function startMetro(logFile, publishableKey) {
  const log = openSync(logFile, "a", 0o600);
  const metro = spawn(
    path.join(repoRoot, "node_modules/.bin/expo"),
    ["start", "--dev-client", "--localhost", "--port", new URL(metroUrl).port],
    {
      cwd: nativeDir,
      stdio: ["ignore", log, log],
      env: {
        ...publicEnv(),
        // Public, but its name reads as a credential.
        EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY: publishableKey,
        // Without a watcher or prompts, and reachable at 127.0.0.1 when
        // localhost also resolves to ::1.
        CI: "1",
        EXPO_NO_TELEMETRY: "1",
        NODE_OPTIONS: "--dns-result-order=ipv4first",
      },
    },
  );
  closeSync(log);
  metro.on("error", () => {});
  return metro;
}

// Builds the bundle the dev client will ask for, so the first flow does not
// spend its own wait on a cold build.
async function warmBundle() {
  const manifest = await fetch(metroUrl, {
    headers: { "expo-platform": "ios", accept: "application/expo+json" },
    signal: AbortSignal.timeout(METRO_START_MS),
  });
  if (!manifest.ok) {
    throw new Error(`The manifest request returned ${manifest.status}`);
  }
  const { launchAsset } = await manifest.json();
  const bundle = await fetch(launchAsset.url, {
    signal: AbortSignal.timeout(BUNDLE_MS),
  });
  const size = (await bundle.arrayBuffer()).byteLength;
  if (!bundle.ok || size === 0) {
    throw new Error(
      `The bundle request returned ${bundle.status} with ${size} bytes`,
    );
  }
}

// `fetch` keeps the reason for a dropped connection in `cause`. A timeout's
// code is a number that reads like a duration, so only named codes are shown.
function metroFailure(error, metro) {
  const reason = [error, error.cause]
    .filter(Boolean)
    .map(
      ({ name, code, message }) =>
        `${name}: ${message}${typeof code === "string" ? ` (${code})` : ""}`,
    )
    .join("; ");
  const state =
    metro.signalCode ??
    (metro.exitCode === null ? "still running" : `exit ${metro.exitCode}`);
  return `${reason}\nMetro process: ${state}`;
}

async function suite() {
  const settings = readSettings(process.env);
  const device = process.env.E2E_DEVICE;
  if (!device) {
    throw new PublicError("E2E_DEVICE must name a booted simulator.");
  }
  const convexEnv = convexCliEnv(settings.deployment, settings.deployKey);
  // mkdtemp creates the directory for this user only.
  const privateDir = mkdtempSync(
    path.join(process.env.RUNNER_TEMP ?? os.tmpdir(), "native-e2e-"),
  );
  const metroLog = path.join(privateDir, "metro.log");
  const runnerLog = path.join(privateDir, "runner.log");
  const junitFile = path.join(privateDir, "junit.xml");
  let metro;
  let runner;
  const cleanUp = () => {
    runner?.kill("SIGTERM");
    metro?.kill("SIGTERM");
    rmSync(privateDir, { recursive: true, force: true });
  };
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.on(signal, () => {
      cleanUp();
      console.error(`Stopped by ${signal}.`);
      process.exit(128 + os.constants.signals[signal]);
    });
  }

  try {
    // First, because it is quick and nothing may be written before it.
    await stage("Check the deployment's Clerk instance", async () => {
      const issuer = await convex(convexEnv, [
        "env",
        "get",
        "CLERK_JWT_ISSUER_DOMAIN",
      ]);
      if (issuer !== `https://${settings.clerkHost}`) {
        throw new PublicError(
          "The deployment's CLERK_JWT_ISSUER_DOMAIN is not the https:// URL of EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY's instance.",
        );
      }
    });

    await stage("Start Metro and build the iOS bundle", async () => {
      if (await metroRunning()) {
        throw new PublicError(`Something already serves ${metroUrl}.`);
      }
      metro = startMetro(metroLog, settings.publishableKey);
      try {
        const deadline = Date.now() + METRO_START_MS;
        while (!(await metroRunning())) {
          if (
            metro.exitCode !== null ||
            metro.signalCode !== null ||
            Date.now() > deadline
          ) {
            throw new Error("Metro did not start");
          }
          await sleep(1000);
        }
        await warmBundle();
      } catch (error) {
        // Let a Metro that just died report how.
        await sleep(500);
        // Metro gets no credentials, and no link has been opened yet.
        const tail = [
          ...readFileSync(metroLog, "utf8").trim().split("\n").slice(-60),
          ...metroFailure(error, metro).split("\n"),
        ];
        console.error(tail.map((line) => `| ${line}`).join("\n"));
        throw new PublicError("Metro could not serve the iOS bundle.");
      }
    });

    // Earlier runs' data may not fit this revision's schema, and Convex then
    // refuses the push. This runs the last pushed revision's function, which
    // knows every table that revision could fill.
    await stage("Clear the CI deployment", () =>
      convexRun(convexEnv, "maintenance:wipeAll", CONVEX_WRITE_MS),
    );

    await stage("Push this revision's Convex functions", () =>
      convex(
        convexEnv,
        [
          "dev",
          "--once",
          "--typecheck",
          "disable",
          "--codegen",
          "disable",
          "--tail-logs",
          "disable",
        ],
        CONVEX_WRITE_MS,
      ),
    );

    // Its deck must pass automatic checks, which need current card data.
    if (settings.flows.includes("22-deck.yaml")) {
      await stage("Download the card catalog for 22-deck", async () => {
        await convexRun(
          convexEnv,
          "catalogRefresh:refresh",
          CONVEX_WRITE_MS,
        ).catch(() => {
          throw new PublicError("The card catalog could not be refreshed.");
        });
        const release = await convexRun(convexEnv, "cardCatalog:latest");
        const age = Date.now() - release?.updatedAt;
        if (release?.delayed || !(age >= 0 && age < CATALOG_MAX_AGE_MS)) {
          throw new PublicError("The card catalog is missing or delayed.");
        }
      });
    }

    const { exitCode, timedOut } = await stage(
      `Run ${settings.flows.length} flows`,
      async () => {
        const log = openSync(runnerLog, "a", 0o600);
        const all = settings.flows.length === suiteFlows().length;
        runner = spawn(
          process.execPath,
          [path.join(e2eDir, "run.mjs"), ...(all ? [] : settings.flows)],
          {
            cwd: nativeDir,
            stdio: ["ignore", log, log],
            env: {
              ...process.env,
              E2E_JUNIT_REPORT: junitFile,
              E2E_METRO_URL: metroUrl,
            },
          },
        );
        closeSync(log);
        let expired = false;
        const timer = setTimeout(() => {
          expired = true;
          runner.kill("SIGTERM");
        }, SUITE_MS);
        const code = await new Promise((resolve) => {
          runner.on("exit", (value) => resolve(value ?? 1));
          runner.on("error", () => resolve(1));
        });
        clearTimeout(timer);
        return { exitCode: code, timedOut: expired };
      },
    );

    const results = flowResults(
      existsSync(junitFile) ? readFileSync(junitFile, "utf8") : "",
      settings.flows,
    );
    const verdict = suiteVerdict({
      exitCode,
      timedOut,
      results,
      output: readFileSync(runnerLog, "utf8"),
    });
    report(results, verdict);
    if (verdict) {
      throw new PublicError(verdict);
    }
  } finally {
    cleanUp();
  }
}

// --- Main ------------------------------------------------------------------

if (import.meta.main) {
  const command = { configure, suite }[process.argv[2]];
  try {
    if (!command) {
      throw new PublicError("Usage: ci.mjs configure | suite");
    }
    await command();
  } catch (error) {
    console.error(
      `✖ ${error instanceof PublicError ? error.message : "Unexpected failure. Details are withheld."}`,
    );
    console.error("Troubleshooting: docs/native-e2e-ci.md");
    process.exit(1);
  }
}
