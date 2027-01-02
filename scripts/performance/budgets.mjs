import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

// Inclusive ceilings. See docs/performance.md for the measured baselines.
const admin = "Sign in to manage your organization";
// prettier-ignore
export const routes = [
  // path, TanStack split component, expected SSR shell, raw bytes, gzip bytes, files, HTML bytes
  ["/", "index", "Player tournament finder", 325000, 107000, 27, 15000],
  ["/tournaments/demo", "tournaments.$tournamentId.index", "Tournament details", 270000, 91000, 34, 16000],
  ["/tournaments/demo/play", "tournaments.$tournamentId.play", "Player controller", 276000, 94500, 35, 18000],
  ["/tournaments/demo/decklist", "tournaments.$tournamentId.decklist", ">Decklist<", 262000, 88500, 24, 17000],
  ["/conventions/demo", "conventions.$conventionId.index", "Loading convention", 342000, 114000, 32, 15000],
  ["/admin/tournaments/demo", "admin.tournaments.$tournamentId.index", admin, 329000, 114000, 43, 17000],
  ["/admin/tournaments/demo/pairings", "admin.tournaments.$tournamentId.pairings", admin, 508000, 175000, 57, 18500],
  ["/admin/tournaments/demo/registrations", "admin.tournaments.$tournamentId.registrations", admin, 489000, 167000, 54, 18000],
  ["/admin/tournaments/demo/settings", "admin.tournaments.$tournamentId.settings", admin, 457000, 157000, 51, 17500],
];

const component = (name) => `src/routes/${name}.tsx?tsr-split=component`;

// Code that must stay out of the entry bundle: a lazy manifest entry, then
// text that only its code contains. The root layout and every route's
// validateSearch and loader run in the entry, so importing a helper from a
// view file there brings the whole view with it.
export const lazyCode = [
  [
    component("admin.tournaments.$tournamentId.registrations"),
    "No applications awaiting review",
  ],
  [component("admin"), "sidebar-wrapper"],
  [component("tournaments.$tournamentId.payment"), "Confirming your payment"],
  ["src/components/account-setup-dialog.tsx", "Choose your player name"],
  [
    component("tournaments.$tournamentId.decklist"),
    "paper-pairings.card-preview",
  ],
  [
    component("tournaments.$tournamentId.play"),
    "Request timed out. Check the latest event before retrying.",
  ],
];

export function measure(dir) {
  const cache = new Map();
  const failures = [];
  function check(name, files, rawLimit, gzipLimit, countLimit) {
    assert(files.size, `Missing assets for ${name}`);
    let raw = 0;
    let gzip = 0;
    for (const file of files) {
      const path = join(dir, file);
      if (!cache.has(file)) {
        const stat = statSync(path);
        assert(stat.isFile() && stat.size, `Invalid or empty asset ${path}`);
        cache.set(file, { size: stat.size });
      }
      const asset = cache.get(file);
      raw += asset.size;
      if (gzipLimit) {
        asset.compressed ??= gzipSync(readFileSync(path)).length;
        gzip += asset.compressed;
      }
    }
    const metrics = [
      ["bytes", raw, rawLimit],
      ["gzip", gzip, gzipLimit],
      ["files", files.size, countLimit],
    ];
    const report = [];
    for (const [unit, value, limit] of metrics) {
      if (limit === undefined) continue;
      report.push(`${unit} ${value}/${limit}`);
      if (value > limit)
        failures.push(
          `${name} ${unit} ${value} > ${limit} (+${value - limit})`,
        );
    }
    console.log(name, report.join(", "));
  }
  function finish() {
    if (failures.length)
      throw new Error("Bundle budget exceeded\n" + failures.join("\n"));
  }
  return { check, finish };
}

// Walk static imports once per graph. Styles imported as URLs appear in
// assets, whereas Vite's extracted styles appear in css.
export function graph(manifest, roots) {
  const keys = new Set(roots);
  const files = new Set();
  for (const key of keys) {
    const chunk = manifest[key];
    assert(chunk?.file, `Missing Vite manifest entry ${key}`);
    files.add(chunk.file);
    for (const file of [...(chunk.css ?? []), ...(chunk.assets ?? [])])
      files.add(file);
    for (const child of chunk.imports ?? []) keys.add(child);
  }
  return files;
}

