// Drives a real OBS against page.html and reports what a browser source does.
// OBS gets a throwaway settings folder, so it never sees your scenes or stream
// keys. An OBS window opens and closes three times. Takes about two and a half
// minutes, most of it spent waiting with the network down.
// macOS only. Usage: node scripts/obs-trial/run.mjs [screenshot folder]
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const { PNG } = createRequire(import.meta.url)("pngjs");
const web = createRequire(
  new URL("../../apps/web/package.json", import.meta.url),
);

const app = process.env.OBS_APP ?? "/Applications/OBS.app";
const shots =
  process.argv[2] ?? mkdtempSync(join(tmpdir(), "obs-trial-shots-"));
mkdirSync(shots, { recursive: true });
const home = mkdtempSync(join(tmpdir(), "obs-trial-home-"));
// Free ports, so the script never meets another program or another OBS.
async function freePort() {
  const probe = createServer();
  await new Promise((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  return port;
}
const pagePort = await freePort();
const obsPort = await freePort();
const origin = `http://127.0.0.1:${pagePort}`;
const password = randomBytes(16).toString("hex");
// OBS ignores arguments it does not know. This one marks the copy we started.
const marker = `--obs-trial-${randomBytes(8).toString("hex")}`;
const results = [];
function check(name, ok, detail = "") {
  results.push(ok);
  console.log(
    `${ok ? "pass" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`,
  );
}
const note = (name, detail) => console.log(`note  ${name}: ${detail}`);

// --- Page server -----------------------------------------------------------
const logs = [];
const clients = new Set();
let state;
let server;
const files = {
  "/page": ["text/html", readFileSync(new URL("page.html", import.meta.url))],
  "/font.woff2": [
    "font/woff2",
    readFileSync(
      web.resolve(
        "@fontsource-variable/geist/files/geist-latin-wght-normal.woff2",
      ),
    ),
  ],
  "/worker.js": [
    "text/javascript",
    `const shell = ["/page?cached", "/font.woff2"];
addEventListener("install", (e) => e.waitUntil(caches.open("trial").then((c) => c.addAll(shell)).then(() => skipWaiting())));
addEventListener("activate", (e) => e.waitUntil(clients.claim()));
addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (shell.includes(url.pathname + url.search))
    e.respondWith(fetch(e.request).catch(() => caches.match(e.request)));
});`,
  ],
};
async function online() {
  server = createServer((req, res) => {
    const path = new URL(req.url, origin).pathname;
    if (path === "/state") {
      res.writeHead(200, {
        "content-type": "text/event-stream",
        "cache-control": "no-store",
      });
      res.write("retry: 500\n\n");
      clients.add(res);
      req.on("close", () => clients.delete(res));
      if (state) res.write(`data: ${JSON.stringify(state)}\n\n`);
    } else if (path === "/log") {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        logs.push(JSON.parse(body));
        res.end();
      });
    } else if (files[path]) {
      res.writeHead(200, {
        "content-type": files[path][0],
        "cache-control": "no-store",
      });
      res.end(files[path][1]);
    } else res.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(pagePort, "127.0.0.1", resolve));
}
async function offline() {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
}
function publish(next) {
  state = next;
  for (const client of clients)
    client.write(`data: ${JSON.stringify(state)}\n\n`);
}
async function logged(type, since, wait = 10_000) {
  for (const end = Date.now() + wait; Date.now() < end; await sleep(100)) {
    const entry = logs.slice(since).find((log) => log.type === type);
    if (entry) return entry;
  }
}

// --- OBS -------------------------------------------------------------------
const config = join(home, "Library/Application Support/obs-studio");
const write = (path, text) => {
  mkdirSync(join(config, path, ".."), { recursive: true });
  writeFileSync(join(config, path), text);
};
const ini = `[General]
FirstRun=true
EnableAutoUpdates=false
ConfirmOnExit=false
MacOSPermissionsDialogLastShown=99
LastVersion=553648131
[Basic]
Profile=Trial
ProfileDir=Trial
SceneCollection=Trial
SceneCollectionFile=Trial
`;
write("global.ini", ini);
write("user.ini", ini);
write(
  "basic/profiles/Trial/basic.ini",
  "[General]\nName=Trial\n[Video]\nBaseCX=1920\nBaseCY=1080\nOutputCX=1920\nOutputCY=1080\n",
);
// A saved collection stops OBS adding a microphone on first run.
write(
  "basic/scenes/Trial.json",
  JSON.stringify({
    name: "Trial",
    current_scene: "Idle",
    current_program_scene: "Idle",
    scene_order: [{ name: "Idle" }],
    sources: [{ id: "scene", name: "Idle", settings: { items: [] } }],
  }),
);
write(
  "plugin_config/obs-websocket/config.json",
  JSON.stringify({
    first_load: false,
    server_enabled: true,
    server_port: obsPort,
    alerts_enabled: false,
    auth_required: true,
    server_password: password,
  }),
);

let obs;
let socket;
const pending = new Map();
const sha = (text) => createHash("sha256").update(text).digest("base64");
async function connect() {
  for (let attempt = 0; attempt < 60; attempt++) {
    await sleep(500);
    if (obs.exitCode !== null) throw new Error("OBS exited early");
    const ws = new WebSocket(`ws://127.0.0.1:${obsPort}`);
    const ready = await new Promise((resolve) => {
      ws.onerror = () => resolve(false);
      ws.onclose = () => {
        resolve(false);
        for (const { reject } of pending.values())
          reject(new Error("OBS closed its control port"));
        pending.clear();
      };
      ws.onmessage = ({ data }) => {
        const { op, d } = JSON.parse(data);
        if (op === 0) {
          if (!d.authentication) return resolve(false);
          const { salt, challenge } = d.authentication;
          const authentication = sha(sha(password + salt) + challenge);
          ws.send(
            JSON.stringify({
              op: 1,
              d: { rpcVersion: 1, authentication, eventSubscriptions: 0 },
            }),
          );
        } else if (op === 2) resolve(true);
        else if (op === 7) {
          const { resolve: done, reject } = pending.get(d.requestId);
          pending.delete(d.requestId);
          if (d.requestStatus.result) done(d.responseData);
          else
            reject(new Error(`${d.requestType}: ${d.requestStatus.comment}`));
        }
      };
    });
    if (ready) {
      socket = ws;
      return;
    }
  }
  throw new Error("OBS did not open its control port");
}
function call(requestType, requestData = {}) {
  // A request sent after OBS quits would otherwise wait for ever.
  if (socket?.readyState !== WebSocket.OPEN)
    return Promise.reject(new Error("OBS is not connected"));
  const requestId = randomBytes(8).toString("hex");
  return new Promise((resolve, reject) => {
    pending.set(requestId, { resolve, reject });
    socket.send(
      JSON.stringify({ op: 6, d: { requestType, requestId, requestData } }),
    );
  });
}
async function start() {
  if (cleaning) throw new Error("Interrupted");
  // Launch through macOS, as a double-click would. "-W" keeps this process
  // alive until OBS quits.
  obs = spawn(
    "open",
    [
      ...["-n", "-W", "-a", app],
      ...["--env", `CFFIXED_USER_HOME=${home}`],
      ...["--args", "--multi", "--disable-updater"],
      ...["--disable-missing-files-check", marker],
    ],
    { stdio: "ignore" },
  );
  await connect();
  const { currentSceneCollectionName } = await call("GetSceneCollectionList");
  if (currentSceneCollectionName !== "Trial")
    throw new Error("OBS opened your own scenes. Stopping.");
  await sleep(1500);
}
// Only processes carrying this run's marker: OBS and the "open" waiting on it.
function signal(name) {
  const { stdout } = spawnSync("pgrep", ["-f", "--", marker], {
    encoding: "utf8",
  });
  const pids = stdout.split("\n").filter(Boolean).map(Number);
  for (const pid of pids)
    try {
      process.kill(pid, name);
    } catch (error) {
      if (error.code !== "ESRCH") throw error;
    }
  return pids.length;
}
async function stop() {
  socket?.close();
  // macOS may still be opening OBS, so wait until it has been gone for a second.
  let gone = 0;
  for (let attempt = 0; gone < 3; attempt++) {
    if (attempt === 40) throw new Error("OBS would not quit");
    gone = signal(attempt < 20 ? "SIGTERM" : "SIGKILL") ? 0 : gone + 1;
    await sleep(500);
  }
}
let cleaning;
const cleanUp = () =>
  (cleaning ??= (async () => {
    try {
      if (obs) await stop();
    } finally {
      server?.closeAllConnections();
      server?.close();
      rmSync(home, { recursive: true, force: true });
    }
  })());
for (const [name, code] of [
  ["SIGHUP", 129],
  ["SIGINT", 130],
  ["SIGTERM", 143],
])
  process.on(name, () => cleanUp().finally(() => process.exit(code)));
async function shot(sourceName, file) {
  const { imageData } = await call("GetSourceScreenshot", {
    sourceName,
    imageFormat: "png",
  });
  const bytes = Buffer.from(imageData.split(",")[1], "base64");
  writeFileSync(join(shots, `${file}.png`), bytes);
  const { data, width, height } = PNG.sync.read(bytes);
  return {
    pixel: (x, y) => [
      ...data.subarray((y * width + x) * 4, (y * width + x) * 4 + 4),
    ],
    // Share of pixels that are not fully transparent.
    painted: () => {
      let count = 0;
      for (let i = 3; i < data.length; i += 4) if (data[i] > 0) count++;
      return count / (width * height);
    },
    same: (other, x0, x1) => {
      for (let y = 0; y < height; y++)
        for (let x = x0; x < x1; x++)
          if (
            data.readUInt32LE((y * width + x) * 4) !==
            other.data.readUInt32LE((y * width + x) * 4)
          )
            return false;
      return true;
    },
    data,
  };
}
const refresh = () =>
  call("PressInputPropertiesButton", {
    inputName: "Overlay",
    propertyName: "refreshnocache",
  });
const scene = (sceneName) => call("SetCurrentProgramScene", { sceneName });
const configure = (inputSettings) =>
  call("SetInputSettings", { inputName: "Overlay", inputSettings });
const near = (pixel, expected) =>
  expected.every((value, i) => Math.abs(pixel[i] - value) <= 2);
const panel = [28, 27, 25, 255];
const drawn = (image) =>
  near(image.pixel(100, 900), panel) && near(image.pixel(960, 540), clear);
const load = (image) => image.pixel(20, 1060).join();
const clear = [0, 0, 0, 0];

try {
  await online();
  // OBS creates its browser profile on first use and loads no page until the
  // next launch. Get that launch out of the way.
  await start();
  await call("CreateInput", {
    sceneName: "Idle",
    inputName: "First use",
    inputKind: "browser_source",
    inputSettings: { url: `${origin}/font.woff2`, width: 16, height: 16 },
  });
  await sleep(3000);
  await stop();
  await start();
  const version = await call("GetVersion");
  note("OBS", `${version.obsVersion}, ${version.platformDescription}`);

  // A saved overlay over solid green, as a camera would sit underneath it.
  await call("CreateScene", { sceneName: "Match" });
  await call("CreateInput", {
    sceneName: "Match",
    inputName: "Camera",
    inputKind: "color_source_v3",
    inputSettings: { color: 0xff00ff00, width: 1920, height: 1080 },
  });
  await call("CreateInput", {
    sceneName: "Match",
    inputName: "Overlay",
    inputKind: "browser_source",
    inputSettings: { url: `${origin}/page`, width: 1920, height: 1080 },
  });
  const boot = await logged("boot", 0);
  check("loads while its scene is not live", !!boot);
  if (!boot) throw new Error("The page never loaded");
  note("page", JSON.stringify(boot.detail));
  await sleep(1000);
  check(
    "transparent before data arrives",
    (await shot("Overlay", "1-before-data")).painted() === 0,
  );
  check("bundled font loads", boot.detail.font === true);

  publish({ life: 20, endsAt: Date.now() + 50 * 60_000 });
  await scene("Match");
  await sleep(1500);
  const overlay = await shot("Overlay", "2-overlay");
  check("panels are opaque", near(overlay.pixel(100, 900), panel));
  check("camera area has zero alpha", near(overlay.pixel(960, 540), clear));
  const composite = await shot("Match", "3-scene");
  check(
    "camera shows through in the scene",
    near(composite.pixel(960, 540), [0, 255, 0, 255]),
    composite.pixel(960, 540).join(","),
  );

  let since = logs.length;
  await scene("Idle");
  await logged("obsSourceActiveChanged", since);
  await sleep(2500);
  const before = (await logged("ticks", logs.length, 5000))?.detail;
  await sleep(6000);
  const after = logs.findLast((log) => log.type === "ticks")?.detail;
  note(
    "timer ticks while hidden",
    `${after - before} in about 6 s, 12 expected`,
  );
  await scene("Match");
  await sleep(1500);
  const events = logs.slice(since).filter((log) => log.type.startsWith("obs"));
  note(
    "scene change events",
    events.map((e) => `${e.type} ${JSON.stringify(e.detail)}`).join("; "),
  );
  check(
    "active events fire both ways",
    [false, true].every((active) =>
      events.some(
        (e) =>
          e.type === "obsSourceActiveChanged" && e.detail.active === active,
      ),
    ),
  );
  check(
    "a scene change does not reload the page",
    logs.slice(since).every((log) => log.boot === boot.boot),
  );

  const steady = await shot("Overlay", "4-before-drop");
  await offline();
  await sleep(4000);
  const dropped = await shot("Overlay", "5-network-down");
  check(
    "keeps the picture when the network drops",
    dropped.same(steady, 0, 1500),
  );
  check("clock keeps running offline", !dropped.same(steady, 1500, 1920));
  since = logs.length;
  state = { ...state, life: 13 };
  await online();
  const reconnected = await logged("connected", since);
  await sleep(1000);
  const recovered = await shot("Overlay", "6-network-back");
  check(
    "shows new data after reconnecting",
    !!reconnected &&
      drawn(recovered) &&
      load(recovered) === load(steady) &&
      !recovered.same(steady, 0, 420),
  );

  for (const [id, seconds] of [
    ["plain", 8],
    ["plain", 16],
    ["cached", 16],
  ]) {
    const cached = id === "cached";
    const file = `7-${id}-${seconds}s`;
    since = logs.length;
    await configure({ url: `${origin}/page?${cached ? "cached" : seconds}` });
    const ready = await logged(cached ? "cached" : "connected", since);
    await sleep(1500);
    const loaded = await shot("Overlay", `${file}-loaded`);
    if (!ready || !drawn(loaded))
      throw new Error(`The ${id} page did not load before the outage`);
    await offline();
    const down = Date.now();
    await refresh();
    let blank = 0;
    let samples = 0;
    let offlineShot;
    for (; Date.now() - down < 6000; await sleep(100)) {
      offlineShot = await shot("Overlay", `${file}-refreshed-offline`);
      samples++;
      if (offlineShot.painted() === 0) blank++;
    }
    const seen = `blank in ${blank} of ${samples} screenshots over 6 s`;
    if (cached)
      check(
        "a saved copy survives a refresh while offline",
        drawn(offlineShot) && load(offlineShot) !== load(loaded),
        seen,
      );
    else note(`plain page, refreshed offline`, seen);
    // Chromium retries a failed page less often as time passes.
    await sleep(Math.max(0, down + seconds * 1000 - Date.now()));
    since = logs.length;
    state = { ...state, life: state.life - 1 };
    const returned = Date.now();
    await online();
    const back = await logged("connected", since, 20_000);
    await sleep(1000);
    const backShot = await shot("Overlay", `${file}-network-back`);
    const detail = back
      ? `connected after ${((back.at - returned) / 1000).toFixed(1)} s`
      : "still not connected after 20 s";
    if (cached)
      check(
        "a saved copy shows new data once the network returns",
        !!back &&
          drawn(backShot) &&
          load(backShot) === load(offlineShot) &&
          !backShot.same(offlineShot, 0, 420),
        detail,
      );
    else note(`plain page, network back after ${seconds} s`, detail);
  }

  for (const [setting, label] of [
    ["restart_when_active", "Refresh when scene becomes active"],
    ["shutdown", "Shut down when not visible"],
  ]) {
    await configure({
      url: `${origin}/page`,
      restart_when_active: false,
      shutdown: false,
      [setting]: true,
    });
    await scene("Match");
    await sleep(2500);
    await scene("Idle");
    await sleep(2000);
    since = logs.length;
    await scene("Match");
    const early = await shot("Overlay", `8-${setting}-first-frame`);
    const reload = await logged("boot", since, 5000);
    note(
      label,
      `${reload ? "reloads" : "does not reload"} on air, first frame ${(early.painted() * 100).toFixed(1)}% painted`,
    );
    await sleep(1000);
  }
  await configure({ restart_when_active: false, shutdown: false });
  await sleep(1000);

  await stop();
  since = logs.length;
  await start();
  await logged("connected", since);
  await sleep(1500);
  const restarted = await shot("Overlay", "9-after-restart");
  check(
    "comes back after an OBS restart",
    near(restarted.pixel(100, 900), panel),
  );
  check(
    "still transparent after a restart",
    near(restarted.pixel(960, 540), clear),
  );
  await stop();
} finally {
  await cleanUp();
}
console.log(`Screenshots: ${shots}`);
process.exitCode = results.every(Boolean) ? 0 : 1;
