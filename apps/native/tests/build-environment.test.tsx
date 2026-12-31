// @vitest-environment node
import { spawnSync } from "node:child_process";
import { getConfig } from "expo/config";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { easEnv } from "../scripts/testflight.mjs";

const releaseProject = "43e71991-4229-4a69-8227-a40aa008bccb";
const projectId = "9b49c639-e1dc-4743-b98d-ac5ab060cb25";
const clerkKey = `pk_test_${Buffer.from("example.clerk.accounts.dev$").toString("base64")}`;
const resolveConfig = () => getConfig(process.cwd()).exp;

// Expo caches the config module, so values it reads while loading need a
// new process for each environment.
function configIn(env: Record<string, string | undefined>) {
  const { stdout, stderr } = spawnSync(
    process.execPath,
    [
      "-e",
      "const { exp } = require('expo/config').getConfig(process.cwd()); console.log('\\n' + JSON.stringify(exp))",
    ],
    {
      env: { ...env, PATH: process.env.PATH, NODE_ENV: "production" },
      encoding: "utf8",
    },
  );
  const json = stdout.split("\n").findLast((line) => line.startsWith("{"));
  if (!json) throw Error(stderr);
  return JSON.parse(json);
}

beforeEach(() => {
  vi.stubEnv("EXPO_NO_DOTENV", "1");
  vi.stubEnv("EAS_BUILD_PROFILE", "testflight");
  vi.stubEnv("EAS_BUILD_PROJECT_ID", projectId);
  vi.stubEnv("EXPO_PUBLIC_EAS_PROJECT_ID", undefined);
  vi.stubEnv("EXPO_PUBLIC_CONVEX_URL", "https://beta.convex.cloud");
  vi.stubEnv("EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY", clerkKey);
  vi.stubEnv("SENTRY_PROJECT", undefined);
});
afterEach(() => vi.unstubAllEnvs());

test("TestFlight embeds the selected project and rejects a conflicting push project", () => {
  expect(resolveConfig().extra?.eas.projectId).toBe(projectId);
  vi.stubEnv("EXPO_PUBLIC_EAS_PROJECT_ID", "different-project");
  expect(resolveConfig).toThrow(/EXPO_PUBLIC_EAS_PROJECT_ID/);
});

test("standalone builds reject missing or invalid settings before compilation", () => {
  for (const key of ["", "pk_test_example", clerkKey.replace("pk", "sk")]) {
    vi.stubEnv("EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY", key);
    expect(resolveConfig).toThrow(/EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY/);
  }
  for (const origin of [
    undefined,
    "http://localhost:3000",
    "https://beta.convex.cloud/",
  ]) {
    vi.stubEnv("EXPO_PUBLIC_CONVEX_URL", origin);
    expect(resolveConfig).toThrow(/EXPO_PUBLIC_CONVEX_URL/);
  }
});

test("an over-the-air update resolves the same native config as its build", () => {
  const remote = {
    EXPO_PUBLIC_CONVEX_URL: "https://beta.convex.cloud",
    EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY: clerkKey,
  };
  const worker = {
    ...remote,
    EAS_BUILD_PROFILE: "testflight",
    EAS_BUILD_PROJECT_ID: releaseProject,
    EXPO_PUBLIC_PUSH_ENVIRONMENT: "production",
    SENTRY_AUTH_TOKEN: "worker-only-secret",
  };
  const build = configIn(worker);
  expect(build.updates.url).toBe(`https://u.expo.dev/${releaseProject}`);
  expect(build.plugins).toContainEqual([
    "@sentry/react-native",
    { disableAutoUpload: true },
  ]);

  // `eas update` runs on a developer's machine, outside the worker.
  const update = easEnv("update", {
    EAS_BUILD_PROFILE: "development",
    EXPO_PUBLIC_EAS_PROJECT_ID: projectId,
    EXPO_PUBLIC_PUSH_ENVIRONMENT: "development",
    SENTRY_PROJECT: "local",
  });
  expect(configIn({ ...update, ...remote })).toEqual(build);

  // Turning Sentry on in EAS reaches both.
  const sentry = { SENTRY_PROJECT: "paper-pairings" };
  const reporting = configIn({ ...worker, ...sentry });
  expect(reporting.plugins).toContainEqual([
    "@sentry/react-native",
    { disableAutoUpload: false },
  ]);
  expect(configIn({ ...update, ...remote, ...sentry })).toEqual(reporting);
}, 30_000);

test("EAS commands drop local settings and keep the login", () => {
  const shell = {
    PATH: "/bin",
    EXPO_TOKEN: "login",
    EXPO_PUBLIC_WEB_ORIGIN: "http://localhost:3000",
    EXPO_PUBLIC_NATIVE_ENTRY_CHECKOUT: "sandbox",
    SENTRY_AUTH_TOKEN: "local",
  };
  const clean = { PATH: "/bin", EXPO_TOKEN: "login", EXPO_NO_DOTENV: "1" };
  expect(easEnv("build", shell)).toEqual(clean);
  expect(easEnv("update", shell)).toEqual({
    ...clean,
    EXPO_PUBLIC_PUSH_ENVIRONMENT: "production",
    TESTFLIGHT_UPDATE: "1",
  });
});

test("an update with missing settings stops at bundling", () => {
  const load = (env: Record<string, string>) =>
    spawnSync(process.execPath, ["-e", "require('./metro.config.js')"], {
      env: { ...process.env, TESTFLIGHT_UPDATE: "1", ...env },
      encoding: "utf8",
    });
  expect(load({}).stderr).toBe("");
  const missing = load({ EXPO_PUBLIC_CONVEX_URL: "" });
  expect(missing.status).not.toBe(0);
  expect(missing.stderr).toContain("EXPO_PUBLIC_CONVEX_URL");
}, 30_000);