export function checkWeb(dir) {
  const manifest = JSON.parse(
    readFileSync(join(dir, ".vite/manifest.json"), "utf8"),
  );
  const { check, finish } = measure(dir);
  const entries = Object.keys(manifest).filter((key) => manifest[key].isEntry);
  assert(entries.includes("src/client.tsx"), "Missing Vite client entry");
  const entry = graph(manifest, entries);
  const code = (files) =>
    new Set([...files].filter((file) => /\.(m?js|css)$/.test(file)));
  check(
    "entry JS",
    new Set([...entry].filter((file) => /\.m?js$/.test(file))),
    850000,
    262000,
    4,
  );
  check(
    "entry CSS",
    new Set([...entry].filter((file) => file.endsWith(".css"))),
    174000,
    29000,
    3,
  );
  check("entry other assets", entry.difference(code(entry)), 170000);
  check(
    "all client JS + CSS",
    code(graph(manifest, Object.keys(manifest))),
    2780000,
    875000,
    150,
  );

  function lazy(key) {
    const chunk = manifest[key];
    assert(
      chunk?.isDynamicEntry && !entry.has(chunk.file),
      `Expected lazy chunk ${key}`,
    );
    return key;
  }
  const probes = routes.map(
    ([path, name, marker, raw, gzip, count, htmlLimit]) => {
      assert(
        [raw, gzip, count, htmlLimit].every(
          (limit) => Number.isSafeInteger(limit) && limit > 0,
        ),
        `Invalid route limits for ${path}`,
      );
      const leaf = lazy(component(name));
      const keys = [leaf];
      if (name.startsWith("admin.tournaments."))
        keys.push(
          lazy(component("admin")),
          lazy(component("admin.tournaments.$tournamentId")),
        );
      check(
        path,
        code(graph(manifest, keys).difference(entry)),
        raw,
        gzip,
        count,
      );
      return { path, marker, htmlLimit, file: manifest[leaf].file };
    },
  );
  for (const [key, text] of lazyCode) {
    const has = (files) =>
      [...files].some(
        (file) =>
          /\.m?js$/.test(file) &&
          readFileSync(join(dir, file), "utf8").includes(text),
      );
    assert(!has(entry), `${key} code is in the entry bundle ("${text}")`);
    // Changed copy would otherwise make the check above pass for any build.
    assert(has(graph(manifest, [lazy(key)])), `Missing "${text}" in ${key}`);
  }
  const editor = lazy("src/components/ui/markdown-editor.tsx");
  check(
    "Markdown editor",
    code(graph(manifest, [editor]).difference(entry)),
    730000,
    230000,
    13,
  );
  finish();
  return probes;
}

export function checkShell({ path, marker, file, htmlLimit }, status, html) {
  assert.equal(status, 200, `SSR ${path} returned HTTP ${status}`);
  assert(html.includes(marker), `SSR ${path} missing "${marker}"`);
  const links = html.match(/<link\b[^>]*>/g) ?? [];
  assert(
    links.some(
      (link) =>
        link.includes(' rel="modulepreload"') &&
        link.includes(` href="/${file}"`),
    ),
    `SSR ${path} missing module preload for ${file}`,
  );
  const bytes = Buffer.byteLength(html);
  assert(bytes <= htmlLimit, `SSR ${path} HTML bytes ${bytes} > ${htmlLimit}`);
  return bytes;
}

export function checkNative(dir, expectedStrings) {
  const { fileMetadata } = JSON.parse(
    readFileSync(join(dir, "metadata.json"), "utf8"),
  );
  const { check, finish } = measure(dir);
  for (const [platform, bytecode, assetLimit] of [
    // One Geist weight. The full family adds about 1.5 MB. Android also has a
    // 4 kB icon font. Importing expo-symbols there would add 977 kB.
    ["ios", 8700000, 130000],
    ["android", 8700000, 131000],
  ]) {
    const data = fileMetadata?.[platform];
    assert(
      data?.bundle?.startsWith(`_expo/static/js/${platform}/`) &&
        data.bundle.endsWith(".hbc"),
      `Missing ${platform} Hermes bundle`,
    );
    // A cached transform can produce valid but unconfigured bytecode.
    const bundle = readFileSync(join(dir, data.bundle));
    assert(
      expectedStrings.every((value) => bundle.includes(value)),
      `Missing offline configuration in ${platform} Hermes bundle`,
    );
    check(`${platform} Hermes`, new Set([data.bundle]), bytecode);
    check(
      `${platform} assets`,
      new Set(data.assets.map((asset) => asset.path)),
      assetLimit,
    );
  }
  finish();
}
