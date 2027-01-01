import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

import { flowResults, readSettings, suiteFlows, suiteVerdict } from "./ci.mjs";
import { convexCliEnv } from "./deployment.mjs";

const e2eDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(e2eDir, "../../..");

// Synthetic values. Each has a recognizable part to search output for.
const clerkHost = "fixture.clerk.accounts.dev";
const valid = {
  CLERK_SECRET_KEY: "sk_test_FIXTURECLERKSECRET",
  E2E_CONVEX_DEPLOY_KEY: "dev:fixture-otter-1|FIXTUREDEPLOYSECRET",
  EXPO_PUBLIC_CONVEX_URL: "https://fixture-otter-1.convex.cloud",
  EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY: `pk_test_${Buffer.from(`${clerkHost}$`).toString("base64")}`,
  E2E_FLOWS: "",
};

test("accepts matching development settings", () => {
  const settings = readSettings(valid);
  assert.equal(settings.deployment, "dev:fixture-otter-1");
  assert.equal(settings.clerkHost, clerkHost);
  assert.deepEqual(settings.flows, suiteFlows());
  const regional = "https://fixture-otter-1.eu-west-1.convex.cloud";
  readSettings({ ...valid, EXPO_PUBLIC_CONVEX_URL: regional });
  assert.deepEqual(
    readSettings({ ...valid, E2E_FLOWS: " 01-free.yaml\n01-free.yaml " }).flows,
    ["01-free.yaml"],
  );
});

test("refuses anything but one development deployment and Clerk instance", () => {
  const live = Buffer.from("clerk.example.com$").toString("base64");
  for (const [name, values] of Object.entries({
    CLERK_SECRET_KEY: ["", "sk_live_FIXTURE", "sk_test_FIXTURE\n"],
    E2E_CONVEX_DEPLOY_KEY: [
      "",
      "prod:fixture-otter-1|FIXTURE",
      "preview:team:project|FIXTURE",
      "project:team:project|FIXTURE",
      "fixture-otter-1|FIXTURE",
      "dev:fixture-otter-1|FIXTURE\n",
    ],
    EXPO_PUBLIC_CONVEX_URL: [
      "",
      "https://other-otter-2.convex.cloud",
      "https://fixture-otter-1.example.com",
      "http://fixture-otter-1.convex.cloud",
      "https://fixture-otter-1.convex.cloud/",
    ],
    EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY: [
      "",
      `pk_live_${live}`,
      `pk_test_${live}`,
    ],
  })) {
    for (const value of values) {
      assert.throws(
        () => readSettings({ ...valid, [name]: value }),
        ({ message }) => message.includes(name) && !message.includes("FIXTURE"),
        `${name}=${JSON.stringify(value)}`,
      );
    }
  }
  for (const flows of [
    "../run.mjs",
    "subflows/launch.yaml",
    "01-free.yaml;id",
  ]) {
    assert.throws(() => readSettings({ ...valid, E2E_FLOWS: flows }), /flows/);
  }
});

test("pins the Convex CLI to the key's own deployment", () => {
  const key = valid.E2E_CONVEX_DEPLOY_KEY;
  const env = convexCliEnv("dev:fixture-otter-1", key);
  assert.equal(env.CONVEX_DEPLOY_KEY, key);
  assert.equal(env.CONVEX_OVERRIDE_ACCESS_TOKEN, "");
  assert.equal(convexCliEnv("dev:fixture-otter-1").CONVEX_DEPLOY_KEY, "");
  for (const other of ["prod:fixture-otter-1|x", "dev:fixture-otter-11|x"]) {
    assert.throws(() => convexCliEnv("dev:fixture-otter-1", other));
  }
});

