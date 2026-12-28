#!/usr/bin/env node
// Runs the native Maestro flows on an iOS simulator or Android emulator.
// Seeds one fresh set of events on the personal dev
// Convex deployment, serves sign-in tickets for the test player and the
// newcomer, and hands both to `maestro test`. Prerequisites and usage:
// apps/native/README.md, "Device E2E (Maestro)".
//
//   pnpm --filter @paper-pairings/native e2e:ios            # every flow
//   pnpm --filter @paper-pairings/native e2e:ios 03-paid.yaml
//
// Secrets stay in this process: CLERK_SECRET_KEY mints tickets here, only
// single-use, five-minute tickets reach Maestro, Maestro and xcrun get an
// environment without credential-named variables, and the Convex CLI keeps
// only its own CONVEX_* ones (scrubbedEnv). Invite
// codes are passed to Maestro as flow variables. This script never prints
// them, but Maestro's own output and saved logs may show the links the
// flows open.
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);

const e2eDir = path.dirname(fileURLToPath(import.meta.url));
const nativeDir = path.resolve(e2eDir, "..");
const repoRoot = path.resolve(nativeDir, "../..");
const backendDir = path.join(repoRoot, "packages/backend");
const flowsDir = path.join(e2eDir, "flows");
const convexBin = path.join(repoRoot, "node_modules/.bin/convex");

// The dev client's own scheme, `exp+<slug>` (app.config.ts slug).
const DEV_CLIENT_SCHEME = "exp+paper-pairings-native";
const PLAYER_EMAIL = "e2e-native-player@example.com";
// A second player who is never registered for anything, so home shows its
// empty state (the scanner's call to action there). The main player can't:
// every run registers them for events that stay upcoming.
const NEWCOMER_EMAIL = "e2e-native-newcomer@example.com";
const DAY = 24 * 60 * 60 * 1000;

function readEnvFile(file) {
  if (!existsSync(file)) {
    return {};
  }
  const values = {};
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (match) {
      values[match[1]] = match[2].replace(/^(['"])(.*)\1$/, "$2");
    }
  }
  return values;
}

// A variable name that reads as a credential: SECRET, TOKEN, PASSWORD or
// CREDENTIAL anywhere in it; KEY as its last segment or a segment of its own
// (DEPLOY_KEY, APIKEY, AWS_ACCESS_KEY_ID — not KEYBOARD); PAT or AUTH as
// its last segment (GH_PAT, NPM_CONFIG__AUTH). Maestro and xcrun get the
// parent's environment without these, and the Convex CLI without all but its
// own CONVEX_* ones (convexEnv below), so a CLERK_SECRET_KEY or deploy key
// exported in the shell stays in this process (scrubbedEnv). A credential
// whose variable name says nothing of it — a connection URL with the
// password inside — is not caught: keep such variables out of the shell
// that runs this.
const CREDENTIAL_NAME =
  /SECRET|TOKEN|PASSWORD|PASSWD|CREDENTIAL|KEY$|(^|_)KEY_|(^|_)(PAT|AUTH)$/i;

// This process's environment minus every variable `drop` names.
function scrubbedEnv(drop) {
  return Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !drop(name)),
  );
}

function fail(message) {
  console.error(`\n✖ ${message}`);
  process.exit(1);
}

// --- Configuration ---------------------------------------------------------

const webEnv = readEnvFile(path.join(repoRoot, "apps/web/.env.local"));
const nativeEnv = readEnvFile(path.join(nativeDir, ".env.local"));
const backendEnv = readEnvFile(path.join(backendDir, ".env.local"));

const clerkSecretKey = process.env.CLERK_SECRET_KEY ?? webEnv.CLERK_SECRET_KEY;
if (!clerkSecretKey?.startsWith("sk_test_")) {
  fail(
    "CLERK_SECRET_KEY (apps/web/.env.local) must be a development-instance key (sk_test_…).",
  );
}

