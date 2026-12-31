import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const profile = "testflight";
const { build } = JSON.parse(readFileSync(join(root, "eas.json"), "utf8"));

/** Reads a build profile's `env`, following `extends` as EAS does. */
function profileEnv(name) {
  const { extends: parent, env } = build[name];
  return { ...(parent && profileEnv(parent)), ...env };
}

const commands = {
  build: ["build", "--profile", profile],
  fingerprint: ["fingerprint:generate", "--build-profile", profile],
  update: [
    "update",
    "--channel",
    build[profile].channel,
    "--environment",
    build[profile].environment,
  ],
  rollback: ["update:rollback"],
};

/**
 * EAS merges its own variables over the local ones, so a local value for
 * anything unset in EAS could ship in an update or change the fingerprint.
 * Drop the app's settings from the shell and ignore `.env` files. Updates
 * don't read `env` from eas.json either, so pass that along.
 *
 * Only an update checks its settings while loading metro.config.js. `eas build`
 * loads that file here too, before the EAS variables are available.
 */
export function easEnv(command, shell) {
  const env = Object.fromEntries(
    Object.entries(shell).filter(
      ([key]) =>
        !/^(EXPO_PUBLIC_|SENTRY_|EAS_BUILD|GOOGLE_SERVICES_FILE$|TESTFLIGHT_UPDATE$)/.test(
          key,
        ),
    ),
  );
  return {
    ...env,
    ...profileEnv(profile),
    EXPO_NO_DOTENV: "1",
    ...(command === "update" && { TESTFLIGHT_UPDATE: "1" }),
  };
}

if (import.meta.main) {
  const [command, ...rest] = process.argv.slice(2);
  if (!Object.hasOwn(commands, command))
    throw Error(`Use one of: ${Object.keys(commands).join(", ")}`);
  const { status, error } = spawnSync(
    "pnpm",
    ["run", "eas", ...commands[command], "--platform", "ios", ...rest],
    { cwd: root, env: easEnv(command, process.env), stdio: "inherit" },
  );
  if (error) throw error;
  process.exitCode = status ?? 1;
}
