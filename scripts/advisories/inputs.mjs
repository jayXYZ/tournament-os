import { execFile, spawnSync } from "node:child_process";
import { hash } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

// pnpm scripts expose the already running CLI. Reuse it outside the workspace
// so an isolated HOME cannot cause a Corepack bootstrap.
const cli = process.env.npm_execpath;
const [command, ...prefix] =
  cli && /[/\\]pnpm\.[cm]?js$/.test(cli) ? [process.execPath, cli] : ["pnpm"];

// Reviewed public package names plus exact prereleases and build metadata.
// Stable version changes do not require a new review.
const publicInputs = [
  "7200aad6199f88b8f77ef37a669f059f4d10a7f30d868787acff3df520c29f6c", // 43f92ad6
  "635dfad2fb4abda9993c147a745e1da57d8d8096823291baad9bde771d45a0c1", // 2c83c9b9 (Vite)
];

export function fingerprint(request) {
  if (
    !request ||
    typeof request !== "object" ||
    Array.isArray(request) ||
    !Object.keys(request).length
  )
    throw new Error("Missing pnpm bulk request.");
  const inputs = Object.entries(request).map(([name, versions]) => {
    if (
      !Array.isArray(versions) ||
      !versions.length ||
      !versions.every((v) => typeof v === "string")
    )
      throw new Error("Invalid pnpm bulk request.");
    return JSON.stringify([
      name,
      ...versions.filter((v) => !/^\d+\.\d+\.\d+$/.test(v)).sort(),
    ]);
  });
  return hash("sha256", inputs.sort().join("\n"));
}

// Let the pinned pnpm resolve aliases, workspace links and peer variants.
// Capture its actual request on loopback without contacting a registry.
async function inspect(args, options) {
  let body;
  let unexpected = false;
  const server = createServer((req, res) => {
    if (
      body !== undefined ||
      req.headers.authorization !== undefined ||
      req.headers.cookie !== undefined ||
      req.headers["content-encoding"] !== undefined ||
      req.method !== "POST" ||
      req.url !== "/-/npm/v1/security/advisories/bulk"
    ) {
      unexpected = true;
      res.writeHead(400).end();
      return;
    }
    body = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => {
      body += chunk;
    });
    req.on("end", () => res.end("{}"));
  });
  server.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const registry =
      "--registry=http://127.0.0.1:" + server.address().port + "/";
    await promisify(execFile)(command, [...prefix, ...args, registry], options);
    if (unexpected || !body) throw new Error("Unexpected pnpm request.");
    return fingerprint(JSON.parse(body));
  } catch {
    throw new Error("Could not verify the local pnpm request.");
  } finally {
    server.close();
    server.closeAllConnections();
  }
}

export async function audit(lock, offline = false) {
  // Both passes read the same snapshot, without user config, tokens,
  // workspace ignores, environment lockfile, install or lifecycle scripts.
  const cwd = mkdtempSync(join(tmpdir(), "pnpm-audit-"));
  try {
    writeFileSync(join(cwd, "pnpm-lock.yaml"), lock);
    const options = {
      cwd,
      env: {
        PATH: process.env.PATH,
        HOME: cwd,
        CI: "true",
        COREPACK_ENABLE_NETWORK: "0",
      },
      encoding: "utf8",
      timeout: 120_000,
      maxBuffer: 32 * 1024 * 1024,
    };
    const version = spawnSync(command, [...prefix, "--version"], options);
    if (version.status !== 0 || version.stdout.trim() !== "11.9.0") {
      throw new Error(
        "Expected pnpm 11.9.0. Review audit behavior before changing versions.",
      );
    }
    const args = ["audit", "--json", "--audit-level=info"];
    const digest = await inspect(args, options);
    if (!publicInputs.includes(digest)) {
      throw new Error(
        "Review changed public inputs per docs/dependency-advisories.md. Local fingerprint " +
          digest,
      );
    }
    if (offline) return;
    return spawnSync(
      command,
      [...prefix, ...args, "--registry=https://registry.npmjs.org/"],
      options,
    );
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
