import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { gzipSync } from "node:zlib";
import {
  checkBroadcast,
  checkNative,
  checkShell,
  checkWeb,
  graph,
  lazyCode,
  measure,
  routes,
} from "./budgets.mjs";

function fixture(t) {
  t.mock.method(console, "log", () => {});
  const dir = mkdtempSync(join(tmpdir(), "pp-budget-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("static graphs deduplicate cycles, shared parents and styles, excluding dynamic imports", () => {
  const manifest = {
    entry: {
      file: "entry.js",
      imports: ["shared"],
      assets: ["app.css", "font.woff2"],
      dynamicImports: ["route"],
    },
    shared: { file: "shared.js", imports: ["entry"] },
    layout: { file: "layout.js", imports: ["shared"], css: ["layout.css"] },
    route: { file: "page.js", imports: ["shared"], css: ["layout.css"] },
  };
  const entry = graph(manifest, ["entry"]);
  assert.deepEqual(
    entry,
    new Set(["entry.js", "shared.js", "app.css", "font.woff2"]),
  );
  assert.deepEqual(
    graph(manifest, ["layout", "route"]).difference(entry),
    new Set(["layout.js", "page.js", "layout.css"]),
  );
  delete manifest.shared;
  assert.throws(
    () => graph(manifest, ["entry"]),
    /Missing Vite manifest entry shared/,
  );
});

test("raw, per-file gzip and file counts pass at their limits and report every overage", (t) => {
  const dir = fixture(t);
  const files = new Set(["one.js", "two.js"]);
  for (const file of files) writeFileSync(join(dir, file), "abc");
  const compressed = 2 * gzipSync("abc").length;
  const exact = measure(dir);
  exact.check("entry", files, 6, compressed, 2);
  exact.finish();
  const over = measure(dir);
  over.check("entry", files, 5, compressed - 1, 1);
  assert.throws(
    () => over.finish(),
    /entry bytes 6 > 5 .*\nentry gzip .*\nentry files 2 > 1/,
  );
});

test("a tree-shaken build with no lazy routes fails even when tiny", (t) => {
  const dir = fixture(t);
  mkdirSync(join(dir, ".vite"));
  for (const file of ["main.js", "app.css", "font.woff2"])
    writeFileSync(join(dir, file), "x");
  writeFileSync(
    join(dir, ".vite/manifest.json"),
    JSON.stringify({
      "src/client.tsx": {
        file: "main.js",
        isEntry: true,
        assets: ["app.css", "font.woff2"],
      },
    }),
  );
  assert.throws(() => checkWeb(dir), /Expected lazy chunk src\/routes\/index/);
});

function routeBuild(t) {
  const dir = fixture(t);
  mkdirSync(join(dir, ".vite"));
  const entry = {
    file: "main.js",
    isEntry: true,
    assets: ["app.css", "font.woff2"],
  };
  const manifest = {
    "src/client.tsx": entry,
    "src/components/ui/markdown-editor.tsx": {
      file: "editor.js",
      isDynamicEntry: true,
    },
  };
  const layouts = ["admin", "admin.tournaments.$tournamentId"];
  for (const name of [...layouts, ...routes.map(([, name]) => name)]) {
    manifest[`src/routes/${name}.tsx?tsr-split=component`] = {
      file: name + ".js",
      isDynamicEntry: true,
    };
  }
  for (const { file } of Object.values(manifest))
    writeFileSync(join(dir, file), "x");
  for (const file of entry.assets) writeFileSync(join(dir, file), "x");
  for (const [name, text] of lazyCode)
    writeFileSync(join(dir, name + ".js"), text);
  const run = () => {
    writeFileSync(join(dir, ".vite/manifest.json"), JSON.stringify(manifest));
    return checkWeb(dir);
  };
  return { dir, entry, manifest, layouts, run };
}

test("organizer pages include both layouts and route chunks must remain lazy", (t) => {
  const { dir, entry, layouts, run } = routeBuild(t);
  assert.equal(run().length, routes.length);
  for (const name of layouts)
    writeFileSync(join(dir, name + ".js"), "sidebar-wrapper".padEnd(240000));
  assert.throws(run, /pairings bytes 480001 > 464000/);
  entry.imports = ["src/routes/index.tsx?tsr-split=component"];
  assert.throws(run, /Expected lazy chunk src\/routes\/index/);
});

test("organizer view code fails the check in any entry chunk, or when its marker text is gone", (t) => {
  const { dir, entry, manifest, run } = routeBuild(t);
  run();
  // The route chunk stays lazy when a helper import pulls its view into the
  // entry, so only the text shows where the code went.
  manifest._shared = { file: "shared.js" };
  entry.imports = ["_shared"];
  for (const [name, text] of lazyCode) {
    writeFileSync(join(dir, "shared.js"), text);
    assert.throws(
      run,
      new RegExp(`${RegExp.escape(name)} code is in the entry`),
    );
    writeFileSync(join(dir, "shared.js"), "x");
    run();
    writeFileSync(join(dir, name + ".js"), "x");
    assert.throws(run, new RegExp(`Missing "${RegExp.escape(text)}" in the`));
    writeFileSync(join(dir, name + ".js"), text);
  }
});

test("SSR requires a successful shell, its module preload and a UTF-8 byte budget", () => {
  const html = '<link rel="modulepreload" href="/play.js"><main>Play •</main>';
  const htmlLimit = Buffer.byteLength(html);
  const route = { path: "/play", marker: "Play", file: "play.js", htmlLimit };
  assert.equal(checkShell(route, 200, html), htmlLimit);
  assert.throws(() => checkShell(route, 500, html), /HTTP 500/);
  assert.throws(
    () => checkShell(route, 200, html.replace("Play", "")),
    /missing "Play"/,
  );
  for (const invalid of [
    html.replace("modulepreload", "prefetch"),
    html.replace("play.js", "other.js") + '<a href="/play.js">Play</a>',
  ]) {
    assert.throws(
      () => checkShell(route, 200, invalid),
      /missing module preload/,
    );
  }
  assert.throws(() => checkShell(route, 200, html + "x"), /HTML bytes/);
});

test("both platform exports must exist, with separate Hermes and shared asset limits", (t) => {
  const dir = fixture(t);
  const fileMetadata = {};
  const check = () => checkNative(dir, ["x"]);
  writeFileSync(join(dir, "font"), "a");
  for (const platform of ["ios", "android"]) {
    const path = "_expo/static/js/" + platform;
    mkdirSync(join(dir, path), { recursive: true });
    const bundle = path + "/entry-test.hbc";
    writeFileSync(join(dir, bundle), "x");
    fileMetadata[platform] = { bundle, assets: [{ path: "font" }] };
    writeFileSync(join(dir, "metadata.json"), JSON.stringify({ fileMetadata }));
    if (platform === "ios") assert.throws(check, /Missing android Hermes/);
  }
  check();
  assert.throws(
    () => checkNative(dir, ["absent"]),
    /Missing offline configuration/,
  );
  writeFileSync(join(dir, "font"), Buffer.alloc(3000000));
  assert.throws(check, /ios assets bytes .*\nandroid assets bytes/);
  rmSync(join(dir, fileMetadata.ios.bundle));
  assert.throws(check, /ENOENT/);
});

test("the overlay build has a limit on what each OBS source downloads", (t) => {
  const dir = fixture(t);
  mkdirSync(join(dir, "assets"));
  writeFileSync(join(dir, "assets/index.css"), "a{}");
  writeFileSync(join(dir, "assets/font.woff2"), "font");
  assert.throws(() => checkBroadcast(dir), /Missing assets for Overlay JS/);
  writeFileSync(join(dir, "assets/index.js"), "x");
  writeFileSync(join(dir, "overlay.js"), "x");
  checkBroadcast(dir);
  writeFileSync(join(dir, "assets/index.js"), "x".repeat(320001));
  assert.throws(() => checkBroadcast(dir), /Overlay JS bytes 320001 > 320000/);
  writeFileSync(join(dir, "assets/index.js"), "x");
  writeFileSync(join(dir, "overlay.js"), "x".repeat(72001));
  assert.throws(() => checkBroadcast(dir), /Own page script bytes 72001/);
});