// The shape Maestro 2.12.1 writes.
const junit = `<?xml version='1.0' encoding='UTF-8'?>
<testsuites>
  <testsuite name="Test Suite" tests="2" failures="1" time="6.44">
    <testcase id="Free &gt; one" name="Free" classname="Free" file="/x/flows/01-free.yaml" time="4.441" status="SUCCESS"/>
    <testcase id="Paid" name="Paid" classname="Paid" file="/x/flows/03-paid.yaml" time="1.976" status="ERROR">
      <failure>Assertion is false: &quot;Your tournaments&quot; is visible
INVITECODE</failure>
    </testcase>
  </testsuite>
</testsuites>`;

test("reports only file names, outcomes, times and the flows' own text", () => {
  const flows = ["01-free.yaml", "03-paid.yaml", "22-deck.yaml"];
  assert.deepEqual(flowResults(junit, flows), [
    { flow: "01-free.yaml", outcome: "passed", seconds: 4 },
    {
      flow: "03-paid.yaml",
      outcome: "failed",
      seconds: 2,
      at: "Your tournaments",
    },
    { flow: "22-deck.yaml", outcome: "not reported", seconds: 0 },
  ]);
  const at = (message) =>
    flowResults(
      junit.replace(
        /<failure>[\s\S]*<\/failure>/,
        `<failure>${message}</failure>`,
      ),
      ["03-paid.yaml"],
    )[0].at;
  for (const [message, text] of [
    [
      "Element not found: Text matching regex: Scan a QR code",
      "Scan a QR code",
    ],
    [
      "Element not found: Id matching regex: scan-code-input",
      "scan-code-input",
    ],
    [
      "No visible element found: &quot;Submit decklist&quot;",
      "Submit decklist",
    ],
    [
      "Assertion is false: &quot;8 spots left&quot; is not visible",
      "8 spots left",
    ],
    [
      "Assertion is false: &quot;8 spots left&quot;, enabled is visible",
      "8 spots left",
    ],
  ]) {
    assert.equal(at(message), text);
  }
  // Text built from a value, or merely contained in the message, says nothing.
  for (const message of [
    "Assertion is false: &quot;INVITECODE&quot; is visible",
    "No visible element found: &quot;INVITECODE&quot;",
    "Assertion is false: &quot;E2E Paid Event|Turn on flashlight&quot; is not visible",
    "ensureOpen() failed: HomeScreen Connection Closed",
    "Unable to open link paperpairings://join/INVITECODE",
  ]) {
    assert.equal(at(message), undefined, message);
  }
});

test("needs every selected flow to pass, whatever the exit code", () => {
  const output = "Seeding Convex deployment\nRunning Maestro on";
  for (const exitCode of [0, 1]) {
    const verdict = (...flows) =>
      suiteVerdict({
        exitCode,
        timedOut: false,
        results: flowResults(junit, flows),
        output,
      });
    assert.match(verdict("01-free.yaml", "22-deck.yaml"), /did not report/);
    assert.match(verdict("01-free.yaml", "03-paid.yaml"), /did not pass/);
    assert.match(
      verdict("01-free.yaml") ?? "passed",
      exitCode === 0 ? /^passed$/ : /backend check/,
    );
  }
  assert.throws(() => readSettings(valid, []), /no flows/);
});