// The deployment comes from packages/backend/.env.local. Every Convex CLI
// call below runs with CONVEX_DEPLOYMENT set to it, and with each variable
// the CLI reads as a deployment selector ahead of CONVEX_DEPLOYMENT (a
// deploy key under either name, Vercel OIDC exchange inputs or a self-hosted
// URL and admin key) set to empty. Convex 1.52 loads .env.local and .env
// before it can exchange a Vercel token for a deploy key. Empty values
// block dotenv from restoring those inputs and count as absent selectors
// (cli/lib/deploymentSelection.js). seed() also refuses, before its
// first write, a deployment whose Clerk issuer is not a development
// instance's. Nothing here reads back which deployment the CLI resolved.
const deployment = backendEnv.CONVEX_DEPLOYMENT?.split("#")[0].trim();
if (!deployment?.startsWith("dev:")) {
  fail(
    "packages/backend/.env.local must set CONVEX_DEPLOYMENT to a dev deployment (dev:…).",
  );
}
// The app must talk to the deployment the runner seeds, or a flow that
// expects "Code not found" passes against the wrong deployment for the wrong
// reason. The deployment's URL is the one the Convex CLI wrote beside the
// selector (VITE_CONVEX_URL in packages/backend/.env.local), falling back
// to the default-region form `<name>.convex.cloud`; Metro inlines
// EXPO_PUBLIC_CONVEX_URL from the shell or apps/native/.env.local, and
// this reads the same two places. A Metro started from a shell that
// exports a different URL is not caught: keep the URL in .env.local only.
function hostOf(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return undefined;
  }
}
const deploymentHost =
  hostOf(backendEnv.VITE_CONVEX_URL ?? "") ??
  `${deployment.slice("dev:".length)}.convex.cloud`;
const appConvexUrl =
  process.env.EXPO_PUBLIC_CONVEX_URL ?? nativeEnv.EXPO_PUBLIC_CONVEX_URL ?? "";
if (hostOf(appConvexUrl) !== deploymentHost) {
  fail(
    `EXPO_PUBLIC_CONVEX_URL (apps/native/.env.local) must point at https://${deploymentHost}, the deployment this run seeds; it is ${appConvexUrl || "unset"}.`,
  );
}
// The CLI keeps its own CONVEX_* variables (an access-token override, say),
// minus the selectors; nothing else that reads as a credential.
const convexEnv = {
  ...scrubbedEnv(
    (name) => CREDENTIAL_NAME.test(name) && !name.startsWith("CONVEX_"),
  ),
  CONVEX_DEPLOYMENT: deployment,
  CONVEX_DEPLOY_KEY: "",
  CONVEX_DEPLOYMENT_TOKEN: "",
  CONVEX_DEPLOY_CONFIG: "",
  VERCEL_OIDC_TOKEN: "",
  CONVEX_SELF_HOSTED_URL: "",
  CONVEX_SELF_HOSTED_ADMIN_KEY: "",
};

// A Clerk development instance issues from *.clerk.accounts.dev; a
// production one from the app's own domain.
function isClerkDevelopmentIssuer(issuer) {
  try {
    const url = new URL(issuer.includes("://") ? issuer : `https://${issuer}`);
    return url.hostname.endsWith(".clerk.accounts.dev");
  } catch {
    return false;
  }
}

// Match Metro's web origin and native checkout switch for the paid flows.
const webOrigin =
  process.env.EXPO_PUBLIC_WEB_ORIGIN ?? nativeEnv.EXPO_PUBLIC_WEB_ORIGIN ?? "";
const nativeCheckout =
  process.env.EXPO_PUBLIC_NATIVE_ENTRY_CHECKOUT ??
  nativeEnv.EXPO_PUBLIC_NATIVE_ENTRY_CHECKOUT;
const metroUrl = (process.env.E2E_METRO_URL ?? "http://127.0.0.1:8081").replace(
  /\/+$/,
  "",
);

function maestroCommand() {
  if (process.env.MAESTRO_BIN) {
    return process.env.MAESTRO_BIN;
  }
  const local = path.join(os.homedir(), ".maestro/bin/maestro");
  return existsSync(local) ? local : "maestro";
}

