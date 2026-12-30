// Run `pnpm build` first, or `pnpm perf:broadcast` at the root for both. Opens the built page in
// Chromium with a saved copy instead of a server, and checks what a unit test
// cannot: camera areas are see-through, text stays in its box, and a source
// that refreshes with no internet still shows its last picture.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { chromium } from "@playwright/test";
import { PNG } from "pngjs";
import { preview } from "vite";

const out = process.argv[2];
if (out) mkdirSync(out, { recursive: true });
const long = "Bartholomew Montgomery-Featherstonehaugh von Hohenzollern III";
const player = (name, deck, record, life, gamesWon) => ({
  name,
  deck,
  record,
  life,
  gamesWon,
});
const match = (palette, players, rest) => ({
  kind: "match",
  data: {
    palette,
    event: "Regional Championship",
    commentators: ["Ada Lovelace", "Grace Hopper"],
    match: {
      round: "Round 7",
      bestOf: 3,
      clock: { kind: "paused", remainingMs: 1_527_000 },
      extensionMs: null,
      players,
      ...rest,
    },
  },
});
const cases = {
  dark: match("dark", [
    player("Ada Lovelace", "Izzet Phoenix", "5-1", 17, 1),
    player("Grace Hopper", "Golgari Midrange", "5-0-1", 20, 0),
  ]),
  maroon: match("maroon", [
    player("Ada Lovelace", "Izzet Phoenix", "5-1", 17, 1),
    player("Grace Hopper", "Golgari Midrange", "5-0-1", 20, 0),
  ]),
  long: match(
    "dark",
    [
      player(long, long, "10-10-10", 999, 3),
      player(long, long, "10-10-10", -99, 3),
    ],
    { round: long, bestOf: 5, extensionMs: 300_000 },
  ),
  typed: match("dark", [
    player("Ada Lovelace", "Izzet Phoenix", long, 17, 1),
    player("Grace Hopper", null, `${long} ${long}`, 20, 0),
  ]),
  other: match(
    "dark",
    [
      player("山田 太郎", null, null, 3, 0),
      player("Łukasz Żółć", "Dimir", null, 120, 1),
    ],
    { bestOf: 1, clock: { kind: "paused", remainingMs: -95_000 } },
  ),
  empty: {
    kind: "match",
    data: { palette: "dark", event: null, commentators: [], match: null },
  },
  timer: {
    kind: "timer",
    data: {
      palette: "maroon",
      label: "Round 7",
      clock: { kind: "paused", remainingMs: 1_527_000 },
    },
  },
};

const server = await preview({
  root: import.meta.dirname,
  logLevel: "error",
  preview: { host: "127.0.0.1", port: 0 },
});
const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
const browser = await chromium.launch();
try {
  for (const [name, { data, kind }] of Object.entries(cases)) {
    const isMatch = kind === "match";
    const context = await browser.newContext({
      viewport: isMatch
        ? { width: 1920, height: 1080 }
        : { width: 640, height: 240 },
      // Saved once, so an offline refresh relies on what the page itself kept.
      storageState: {
        cookies: [],
        origins: [
          {
            origin,
            localStorage: [
              {
                name: `output:1:${kind}:TEST`,
                value: JSON.stringify({ at: Date.now(), data }),
              },
            ],
          },
        ],
      },
    });
    // No backend answers, whatever is running on this computer.
    await context.routeWebSocket(/.*/, () => {});
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`${origin}/o/${kind}/TEST`);
    await page.locator("#root > div").waitFor();
    // OBS makes the page background transparent the same way.
    const shoot = () => page.screenshot({ omitBackground: true });
    const image = PNG.sync.read(await shoot());
    if (out)
      await page.screenshot({
        path: `${out}/${name}.png`,
        omitBackground: true,
      });
    const alpha = (x, y) => image.data[(y * image.width + x) * 4 + 3];

    if (isMatch) {
      const cameras = [
        [24, 152, 300, 397],
        [356, 152, 1208, 848],
        [1596, 152, 300, 397],
      ];
      const inCamera = (x, y) =>
        cameras.some(
          ([left, top, w, h]) =>
            x >= left && x < left + w && y >= top && y < top + h,
        );
      let wrong = 0;
      for (let y = 0; y < image.height; y++)
        for (let x = 0; x < image.width; x++)
          if (alpha(x, y) !== (inCamera(x, y) ? 0 : 255)) wrong++;
      assert.equal(wrong, 0, `${name}: ${wrong} pixels with the wrong alpha`);
    }

    const spill = await page.evaluate(() =>
      [...document.querySelectorAll("#root *")]
        .filter((node) => {
          const box = node.getBoundingClientRect();
          const parent = node.parentElement.getBoundingClientRect();
          return (
            node.closest("svg") === null &&
            getComputedStyle(node).position !== "absolute" &&
            (box.left < parent.left - 1 || box.right > parent.right + 1)
          );
        })
        .map((node) => node.textContent),
    );
    assert.deepEqual(spill, [], `${name}: text leaves its box`);
    assert.deepEqual(errors, [], `${name}: page errors`);

    if (name === "dark") {
      await page.evaluate(() => navigator.serviceWorker.ready);
      // A deploy whose page arrives just before the network goes.
      await context.route(/\/(o\/.*)?$/, (route) =>
        route.fulfill({
          contentType: "text/html",
          body: '<div id="root"></div><script type="module" src="/assets/next.js"></script>',
        }),
      );
      await page.reload();
      await page
        .getByText("Ada Lovelace", { exact: true })
        .waitFor({ timeout: 8000 });
      await context.setOffline(true);
      await page.reload();
      await page
        .getByText("Ada Lovelace", { exact: true })
        .waitFor({ timeout: 8000 });
      assert(
        await page.evaluate(() =>
          document.fonts.check("600 48px 'Instrument Sans Variable'"),
        ),
        "The font must survive an offline refresh",
      );
    }
    if (name === "empty") {
      await page.setViewportSize({ width: 1024, height: 768 });
      await page.goto(`${origin}/o/${kind}/TEST?guides=1`);
      await page.getByText("Right player").waitFor();
      await page.mouse.move(500, 400);
      await page.mouse.wheel(900, 0);
      await page.waitForFunction(() => scrollX > 800);
    }
    await context.close();
    console.log(`${name}: ok`);
  }
} finally {
  await browser.close();
  await server.close();
}
