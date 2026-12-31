// @vitest-environment node
import { getConfig } from "expo/config";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const projectId = "9b49c639-e1dc-4743-b98d-ac5ab060cb25";
const resolveConfig = () => getConfig(process.cwd()).exp;

beforeEach(() => {
  vi.stubEnv("EXPO_NO_DOTENV", "1");
  vi.stubEnv("EAS_BUILD_PROFILE", "testflight");
  vi.stubEnv("EAS_BUILD_PROJECT_ID", projectId);
  vi.stubEnv("EXPO_PUBLIC_EAS_PROJECT_ID", undefined);
  vi.stubEnv("EXPO_PUBLIC_CONVEX_URL", "https://beta.convex.cloud");
  vi.stubEnv("EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY", "pk_test_example");
});
afterEach(() => vi.unstubAllEnvs());

test("TestFlight embeds the selected project and rejects a conflicting push project", () => {
  expect(resolveConfig().extra?.eas.projectId).toBe(projectId);
  vi.stubEnv("EXPO_PUBLIC_EAS_PROJECT_ID", "different-project");
  expect(resolveConfig).toThrow(/EXPO_PUBLIC_EAS_PROJECT_ID/);
});

test("standalone builds reject missing or invalid settings before compilation", () => {
  vi.stubEnv("EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY", "");
  expect(resolveConfig).toThrow(/EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY/);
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
  vi.stubEnv("EAS_BUILD_PROJECT_ID", "43e71991-4229-4a69-8227-a40aa008bccb");
  vi.stubEnv("EXPO_PUBLIC_PUSH_ENVIRONMENT", "production");
  vi.stubEnv("SENTRY_AUTH_TOKEN", "worker-only-secret");
  const build = resolveConfig();
  expect(build.updates?.url).toBe(
    "https://u.expo.dev/43e71991-4229-4a69-8227-a40aa008bccb",
  );
  // `eas update` runs outside the worker and cannot read EAS secrets.
  vi.stubEnv("EAS_BUILD_PROFILE", undefined);
  vi.stubEnv("EAS_BUILD_PROJECT_ID", undefined);
  vi.stubEnv("SENTRY_AUTH_TOKEN", undefined);
  expect(resolveConfig()).toEqual(build);
});

test("local project selection works before the build environment is available", () => {
  vi.stubEnv("EAS_BUILD_PROFILE", undefined);
  vi.stubEnv("EAS_BUILD_PROJECT_ID", undefined);
  vi.stubEnv("EXPO_PUBLIC_CONVEX_URL", undefined);
  expect(resolveConfig()).toMatchObject({
    owner: "raegash",
    extra: { eas: { projectId: "43e71991-4229-4a69-8227-a40aa008bccb" } },
  });
  vi.stubEnv("EXPO_PUBLIC_EAS_PROJECT_ID", projectId);
  expect(resolveConfig().extra?.eas.projectId).toBe(projectId);
  expect(resolveConfig().owner).toBeUndefined();
});