// Maestro needs Java 17+. Fall back to a JDK unpacked under ~/.maestro/jdk.
function javaHome() {
  if (process.env.JAVA_HOME) {
    return process.env.JAVA_HOME;
  }
  const jdkRoot = path.join(os.homedir(), ".maestro/jdk");
  if (!existsSync(jdkRoot)) {
    return undefined;
  }
  for (const entry of readdirSync(jdkRoot)) {
    const home = path.join(jdkRoot, entry, "Contents/Home");
    if (existsSync(path.join(home, "bin/java"))) {
      return home;
    }
  }
  return undefined;
}

async function bootedSimulator() {
  if (process.env.E2E_DEVICE) {
    return process.env.E2E_DEVICE;
  }
  const { stdout } = await run(
    "xcrun",
    ["simctl", "list", "devices", "booted", "-j"],
    { env: scrubbedEnv((name) => CREDENTIAL_NAME.test(name)) },
  );
  const booted = Object.values(JSON.parse(stdout).devices)
    .flat()
    .find((device) => device.state === "Booted");
  if (!booted) {
    fail(
      "No booted iOS simulator. Boot one (xcrun simctl boot <udid>) with the dev client installed.",
    );
  }
  return booted.udid;
}

// --- Clerk -----------------------------------------------------------------

