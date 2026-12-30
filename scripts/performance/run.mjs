import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  checkBroadcast,
  checkNative,
  checkShell,
  checkWeb,
} from "./budgets.mjs";

const target = process.argv[2];
if (!["web", "broadcast", "native"].includes(target))
  throw new Error("Expected web, broadcast or native");
const root = join(import.meta.dirname, "../..");

// Ignore local app configuration both during compilation and at SSR runtime.
// The dummy Clerk hostname is clerk.invalid. Production format avoids the
// development browser handshake redirect for anonymous requests.
for (const key of Object.keys(process.env)) {
  if (/^(VITE_|CLERK_|CONVEX_|SENTRY_|EXPO_|GOOGLE_SERVICES_FILE$)/.test(key))
    delete process.env[key];
}
delete process.env.NODE_ENV;
delete process.env.BABEL_ENV;
const prefix = target === "native" ? "EXPO_PUBLIC" : "VITE";
Object.assign(process.env, {
  PP_BUNDLE_CHECK: "1",
  CI: "true",
  EXPO_OFFLINE: "1",
  EXPO_NO_DOTENV: "1",
  EXPO_NO_TELEMETRY: "1",
  SENTRY_DISABLE_AUTO_UPLOAD: "true",
  CLERK_TELEMETRY_DISABLED: "true",
  [`${prefix}_CONVEX_URL`]: "http://127.0.0.1:3210",
  [`${prefix}_CLERK_PUBLISHABLE_KEY`]: "pk_live_Y2xlcmsuaW52YWxpZCQ",
});

if (target === "native") {
  // Metro can reuse a transform that inlined a different EXPO_PUBLIC_*
  // value. Keep its caches separate from other builds and running apps.
  const temp = mkdtempSync(join(tmpdir(), "pp-metro-"));
  try {
    execFileSync("pnpm", ["run", "build:native"], {
      cwd: root,
      stdio: "inherit",
      env: { ...process.env, TMPDIR: temp },
    });
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
  checkNative(join(root, "apps/native/dist"), [
    process.env.EXPO_PUBLIC_CONVEX_URL,
    process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY,
  ]);
} else if (target === "broadcast") {
  execFileSync("pnpm", ["run", "build:broadcast"], {
    cwd: root,
    stdio: "inherit",
  });
  checkBroadcast(join(root, "apps/broadcast/dist"));
  execFileSync(process.execPath, ["check-layout.mjs"], {
    cwd: join(root, "apps/broadcast"),
    stdio: "inherit",
  });
} else {
  execFileSync("pnpm", ["run", "build:web"], { cwd: root, stdio: "inherit" });
  const routes = checkWeb(join(root, "apps/web/dist/client"));
  process.env.NODE_ENV = "production";
  process.env.CLERK_SECRET_KEY = "sk_test_placeholder";
  globalThis.fetch = async () => {
    throw new Error("Unexpected fetch in offline SSR");
  };
  await smokeTest(routes);
}

async function smokeTest(routes) {
  const start = performance.now();
  const { default: server } =
    await import("../../apps/web/dist/server/server.js");
  console.log(
    `SSR module import ${(performance.now() - start).toFixed(1)} ms (timings informational)`,
  );
  for (const route of routes) {
    const { path, htmlLimit } = route;
    const times = [];
    let maxBytes = 0;
    for (let i = 0; i < 6; i++) {
      const request = new Request("http://localhost:3000" + path, {
        headers: { accept: "text/html" },
      });
      const before = performance.now();
      const response = await server.fetch(request);
      const html = await response.text();
      times.push(performance.now() - before);
      maxBytes = Math.max(maxBytes, checkShell(route, response.status, html));
    }
    const first = times.shift();
    times.sort((a, b) => a - b);
    console.log(
      `SSR ${path} HTML bytes ${maxBytes}/${htmlLimit}, first ${first.toFixed(1)} ms, warm median ${times[2].toFixed(1)} ms`,
    );
  }
}