test("the workflow is manual, default-branch only and uploads nothing", () => {
  const source = readFileSync(
    path.join(repoRoot, ".github/workflows/native-e2e.yml"),
    "utf8",
  );
  const workflow = source.replace(/^ *#.*\n/gm, "");
  assert.match(workflow, /^on:\n {2}workflow_dispatch:\n {4}inputs:/m);
  assert.doesNotMatch(
    workflow,
    /^ {2}(pull_|push|schedule|workflow_[rc]|rep)/m,
  );
  assert.match(workflow, /^permissions:\n {2}contents: read\n\n/m);
  assert.match(workflow, /^ {4}if: github\.ref == .*default_branch\)$/m);
  assert.match(
    workflow,
    /^ {4}environment:\n {6}name: native-e2e\n {6}deployment: false$/m,
  );
  assert.doesNotMatch(workflow, /artifact|cache:|actions\/cache/);
  // Expressions only fill named environment values, never a script.
  for (const line of workflow.split("\n")) {
    if (/\$\{\{/.test(line) && !line.startsWith("  group: ")) {
      assert.match(
        line,
        /^ {10}[A-Z_\d]+: \$\{\{ (secrets|vars|inputs)\.\w+ \}\}$/,
      );
    }
  }
  const [setup, ...steps] = workflow.split(/^ {6}- /m);
  assert.doesNotMatch(setup, /secrets\./);
  for (const step of steps) {
    if (step.startsWith("uses:")) {
      assert.match(step, /^uses: \S+@[0-9a-f]{40} # v/);
    }
    if (step.includes("secrets.")) {
      assert.match(step, /node apps\/native\/e2e\/ci\.mjs (configure|suite)\n/);
    }
  }
});

// --- The real ci.mjs and run.mjs against stand-in tools --------------------

// Both scripts find the repository from their own location, so a copy in a
// temporary tree runs the Convex, Expo and Maestro stand-ins below instead.
// Clerk's API is answered inside the process. Nothing leaves this machine.
const roots = [];
after(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

const calls = `
const { appendFileSync, readFileSync, writeFileSync } = require("node:fs");
const mode = process.env.FIXTURE_MODE;
const args = process.argv.slice(2);
const record = (tool) => appendFileSync(process.env.FIXTURE_CALLS,
  JSON.stringify({ tool, args, pid: process.pid, env: process.env }) + "\\n");
`;

const convexStandIn = `${calls}
record("convex");
const reply = (value) => console.log(JSON.stringify(value));
if (args[0] === "env") {
  console.log(mode === "issuer" ? "https://clerk.example.com"
    : mode === "bare issuer" ? "${clerkHost}" : "https://${clerkHost}");
} else if (args[0] === "dev") {
  if (mode === "push") { console.error("PRIVATEROW"); process.exit(1); }
} else if (args.includes("--inline-query")) {
  const source = args.at(-1);
  if (source.includes("decklist_submitted")) {
    reply([1, 2].map((revision) => ({
      actorRole: "player", revision, format: "standard",
      enforceDecklistLegality: true, status: "legal",
      isUpdate: revision === 2, main: 60, side: revision === 1 ? 1 : 0,
      dataVersion: "scryfall-fixture",
    })));
  } else {
    const ids = JSON.parse(/const ids = (.*);/.exec(source)[1]);
    reply(Object.fromEntries(Object.keys(ids).map((key) => [key, "CODE" + key])));
  }
} else {
  const [name, input] = args.slice(-2);
  const { code, name: title, tournamentId } = JSON.parse(input);
  if (mode === "seed" && name.endsWith("createOrganizerOrganization")) {
    console.error("PRIVATEROW"); process.exit(1);
  }
  if (mode === "wipe" && name === "maintenance:wipeAll") {
    console.error("PRIVATEROW"); process.exit(1);
  }
  if (mode === "catalog" && name === "catalogRefresh:refresh") {
    console.error("PRIVATEROW"); process.exit(1);
  }
  const replies = {
    // Missing in "pass" until the refresh, stale in "delayed" even after it.
    "cardCatalog:latest": () => mode === "catalog" ||
      (mode === "pass" && !readFileSync(process.env.FIXTURE_CALLS, "utf8").includes('"catalogRefresh:refresh"'))
      ? null : { updatedAt: Date.now() - (mode === "delayed" ? 10 : 1) * 24 * 60 * 60 * 1000 },
    "organizations:createOrganizerOrganization": () => ({ organizationId: "org" }),
    "tournaments/lifecycle:createTournamentWithPhases": () => title,
    "conventions/events:createTournamentForConvention": () => title,
    "conventions/lifecycle:createConvention": () => title,
    "conventions/ticketTypes:listTicketTypesForOrganizer": () => [{ _id: "pass", name: "Pass" }],
    "tournaments/invites:createInviteLink": () => "INVITECODE",
    "tournaments/invites:regenerateInviteLink": () => "INVITECODE",
    "tournaments/invites:resolveJoinCode": () => args.includes("--identity") ? { publicCode: code } : null,
    "tournaments/registrations:getMyRegistration": () => /Private/.test(tournamentId)
      ? { entryStatus: mode === "verify" ? "pending" : "confirmed", participationStatus: "active" } : null,
    "payments/queries:getMyEntryPayment": () => ({ tournamentId: "E2E Paid Event", confirmed: false, order: null }),
  };
  reply(replies[name] ? replies[name]() : null);
}
`;

const expoStandIn = `${calls}
record("expo");
if (mode === "metro") { console.error("::error::Unable to resolve module"); process.exit(1); }
const port = args[args.indexOf("--port") + 1];
let stalled = false;
require("node:http").createServer((request, response) => {
  if (request.url === "/status") {
    if (mode === "slow status") record("status");
    if (mode === "slow status" && !stalled) { stalled = true; return response.write("packager-"); }
    return response.end("packager-status:running");
  }
  if (mode === "manifest") { response.statusCode = 500; return response.end("{}"); }
  if (request.url === "/index.bundle") {
    if (mode === "bundle") process.kill(process.pid, "SIGKILL");
    record("bundle"); return response.end("bundle");
  }
  response.end(JSON.stringify({ launchAsset: { url: "http://127.0.0.1:" + port + "/index.bundle" } }));
}).listen(port, "127.0.0.1");
`;

// Like Maestro, prints what the flows open and quotes it in failures.
const maestroStandIn = `${calls}
record("maestro");
const { basename } = require("node:path");
const { readdirSync } = require("node:fs");
const value = (name) => args.find((arg) => arg.startsWith(name + "=")).slice(name.length + 1);
(async () => {
  const response = await fetch(value("TICKET_URL"), { method: "POST" });
  const { ticket } = await response.json();
  console.log("Open paperpairings://dev/sign-in?ticket=" + ticket);
  console.log("Open paperpairings://join/" + value("INVITE_PRIVATE"));
  if (value("CODE_PAID") !== "CODEpaid") throw new Error("The leak check looks for CODEpaid");
  if (mode === "cancel") { record("waiting"); return setInterval(() => {}, 1000); }
  const paths = args.slice(args.findLastIndex((arg) => arg === "-e") + 2);
  const files = paths.flatMap((file) => file.endsWith(".yaml") ? [file]
    : readdirSync(file).filter((name) => name.endsWith(".yaml")).map((name) => file + "/" + name));
  writeFileSync(args[args.indexOf("--output") + 1], files.map((file) => {
    const failed = mode === "flow" && basename(file) === "03-paid.yaml";
    return '<testcase id="x" file="' + file + '" time="1.2" status="' + (failed ? "ERROR" : "SUCCESS") + '">'
      + (failed ? "<failure>Assertion is false: &quot;8 spots left&quot; is visible\\nINVITECODE " + value("CODE_PAID") + " " + ticket + "</failure>" : "") + "</testcase>";
  }).join("\\n"));
  process.exit(mode === "flow" ? 1 : 0);
})();
`;

const clerkStandIn = `
const real = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  if (!String(url).startsWith("https://api.clerk.com/")) return real(url, options);
  if (String(url).endsWith("/sign_in_tokens")) return Response.json({ token: "SIGNINTICKET" });
  return Response.json([{ id: "user_fixture" }]);
};
`;

function script(file, source) {
  writeFileSync(file, `#!/usr/bin/env node\n${source}`);
  chmodSync(file, 0o755);
}

async function freePort() {
  const server = http.createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  server.close();
  await once(server, "close");
  return port;
}

async function runFixture(mode, flows = "") {
  const root = mkdtempSync(path.join(os.tmpdir(), "native-e2e-test-"));
  roots.push(root);
  const e2e = path.join(root, "apps/native/e2e");
  const bin = path.join(root, "node_modules/.bin");
  const temp = path.join(root, "temp");
  for (const dir of [e2e, bin, temp, path.join(root, "packages/backend")]) {
    mkdirSync(dir, { recursive: true });
  }
  for (const name of ["ci.mjs", "run.mjs", "deployment.mjs", "flows"]) {
    cpSync(path.join(e2eDir, name), path.join(e2e, name), { recursive: true });
  }
  script(path.join(bin, "convex"), convexStandIn);
  script(path.join(bin, "expo"), expoStandIn);
  script(path.join(root, "maestro"), maestroStandIn);
  writeFileSync(path.join(root, "clerk.mjs"), clerkStandIn);
  const callsFile = path.join(root, "calls.jsonl");
  const summaryFile = path.join(root, "summary.md");
  writeFileSync(callsFile, "");
  writeFileSync(summaryFile, "");
  const env = {
    PATH: `${path.dirname(process.execPath)}:${process.env.PATH}`,
    HOME: root,
    ...valid,
    E2E_FLOWS: flows,
    E2E_DEVICE: "fixture-device",
    E2E_METRO_URL: `http://127.0.0.1:${await freePort()}`,
    MAESTRO_BIN: path.join(root, "maestro"),
    RUNNER_TEMP: temp,
    GITHUB_STEP_SUMMARY: summaryFile,
    ACTIONS_RUNTIME_TOKEN: "FIXTURERUNTIMESECRET",
    CONVEX_OVERRIDE_ACCESS_TOKEN: "FIXTUREACCOUNTSECRET",
    NODE_OPTIONS: `--import=${pathToFileURL(path.join(root, "clerk.mjs"))}`,
    FIXTURE_MODE: mode,
    FIXTURE_CALLS: callsFile,
  };
  const invoke = async (command) => {
    const child = spawn(process.execPath, [path.join(e2e, "ci.mjs"), command], {
      env,
    });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    if (mode === "cancel" && command === "suite") {
      while (!readFileSync(callsFile, "utf8").includes('"tool":"waiting"')) {
        assert.equal(child.exitCode, null, output);
        await sleep(100);
      }
      assert.notDeepEqual(readdirSync(temp), []);
      child.kill("SIGTERM");
    }
    const [code] = await once(child, "close");
    return { code, output };
  };
  const configured = await invoke("configure");
  assert.equal(configured.code, 0, configured.output);
  const { code, output } = await invoke("suite");
  const visible =
    configured.output + output + readFileSync(summaryFile, "utf8");
  // Whatever happened, nothing private is visible or left on disk.
  assert.doesNotMatch(
    visible,
    /SECRET|SIGNINTICKET|INVITECODE|CODEpaid|PRIVATEROW|user_fixture|paperpairings:/,
  );
  assert.deepEqual(readdirSync(temp), []);
  const recorded = readFileSync(callsFile, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  await assertStopped(recorded);
  return { root, env, invoke, code, output, visible, recorded };
}

const pushed = ({ recorded }) =>
  recorded.some(({ tool, args }) => tool === "convex" && args[0] === "dev");
const refreshed = ({ recorded }) =>
  recorded.some(({ args }) => args.includes("catalogRefresh:refresh"));
const seeded = ({ recorded }) =>
  recorded.some(({ args }) => args.some((arg) => arg.includes(":create")));

async function assertStopped(recorded) {
  const alive = (pid) => {
    try {
      return process.kill(pid, 0);
    } catch {
      return false;
    }
  };
  for (const { tool, pid } of recorded) {
    if (tool === "expo" || tool === "maestro") {
      for (let tries = 0; alive(pid) && tries < 50; tries++) await sleep(100);
      assert.ok(!alive(pid), `${tool} is still running`);
    }
  }
}

describe("fixture runs", { concurrency: 4 }, () => {
  test("passes the whole suite without exposing a credential", async () => {
    const result = await runFixture("pass");
    const count = suiteFlows().length;
    assert.equal(result.code, 0, result.output);
    assert.match(
      result.visible,
      new RegExp(`${count} of ${count} flows passed`),
    );

    const order = result.recorded.map(({ tool, args }) =>
      tool === "convex" ? args[0] : tool,
    );
    assert.deepEqual(
      [...new Set(order)],
      ["env", "expo", "bundle", "run", "dev", "maestro"],
    );
    for (const { tool, env } of result.recorded) {
      const held = Object.entries(env)
        .filter(([, value]) => value.includes("SECRET"))
        .map(([name]) => name);
      assert.deepEqual(
        held,
        tool === "convex" ? ["CONVEX_DEPLOY_KEY"] : [],
        tool,
      );
    }

    // A second configure must not replace files it did not write.
    const file = path.join(result.root, "apps/native/.env.local");
    const before = readFileSync(file, "utf8");
    assert.doesNotMatch(before, /SECRET/);
    const again = await result.invoke("configure");
    assert.equal(again.code, 1);
    assert.match(again.output, /Refusing to replace/);
    assert.equal(readFileSync(file, "utf8"), before);
  });

  test("runs only the selected flows and skips the card catalog", async () => {
    const result = await runFixture("pass", "01-free.yaml 03-paid.yaml");
    assert.equal(result.code, 0, result.output);
    assert.match(result.visible, /2 of 2 flows passed/);
    assert.ok(!refreshed(result));
  });

  test("keeps waiting when Metro stalls partway through a status reply", async () => {
    const result = await runFixture("slow status", "01-free.yaml");
    assert.equal(result.code, 0, result.output);
    const tools = result.recorded.map(({ tool }) => tool);
    assert.deepEqual(
      tools.slice(tools.indexOf("expo"), tools.indexOf("bundle")),
      ["expo", "status", "status"],
    );
  });

  test("cancelling stops Metro and Maestro and deletes the logs", async () => {
    const result = await runFixture("cancel");
    assert.equal(result.code, 143, result.output);
    assert.match(result.output, /Stopped by SIGTERM/);
  });

  for (const [mode, message, expected] of [
    ["metro", /\| ::error::Unable to resolve module[\s\S]*could not serve/, {}],
    ["manifest", /manifest request returned 500[\s\S]*still running/, {}],
    ["bundle", /\| TypeError: fetch failed[\s\S]*process: SIGKILL/, {}],
    ["issuer", /CLERK_JWT_ISSUER_DOMAIN is not/, {}],
    ["bare issuer", /CLERK_JWT_ISSUER_DOMAIN is not/, {}],
    ["wipe", /Clear the CI deployment: failed/, {}],
    ["push", /Push this revision's Convex functions: failed/, { push: true }],
    [
      "catalog",
      /card catalog could not be refreshed/,
      { push: true, refresh: true },
    ],
    [
      "delayed",
      /card catalog is missing or delayed/,
      { push: true, refresh: true },
    ],
    [
      "seed",
      /Seeding the test users and events failed/,
      { push: true, refresh: true, seed: true },
    ],
    [
      "flow",
      /failed .*03-paid\.yaml {2}at "8 spots left"\n[\s\S]*did not pass/,
      { push: true, refresh: true, seed: true },
    ],
    [
      "verify",
      /backend check after them failed/,
      { push: true, refresh: true, seed: true },
    ],
  ]) {
    test(`fails and says where: ${mode}`, async () => {
      const result = await runFixture(mode);
      assert.equal(result.code, 1, result.output);
      assert.match(result.output, message);
      assert.equal(pushed(result), expected.push ?? false);
      assert.equal(seeded(result), expected.seed ?? false);
      assert.equal(refreshed(result), expected.refresh ?? false);
    });
  }
});