async function clerk(method, pathname, body) {
  const response = await fetch(`https://api.clerk.com/v1${pathname}`, {
    method,
    headers: {
      Authorization: `Bearer ${clerkSecretKey}`,
      "Content-Type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    throw new Error(
      `Clerk ${method} ${pathname} answered ${response.status}: ${await response.text()}`,
    );
  }
  return await response.json();
}

async function findOrCreateUser(email, lastName) {
  const found = await clerk(
    "GET",
    `/users?email_address=${encodeURIComponent(email)}`,
  );
  if (found.length > 0) {
    return found[0];
  }
  return await clerk("POST", "/users", {
    email_address: [email],
    first_name: "E2E",
    last_name: lastName,
    skip_password_requirement: true,
  });
}

// One fresh ticket per request, for the flows' sign-in subflow
// (flows/subflows/mint-ticket.js): `/<secret>/ticket` for the player,
// `/<secret>/ticket/newcomer` for the newcomer. Bound to loopback; Maestro's
// script engine runs on this machine, not in the simulator. The paths carry
// a per-run secret, and only a request addressed to this listener by its
// loopback host is answered, so neither another local process guessing the
// port nor a page reaching it through a rebound DNS name gets a ticket.
async function startTicketServer(userIds) {
  const secret = randomBytes(16).toString("hex");
  const paths = {
    [`/${secret}/ticket`]: userIds.player,
    [`/${secret}/ticket/newcomer`]: userIds.newcomer,
  };
  // The host a request must name, fixed once the listener has its port.
  let expectedHost;
  const server = http.createServer((request, response) => {
    const userId =
      request.method === "POST" && request.headers.host === expectedHost
        ? paths[request.url]
        : undefined;
    if (!userId) {
      response.writeHead(404).end();
      return;
    }
    clerk("POST", "/sign_in_tokens", {
      user_id: userId,
      expires_in_seconds: 300,
    }).then(
      ({ token }) => {
        response.writeHead(200, { "Content-Type": "application/json" });
        response.end(JSON.stringify({ ticket: token }));
      },
      (error) => {
        console.error(`Ticket mint failed: ${error.message}`);
        response.writeHead(502).end();
      },
    );
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  expectedHost = `127.0.0.1:${server.address().port}`;
  return { server, secret };
}

// --- Convex ----------------------------------------------------------------

async function convex(functionName, args, identity) {
  const { stdout } = await run(
    convexBin,
    [
      "run",
      "--typecheck",
      "disable",
      "--codegen",
      "disable",
      ...(identity ? ["--identity", JSON.stringify(identity)] : []),
      functionName,
      JSON.stringify(args),
    ],
    { cwd: backendDir, env: convexEnv, maxBuffer: 16 * 1024 * 1024 },
  );
  const output = stdout.trim();
  return output === "" ? null : JSON.parse(output);
}

async function convexInlineQuery(source) {
  const { stdout } = await run(
    convexBin,
    [
      "run",
      "--typecheck",
      "disable",
      "--codegen",
      "disable",
      "--inline-query",
      source,
    ],
    { cwd: backendDir, env: convexEnv, maxBuffer: 16 * 1024 * 1024 },
  );
  return JSON.parse(stdout.trim());
}

// Runs the task factories at most `limit` at a time.
async function inParallel(tasks, limit = 6) {
  const results = new Array(tasks.length);
  let next = 0;
  const workers = Array.from({ length: limit }, async () => {
    while (next < tasks.length) {
      const index = next++;
      results[index] = await tasks[index]();
    }
  });
  await Promise.all(workers);
  return results;
}

// Seeds one run's events under a fresh organizer and organization, through
// the public mutations, except the payouts-ready Stripe stand-in paid
// events need (devSeed.ts). Keep the IDs for post-flow checks.
async function seed(player, newcomer) {
  const issuer = (
    await run(convexBin, ["env", "get", "CLERK_JWT_ISSUER_DOMAIN"], {
      cwd: backendDir,
      env: convexEnv,
    })
  ).stdout.trim();
  // Checked before anything is written: a deployment that trusts a
  // production Clerk instance is not one to seed test events into.
  if (!isClerkDevelopmentIssuer(issuer)) {
    fail(
      `Deployment ${deployment} has CLERK_JWT_ISSUER_DOMAIN "${issuer}", not a Clerk development instance (*.clerk.accounts.dev). Refusing to seed it.`,
    );
  }
  const runId = randomBytes(4).toString("hex");
  const organizerIssuer = "https://e2e-native.invalid";
  const organizer = {
    subject: `organizer-${runId}`,
    issuer: organizerIssuer,
    tokenIdentifier: `${organizerIssuer}|organizer-${runId}`,
    email: `e2e-native-organizer-${runId}@example.test`,
    name: "E2E Native Organizer",
  };
  // The identity the app's Clerk session carries into Convex.
  const clerkIdentity = (user, email, name) => ({
    subject: user.id,
    issuer,
    tokenIdentifier: `${issuer}|${user.id}`,
    email,
    emailVerified: true,
    name,
  });
  const playerIdentity = clerkIdentity(
    player,
    PLAYER_EMAIL,
    "E2E Native Player",
  );
  const asOrganizer = (fn, args) => convex(fn, args, organizer);
  const asPlayer = (fn, args) => convex(fn, args, playerIdentity);

  // Finish account setup so it does not cover the screens the flows drive.
  for (const [user, email, lastName] of [
    [player, PLAYER_EMAIL, "Native Player"],
    [newcomer, NEWCOMER_EMAIL, "Native Newcomer"],
  ]) {
    const suffix = createHash("sha256").update(user.id).digest("hex");
    await convex(
      "users:savePlayerNames",
      {
        username: `e2e-${suffix.slice(0, 12)}`,
        firstName: "E2E",
        lastName,
        listedAs: "realName",
      },
      clerkIdentity(user, email, `E2E ${lastName}`),
    );
  }

  const { organizationId } = await asOrganizer(
    "organizations:createOrganizerOrganization",
    { name: `E2E Native Join ${runId}` },
  );
  await convex("devSeed:markOrganizationPayoutsReady", { organizationId });

  const startDate =
    Math.ceil((Date.now() + 14 * DAY) / (60 * 60 * 1000)) * 60 * 60 * 1000;
  const conventionStart = startDate + 14 * DAY;
  const phases = [{ phaseOrder: 1, phaseRoundMode: "dynamic" }];

  // Applies setup, visibility, and publication to a created tournament.
  async function configure(tournamentId, options) {
    const setup = {};
    if (options.decks) setup.decklistRequired = true;
    if (options.approval) setup.registrationRequiresApproval = true;
    if (options.feeCents) setup.entryFeeCents = options.feeCents;
    if (Object.keys(setup).length > 0) {
      await asOrganizer("tournaments/lifecycle:updateTournamentSetup", {
        tournamentId,
        ...setup,
      });
    }
    // Private before publication, so the event is never public.
    if (options.visibility && options.visibility !== "public") {
      await asOrganizer("tournaments/lifecycle:updateTournamentVisibility", {
        tournamentId,
        visibility: options.visibility,
      });
    }
    if (options.publish !== false) {
      await asOrganizer("tournaments/lifecycle:publishTournament", {
        tournamentId,
      });
    }
    return tournamentId;
  }

  async function event(name, options = {}) {
    const tournamentId = await asOrganizer(
      "tournaments/lifecycle:createTournamentWithPhases",
      {
        organizationId,
        name,
        startDate,
        playerCapacity: options.capacity ?? 8,
        format: options.format ?? "modern",
        phases,
      },
    );
    return await configure(tournamentId, options);
  }

  const fill = async (tournamentId, count) => {
    for (let n = 1; n <= count; n++) {
      await asOrganizer("tournaments/registrations:addGuest", {
        tournamentId,
        displayName: `E2E Guest ${n}`,
      });
    }
  };

  const ids = {};
  const invites = {};
  await inParallel([
    async () =>
      (ids.deck = await event("E2E Deck Event", {
        decks: true,
        format: "standard",
      })),
    async () => {
      const tournamentId = await event("E2E Held Round");
      ids.held = tournamentId;
      await asOrganizer("tournaments/lifecycle:updatePairingsAutoPublish", {
        tournamentId,
        autoPublishPairings: false,
      });
      await asPlayer("tournaments/registrations:registerSelf", {
        tournamentId,
      });
      await fill(tournamentId, 3);
      await asOrganizer("tournaments/rounds:startTournament", { tournamentId });
    },
    async () => (ids.free = await event("E2E Free Event")),
    async () =>
      (ids.approval = await event("E2E Approval Event", { approval: true })),
    async () => (ids.paid = await event("E2E Paid Event", { feeCents: 1500 })),
    async () =>
      (ids.paidApproval = await event("E2E Paid Approval Event", {
        feeCents: 1500,
        approval: true,
      })),
    async () =>
      (ids.unlisted = await event("E2E Unlisted Event", {
        visibility: "unlisted",
      })),
    async () => {
      ids.wentPrivate = await event("E2E Went Private Event");
      await asOrganizer("tournaments/lifecycle:updateTournamentVisibility", {
        tournamentId: ids.wentPrivate,
        visibility: "private",
      });
    },
    // Both flows register the same player. Each needs a fresh private seat.
    ...[
      ["private", "E2E Private Event"],
      ["scanPrivate", "E2E Scan Private Event"],
    ].map(([key, name]) => async () => {
      ids[key] = await event(name, { visibility: "private" });
      invites[key] = await asOrganizer("tournaments/invites:createInviteLink", {
        tournamentId: ids[key],
      });
    }),
    async () => {
      const tournamentId = await event("E2E Rotated Invite Event", {
        visibility: "private",
      });
      invites.rotatedOld = await asOrganizer(
        "tournaments/invites:createInviteLink",
        { tournamentId },
      );
      invites.rotatedNew = await asOrganizer(
        "tournaments/invites:regenerateInviteLink",
        { tournamentId },
      );
    },
    async () => {
      const tournamentId = await event("E2E Disabled Invite Event", {
        visibility: "private",
      });
      invites.disabled = await asOrganizer(
        "tournaments/invites:createInviteLink",
        { tournamentId },
      );
      await asOrganizer("tournaments/invites:disableInviteLink", {
        tournamentId,
      });
    },
    async () => {
      ids.setup = await event("E2E Setup Event", { publish: false });
      invites.setup = await asOrganizer(
        "tournaments/invites:createInviteLink",
        { tournamentId: ids.setup },
      );
    },
    async () => {
      ids.full = await event("E2E Full Event", { capacity: 2 });
      await fill(ids.full, 2);
    },
    async () => {
      ids.approvalFull = await event("E2E Approval Full Event", {
        capacity: 2,
        approval: true,
      });
      await fill(ids.approvalFull, 2);
    },
    async () => {
      ids.registered = await event("E2E Registered Event");
      await asPlayer("tournaments/registrations:registerSelf", {
        tournamentId: ids.registered,
      });
    },
    // A paid child event the convention's free pass includes, and a player
    // holding that pass: the badge comps the entry fee.
    async () => {
      const conventionId = await asOrganizer(
        "conventions/lifecycle:createConvention",
        {
          organizationId,
          name: "E2E Comp Convention",
          startDate: conventionStart,
          endDate: conventionStart + 2 * DAY,
          playerCapacity: 50,
        },
      );
      ids.comped = await asOrganizer(
        "conventions/events:createTournamentForConvention",
        {
          conventionId,
          name: "E2E Comped Event",
          startDate: conventionStart + 2 * 60 * 60 * 1000,
          playerCapacity: 8,
          format: "modern",
          phases,
        },
      );
      await configure(ids.comped, { feeCents: 1500 });
      const [pass] = await asOrganizer(
        "conventions/ticketTypes:listTicketTypesForOrganizer",
        { conventionId, now: Date.now() },
      );
      await asOrganizer("conventions/ticketTypes:updateTicketType", {
        ticketTypeId: pass._id,
        name: pass.name,
        priceCents: 0,
        includedTournamentIds: [ids.comped],
      });
      await asOrganizer("conventions/lifecycle:publishConvention", {
        conventionId,
      });
      await asPlayer("conventions/registrations:registerSelfForConvention", {
        conventionId,
        ticketTypeId: pass._id,
      });
    },
    // A child event of a convention that requires a badge, which the player
    // does not hold.
    async () => {
      const conventionId = await asOrganizer(
        "conventions/lifecycle:createConvention",
        {
          organizationId,
          name: "E2E Badge Convention",
          startDate: conventionStart,
          endDate: conventionStart + 2 * DAY,
          playerCapacity: 50,
        },
      );
      await asOrganizer("conventions/lifecycle:updateConventionSetup", {
        conventionId,
        badgeRequiredForChildEvents: true,
      });
      ids.gated = await asOrganizer(
        "conventions/events:createTournamentForConvention",
        {
          conventionId,
          name: "E2E Gated Event",
          startDate: conventionStart + 2 * 60 * 60 * 1000,
          playerCapacity: 8,
          format: "modern",
          phases,
        },
      );
      await configure(ids.gated, {});
      await asOrganizer("conventions/lifecycle:publishConvention", {
        conventionId,
      });
    },
  ]);

  const codes = await convexInlineQuery(
    `const ids = ${JSON.stringify(ids)};
     const codes = {};
     for (const [key, id] of Object.entries(ids)) {
       codes[key] = (await ctx.db.get(id)).publicCode;
     }
     return codes;`,
  );

  console.log(`Seeded run ${runId} (organization "E2E Native Join ${runId}").`);

  const env = {
    CODE_DECK: codes.deck,
    CODE_HELD: codes.held,
    CODE_FREE: codes.free,
    CODE_FREE_TYPED: codes.free.toLowerCase(),
    CODE_APPROVAL: codes.approval,
    CODE_PAID: codes.paid,
    CODE_PAID_APPROVAL: codes.paidApproval,
    CODE_COMPED: codes.comped,
    CODE_GATED: codes.gated,
    CODE_UNLISTED: codes.unlisted,
    CODE_WENT_PRIVATE: codes.wentPrivate,
    CODE_PRIVATE: codes.private,
    INVITE_PRIVATE: invites.private,
    CODE_SCAN_PRIVATE: codes.scanPrivate,
    INVITE_SCAN_PRIVATE: invites.scanPrivate,
    INVITE_ROTATED_OLD: invites.rotatedOld,
    INVITE_ROTATED_NEW: invites.rotatedNew,
    INVITE_DISABLED: invites.disabled,
    CODE_SETUP: codes.setup,
    INVITE_SETUP: invites.setup,
    CODE_FULL: codes.full,
    CODE_APPROVAL_FULL: codes.approvalFull,
    CODE_REGISTERED: codes.registered,
  };
  // Check the exact run and player, even when old events have the same title.
  async function verifyPrivateSeat(key) {
    const seat = await asPlayer("tournaments/registrations:getMyRegistration", {
      tournamentId: ids[key],
    });
    assert.equal(seat?.entryStatus, "confirmed");
    assert.equal(seat?.participationStatus, "active");
    const code = codes[key];
    const resolve = "tournaments/invites:resolveJoinCode";
    assert.ok(
      (await asPlayer(resolve, { code }))?.publicCode === code,
      `${key}: expected Public Code access after registration`,
    );
    assert.ok(
      (await convex(resolve, { code })) === null,
      `${key}: expected anonymous lookup to stay hidden`,
    );
    console.log(
      `${key}: active confirmed seat, player admitted, anonymous access denied.`,
    );
  }
  // A synthetic return must leave the fresh paid event untouched. Require
  // a successful read for this player and event before testing for absence.
  async function verifyNoPayment() {
    const payment = await asPlayer("payments/queries:getMyEntryPayment", {
      publicCode: codes.paid,
      expectedSubject: player.id,
    });
    assert.ok(payment, "Could not read the paid event for the test player");
    assert.ok(payment.tournamentId === ids.paid, "Unexpected paid event");
    assert.ok(payment.confirmed === false, "Expected no confirmed seat");
    assert.ok(payment.order === null, "Expected no payment order");
    const registration = await asPlayer(
      "tournaments/registrations:getMyRegistration",
      {
        tournamentId: ids.paid,
      },
    );
    assert.ok(registration === null, "Expected no paid event registration");
    console.log("Paid event has no registration or order for the test player.");
  }
  return { env, deckId: ids.deck, verifyPrivateSeat, verifyNoPayment };
}

// A save can succeed with an unverified list. Check both acceptance
// verdicts in the audit log because resubmission replaces the first list.
async function verifyDeckSubmissions(deckId) {
  const submissions = await convexInlineQuery(`
    const rows = await ctx.db.query("tournamentAuditEvents")
      .withIndex("by_tournamentId", q => q.eq("tournamentId", ${JSON.stringify(deckId)}))
      .filter(q => q.eq(q.field("event.type"), "decklist_submitted"))
      .take(3);
    return rows.map(({ actorRole, event }) => ({
      actorRole, ...event.verdict, isUpdate: event.isUpdate,
      main: event.maindeckCardCount, side: event.sideboardCardCount,
    }));`);
  assert.equal(
    submissions.length,
    2,
    "22-deck expected exactly two submissions",
  );
  for (const [index, { dataVersion, ...submission }] of submissions.entries()) {
    assert.deepEqual(submission, {
      actorRole: "player",
      revision: index + 1,
      format: "standard",
      enforceDecklistLegality: true,
      status: "legal",
      isUpdate: index === 1,
      main: 60,
      side: index === 0 ? 1 : 0,
    });
    assert.match(dataVersion, /^scryfall-/);
  }
  console.log(
    "22-deck: both Standard revisions passed automatic legality checks with enforcement on.",
  );
}

// --- Main ------------------------------------------------------------------

async function main() {
  const flowArgs = process.argv.slice(2);
  const flows =
    flowArgs.length === 0
      ? [flowsDir]
      : flowArgs.map((flow) =>
          path.isAbsolute(flow) || existsSync(flow)
            ? path.resolve(flow)
            : path.join(flowsDir, flow),
        );

  const metro = await fetch(`${metroUrl}/status`).then(
    (response) => response.text(),
    () => "",
  );
  if (!metro.includes("packager-status:running")) {
    fail(
      `Metro is not running at ${metroUrl}. Start it with \`pnpm dev:native\` first.`,
    );
  }
  const device = await bootedSimulator();

  console.log(`Seeding Convex deployment ${deployment}…`);
  const player = await findOrCreateUser(PLAYER_EMAIL, "Native Player");
  const newcomer = await findOrCreateUser(NEWCOMER_EMAIL, "Native Newcomer");
  const { env, deckId, verifyPrivateSeat, verifyNoPayment } = await seed(
    player,
    newcomer,
  );
  const { server: ticketServer, secret: ticketSecret } =
    await startTicketServer({
      player: player.id,
      newcomer: newcomer.id,
    });
  const { port } = ticketServer.address();

  const maestroEnv = {
    ...env,
    TICKET_URL: `http://127.0.0.1:${port}/${ticketSecret}/ticket`,
    NEWCOMER_TICKET_URL: `http://127.0.0.1:${port}/${ticketSecret}/ticket/newcomer`,
    // The camera permission every launch sets (flows/subflows/launch.yaml);
    // the scanner's permission flow overrides it.
    CAMERA_PERMISSION: "allow",
    WEB_ORIGIN: webOrigin.replace(/\/+$/, ""),
    NATIVE_CHECKOUT: nativeCheckout === "sandbox" ? "sandbox" : "off",
    METRO_URL: metroUrl,
    DEV_CLIENT_URL: `${DEV_CLIENT_SCHEME}://expo-development-client/?url=${encodeURIComponent(metroUrl)}`,
  };

  console.log(
    `Running Maestro on ${device} (web origin ${maestroEnv.WEB_ORIGIN ? "set" : "unset"}, native checkout ${maestroEnv.NATIVE_CHECKOUT})…`,
  );
  const java = javaHome();
  // A signal to this process alone (a wrapper or CI step killing the
  // runner's pid, not the terminal's whole foreground group) would otherwise
  // leave Maestro driving the simulator against a ticket server that has
  // gone: pass it on, then exit with the status a death by that signal
  // reports (128 + its number). A terminal's Ctrl-C reaches both processes
  // already; the second SIGINT lands on a JVM that is shutting down.
  let maestro;
  const stop = (signal) => {
    maestro?.kill(signal);
    ticketServer.close();
    process.exit(128 + os.constants.signals[signal]);
  };
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.on(signal, () => stop(signal));
  }
  const exitCode = await new Promise((resolve) => {
    maestro = spawn(
      maestroCommand(),
      [
        "--device",
        device,
        "test",
        ...Object.entries(maestroEnv).flatMap(([key, value]) => [
          "-e",
          `${key}=${value}`,
        ]),
        ...flows,
      ],
      {
        stdio: "inherit",
        // Maestro needs none of the shell's credentials or Convex settings:
        // its flows get only the -e values above.
        env: {
          ...scrubbedEnv(
            (name) => CREDENTIAL_NAME.test(name) || name.startsWith("CONVEX_"),
          ),
          ...(java ? { JAVA_HOME: java } : {}),
          MAESTRO_CLI_NO_ANALYTICS: "1",
          MAESTRO_CLI_ANALYSIS_NOTIFICATION_DISABLED: "true",
        },
      },
    );
    maestro.on("exit", (code) => resolve(code ?? 1));
    maestro.on("error", (error) => {
      console.error(`Could not start Maestro: ${error.message}`);
      resolve(1);
    });
  });
  ticketServer.close();
  if (exitCode === 0) {
    const ran = (file) =>
      flows.includes(flowsDir) || flows.includes(path.join(flowsDir, file));
    if (
      ["03-paid.yaml", "24-scan-paid.yaml", "25-payment-return.yaml"].some(ran)
    )
      await verifyNoPayment();
    if (ran("10-private-invite.yaml")) await verifyPrivateSeat("private");
    if (ran("21-scan-typed.yaml")) await verifyPrivateSeat("scanPrivate");
    if (ran("22-deck.yaml")) await verifyDeckSubmissions(deckId);
  }
  process.exit(exitCode);
}

await main().catch((error) => fail(error.stack ?? String(error)));
