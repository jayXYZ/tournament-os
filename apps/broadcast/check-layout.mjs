// Run `pnpm build` first, or `pnpm perf:broadcast` at the root for both. Opens the built page in
// Chromium with a saved copy instead of a server, and checks what a unit test
// cannot: camera areas are see-through, text stays in its box, and a source
// that refreshes with no internet still shows its last picture.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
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
const people = [
  "Ada Lovelace",
  "山田 太郎",
  "Łukasz Żółć",
  "Grace Hopper",
  long,
  "Alan Turing",
];
const frame = {
  palette: "dark",
  event: "Regional Championship",
  commentators: ["Ada Lovelace", "Grace Hopper"],
};
const commentary = (layout, commentators, rest) => ({
  kind: "commentary",
  data: { ...frame, layout, round: "Round 7", commentators, ...rest },
});
const talking = [
  { name: "Ada Lovelace", detail: "@ada" },
  { name: "Grace Hopper", detail: null },
  { name: long, detail: long },
  { name: "山田 太郎", detail: "they/them" },
];
const rows = (first, count = 16) =>
  Array.from({ length: count }, (_, index) => ({
    rank: first + index,
    name: index === 7 ? null : people[index % people.length],
    deck: index === 3 ? null : index === 4 ? long : "Golgari Midrange",
    record: index === 4 ? "10-10-10" : "7-1",
  }));
const standings = (pages, rest) => ({
  kind: "standings",
  data: {
    ...frame,
    showDecks: true,
    standings: { round: "Round 8", pages, timer: null },
    ...rest,
  },
});
// A bracket whose first `played` rounds have results and whose next is paired.
const bracket = (columns, played, { byes = 0, ranks = 1, ...rest } = {}) => {
  const names = ["Round of 16", "Quarterfinals", "Semifinals", "Finals"];
  let seats = Array.from({ length: 2 ** columns }, (_, seat) =>
    seat % 2 && seat < byes * 2 ? null : seat,
  );
  const page = [];
  for (let column = 0; column < columns; column++) {
    const matches = [];
    for (let seat = 0; seat < seats.length; seat += 2) {
      const pair = [seats[seat], seats[seat + 1]];
      const bye = column === 0 && pair[1] === null;
      matches.push({
        bye,
        players: pair.map((id, side) =>
          column > played || id === null
            ? null
            : {
                name: id === 5 ? null : people[id % people.length],
                deck: id % 7 === 3 ? null : id === 4 ? long : "Izzet Phoenix",
                rank: ranks && column === 0 ? ranks + id : null,
                gamesWon: column < played && !bye ? (side ? 1 : 2) : null,
                won: bye || (column < played ? side === 0 : null),
              },
        ),
      });
    }
    page.push(matches);
    seats = matches.map((_, index) => seats[index * 2]);
  }
  const [final] = page.at(-1);
  return {
    kind: "bracket",
    data: {
      ...frame,
      bracket: {
        rounds: names.slice(-columns),
        pages: [page],
        timer: null,
        champion: played === columns ? final.players[0] : null,
      },
      ...rest,
    },
  };
};
const image = (id, size = "display", type = "webp", face = "front") =>
  `https://cards.scryfall.io/${size}/${face}/0/0/${id}.${type}`;
const deckCards = (count, copies, name = "Card") =>
  Array.from({ length: count }, (_, index) => ({
    name: `${name} ${index + 1}`,
    count: copies(index),
    image: image(`${name}${index}`),
  }));
const deck = (main, side, companion, rest) => ({
  kind: "deck",
  data: {
    ...frame,
    deck: { player: "Ada Lovelace", name: "Domain Zoo", companion, main, side },
    ...rest,
  },
});
const oneCard = (name, id, face) => ({
  kind: "card",
  data: {
    palette: "dark",
    card: { name, image: image(id, "png", "png", face) },
  },
});
const yorion = { name: "Yorion, Sky Nomad", count: 1, image: image("yorion") };
// An organization's own files, which only this check serves.
const UPLOADS = "https://uploads.test";
const theme = {
  kind: "theme",
  colors: {
    background: "#0b2a2f",
    text: "#f2f7ee",
    muted: "#9db8ad",
    accent: "#f2b33d",
  },
  font: `${UPLOADS}/title.woff2`,
  logo: `${UPLOADS}/logo.png`,
  sponsors: [`${UPLOADS}/sponsor-1.png`, `${UPLOADS}/sponsor-2.png`],
  background: `${UPLOADS}/backdrop.png`,
};
const themed = (name) => ({ ...cases[name], look: theme });
const text = (field, [x, y, w, h], size, rest) => ({
  type: "text",
  field,
  text: "",
  box: { x, y, w, h },
  font: theme.font,
  size,
  weight: 600,
  lines: 1,
  color: "#ffffff",
  align: "left",
  uppercase: false,
  spacing: 0,
  shadow: { color: "#000000", offset: 3 },
  ...rest,
});
const right = { align: "right" };
const marks = (side, x, images) => ({
  type: "games",
  side,
  box: { x, y: 24, w: 24, h: 72 },
  color: "#ffffff",
  won: null,
  lost: null,
  ...images,
});
const drawn = (name, layers, rest) => ({
  ...cases[name],
  ...rest,
  look: { kind: "template", layers },
});
const matchTemplate = [
  {
    type: "image",
    file: `${UPLOADS}/frame.png`,
    box: { x: 0, y: 0, w: 1920, h: 1080 },
  },
  text("leftLife", [0, 0, 200, 120], 88, { align: "center" }),
  marks("left", 208),
  text("leftName", [272, 6, 500, 68], 56),
  text("leftDeckAndRecord", [272, 70, 500, 40], 32, { shadow: null }),
  text("round", [820, 20, 280, 30], 24, { align: "center", uppercase: true }),
  text("clock", [820, 42, 280, 78], 64, { align: "center" }),
  text("rightName", [1148, 6, 500, 68], 56, right),
  text("rightDeckAndRecord", [1148, 70, 500, 40], 32, right),
  marks("right", 1688, { won: theme.logo }),
  text("rightLife", [1720, 0, 200, 120], 88, { align: "center" }),
  {
    type: "box",
    box: { x: 1596, y: 640, w: 300, h: 416 },
    fill: "#dcdcdc80",
    border: { color: "#000000", width: 2 },
  },
  // Its border is wider than the box itself.
  {
    type: "box",
    box: { x: 1580, y: 640, w: 10, h: 416 },
    fill: null,
    border: { color: "#f2b33d", width: 20 },
  },
  text("event", [1606, 700, 280, 120], 32, { lines: 3, color: "#000000" }),
  text("commentators", [1606, 860, 280, 180], 32, {
    lines: 4,
    align: "center",
    color: "#000000",
  }),
  text("text", [700, 1040, 520, 36], 28, {
    text: "Harvest Open 2026",
    align: "center",
    uppercase: true,
    spacing: 0.05,
  }),
];

const cases = {
  // 80 cards and a companion, with the other 14 beside it.
  "deck-80": deck(
    deckCards(36, (index) => (index < 10 ? 4 : index < 24 ? 2 : 1)),
    deckCards(14, () => 1, "Side"),
    yorion,
  ),
  "deck-60": deck(
    deckCards(20, () => 3),
    deckCards(5, () => 3, "Side"),
    null,
    { palette: "maroon" },
  ),
  "deck-names": deck(
    [
      { name: "Homemade Card", count: 4, image: null },
      { name: long.replaceAll(" ", ""), count: 20, image: image("missing") },
      ...deckCards(20, () => 1),
    ],
    [],
    yorion,
    { event: long },
  ),
  "deck-narrow": deck(
    deckCards(45, () => 1),
    deckCards(4, () => 3, "Side"),
    null,
  ),
  "deck-250": deck(
    [
      { name: long, count: 20, image: null },
      ...deckCards(248, (index) => (index ? 1 : 2)),
    ],
    deckCards(14, () => 1, "Side"),
    yorion,
  ),
  "deck-empty": deck([], [], null, { deck: null }),
  card: oneCard("Fire // Ice", "fire"),
  "card-back": oneCard("Insectile Aberration", "delver", "back"),
  "card-missing": oneCard("Delver of Secrets", "missing"),
  bar: commentary("bar", talking.slice(0, 2)),
  "bar-solo": commentary("bar", talking.slice(2, 3), { palette: "maroon" }),
  "bar-full": commentary("bar", talking, { round: long, event: long }),
  nameplates: commentary("nameplates", talking.slice(0, 2)),
  "nameplates-full": commentary("nameplates", talking, { palette: "maroon" }),
  standings: standings([rows(1)]),
  "standings-names": standings([rows(1009, 5)], {
    palette: "maroon",
    showDecks: false,
    event: long,
  }),
  "standings-timed": standings(
    [rows(1), rows(17)].map((page) => page.slice(0, 3)),
  ),
  "standings-empty": standings([], { standings: null, event: null }),
  "bracket-2": bracket(1, 1, { palette: "maroon" }),
  "bracket-4": bracket(2, 2, { ranks: 2045 }),
  "bracket-8": bracket(3, 3, { byes: 2 }),
  "bracket-8-paired": bracket(3, 0, { ranks: 0 }),
  "bracket-16": bracket(4, 4),
  "bracket-16-part": bracket(4, 1, {
    palette: "maroon",
    byes: 3,
    ranks: 2033,
  }),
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

const anHour = (name) => {
  const { data, ...rest } = themed(name);
  const clock = { kind: "paused", remainingMs: 3_600_000 };
  return {
    ...rest,
    data: data.match
      ? { ...data, match: { ...data.match, clock } }
      : { ...data, clock },
  };
};
Object.assign(cases, {
  "theme-match": themed("dark"),
  "theme-bar": themed("bar"),
  "theme-bar-full": themed("bar-full"),
  "theme-bar-solo": themed("bar-solo"),
  "theme-nameplates": themed("nameplates-full"),
  "theme-standings": themed("standings"),
  "theme-standings-long": themed("standings-names"),
  "theme-bracket": themed("bracket-8"),
  "theme-deck": themed("deck-60"),
  "theme-deck-names": themed("deck-names"),
  "theme-timer": themed("timer"),
  "theme-match-wide": anHour("long"),
  "theme-timer-wide": anHour("timer"),
  "theme-standings-wide": themed("standings-names"),
  "theme-deck-wide": themed("deck-names"),
  "theme-sideboard-wide": themed("deck-narrow"),
  "theme-card": themed("card"),
  "template-match": drawn("dark", matchTemplate),
  "template-match-tall": drawn("dark", matchTemplate),
  "template-match-long": drawn("long", matchTemplate),
  "template-match-typed": drawn("typed", matchTemplate),
  "template-match-empty": drawn("empty", matchTemplate),
  "template-commentary": drawn("bar-full", [
    {
      type: "image",
      file: `${UPLOADS}/frame.png`,
      box: { x: 200, y: 860, w: 1520, h: 180 },
    },
    ...[0, 1, 2, 3].flatMap((index) => [
      text(`commentator${index + 1}`, [220 + index * 375, 880, 355, 90], 40, {
        lines: 2,
      }),
      text(`detail${index + 1}`, [220 + index * 375, 980, 355, 40], 24),
    ]),
  ]),
  "template-timer": drawn("timer", [
    text("clock", [0, 60, 640, 180], 150, { align: "center" }),
    text("round", [0, 10, 640, 50], 36, { align: "center" }),
  ]),
  "template-card": drawn("card", [
    { type: "card", box: { x: 28, y: 20, w: 700, h: 960 } },
    text("cardName", [28, 985, 700, 60], 40, { align: "center" }),
    // Over the card, where it would be a mistake to draw it.
    {
      type: "box",
      box: { x: 0, y: 0, w: 757, h: 1052 },
      fill: "#0b2a2f",
      border: null,
    },
  ]),
});

// Turns after a second, so the check does not wait for a real page.
cases["standings-timed"].data.standings.timer = {
  seconds: 1,
  startedAt: Date.now(),
};

// Stands in for Scryfall's image files, so the check needs no internet.
const picture = new PNG({ width: 126, height: 176 });
for (let at = 0; at < picture.data.length; at += 4)
  picture.data.set([70, 100, 140, 255], at);
const pictureFile = PNG.sync.write(picture);
const paint = (width, height, color) => {
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      png.data.set(color(x, y), (y * width + x) * 4);
  return PNG.sync.write(png);
};
const uploads = {
  "logo.png": paint(200, 200, (x, y) =>
    Math.hypot(x - 100, y - 100) < 98 ? [242, 179, 61, 255] : [0, 0, 0, 0],
  ),
  "sponsor-1.png": paint(300, 100, () => [230, 90, 70, 255]),
  "sponsor-2.png": paint(100, 200, () => [90, 160, 230, 255]),
  "backdrop.png": paint(192, 108, (x, y) => [x / 4, 50 + y / 4, 60, 255]),
  // Solid across the top and see-through below, as a real frame is.
  "frame.png": paint(192, 108, (_, y) => [30, 70, 90, y < 12 ? 255 : 0]),
  "title.woff2": readFileSync(
    new URL(
      import.meta
        .resolve("@fontsource-variable/instrument-sans/files/instrument-sans-latin-wdth-normal.woff2"),
    ),
  ),
};
const uploadHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Cache-Control": "private, max-age=2592000",
};

const server = await preview({
  root: import.meta.dirname,
  logLevel: "error",
  preview: { host: "127.0.0.1", port: 0 },
});
const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
const browser = await chromium.launch();
// Saved once, so a refresh fails if the page loses its saved copy.
const saved = (kind, data, look) => ({
  cookies: [],
  origins: [
    {
      origin,
      localStorage: [
        {
          name: `output:1:${kind}:TEST`,
          value: JSON.stringify({ at: Date.now(), data, look }),
        },
      ],
    },
  ],
});

// Pictures come back from the browser's own cache, which Playwright turns off
// for a page with routes. So a local server stands in for Scryfall here.
async function checkPicturesOffline() {
  const files = createServer((request, response) => {
    const upload = uploads[request.url.slice(1)];
    response.writeHead(200, {
      ...uploadHeaders,
      "Content-Type": request.url.endsWith("woff2")
        ? "font/woff2"
        : "image/png",
    });
    response.end(upload ?? pictureFile);
  });
  await new Promise((resolve) => files.listen(0, "127.0.0.1", resolve));
  const host = `http://127.0.0.1:${files.address().port}`;
  try {
    for (const name of ["deck-80", "card", "theme-deck", "template-match"]) {
      const { data, kind, look } = JSON.parse(
        JSON.stringify(cases[name])
          .replaceAll("https://cards.scryfall.io", host)
          .replaceAll(UPLOADS, host),
      );
      const context = await browser.newContext({
        storageState: saved(kind, data, look),
      });
      await context.routeWebSocket(/.*/, () => {});
      const page = await context.newPage();
      const drawn = async () => {
        await page
          .locator(data.match ? "img" : "[data-card]")
          .first()
          .waitFor({ timeout: 13_000 });
        return await page.evaluate(() => ({
          pictures: [...document.querySelectorAll("img")].filter(
            (image) => image.naturalWidth,
          ).length,
          uploadedFonts: [...document.fonts].filter(
            ({ family, status }) =>
              family.includes("upload-") && status === "loaded",
          ).length,
        }));
      };
      await page.goto(`${origin}/o/${kind}/TEST`);
      const online = await drawn();
      const { companion, main, side } = data.deck ?? {};
      assert.deepEqual(online, {
        pictures: {
          card: 1,
          // The logo and one sponsor.
          deck:
            main && main.length + side.length + (companion ? 1 : look ? 2 : 0),
          // The frame and the right player's one game.
          match: 1,
        }[kind],
        uploadedFonts: look ? 1 : 0,
      });
      await page.evaluate(() => navigator.serviceWorker.ready);
      await context.setOffline(true);
      await page.reload();
      assert.deepEqual(await drawn(), online, `${name}: files lost offline`);
      await context.close();
      console.log(`${name} offline: ok`);
    }
  } finally {
    files.closeAllConnections();
    files.close();
  }
}

// The example page and the script it loads, against a stand-in for the backend.
async function checkOwnPage() {
  const context = await browser.newContext({
    viewport: { width: 1920, height: 1080 },
  });
  let send;
  await context.routeWebSocket(/.*/, (socket) => {
    const start = { querySet: 0, identity: 0, ts: "AAAAAAAAAAA=" };
    socket.onMessage((message) => {
      const { modifications, newVersion, type } = JSON.parse(message);
      if (type !== "ModifyQuerySet") return;
      const [{ queryId }] = modifications;
      let version = start;
      let turn = 0;
      send = (value) => {
        const ts = Buffer.from([++turn, 0, 0, 0, 0, 0, 0, 0]);
        const next = {
          querySet: newVersion,
          identity: 0,
          ts: ts.toString("base64"),
        };
        const update = { type: "QueryUpdated", queryId, value, logLines: [] };
        socket.send(
          JSON.stringify({
            type: "Transition",
            startVersion: version,
            endVersion: next,
            modifications: [{ ...update, journal: null }],
          }),
        );
        version = next;
      };
      send(cases.long.data);
    });
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${origin}/example.html#${origin}/o/match/TEST`);
  const bar = page.locator("#bar");
  await bar.waitFor();
  const { height, width } = await bar.boundingBox();
  assert.deepEqual([width, height], [1920, 120], "example: its bar grew");
  assert.deepEqual(await page.locator(".life").allTextContents(), [
    "999",
    "-99",
  ]);
  // Long names and rounds are cut off. Everything else stays whole.
  const outside = await bar.evaluate((node) =>
    [...node.querySelectorAll("*")]
      .filter((inner) => {
        const box = inner.getBoundingClientRect();
        const parent = inner.parentElement.getBoundingClientRect();
        return (
          box.left < parent.left - 1 ||
          box.right > parent.right + 1 ||
          box.top < parent.top - 1 ||
          box.bottom > parent.bottom + 1
        );
      })
      .map((inner) => inner.id || inner.className),
  );
  assert.deepEqual(outside, [], "example: something leaves its box");
  const image = PNG.sync.read(await page.screenshot({ omitBackground: true }));
  assert.equal(
    image.data[(600 * image.width + 960) * 4 + 3],
    0,
    "example: it covers the cameras",
  );
  // Between matches, and once the link is replaced.
  send(cases.empty.data);
  await bar.waitFor({ state: "hidden" });
  // Without a record or a deck, the games won start where the name does.
  const bare = structuredClone(cases.dark.data);
  for (const player of bare.match.players) player.record = player.deck = null;
  send(bare);
  await bar.waitFor();
  const [name, wins] = await page
    .locator(".player:first-child")
    .locator(".name, .wins")
    .evaluateAll((nodes) => nodes.map((n) => n.getBoundingClientRect().left));
  assert.equal(wins, name, "example: the games won are indented");
  send(null);
  await bar.waitFor({ state: "hidden" });
  assert.deepEqual(errors, [], "example: page errors");
  await context.close();
  console.log("example page: ok");
}

try {
  await checkPicturesOffline();
  await checkOwnPage();
  for (const [name, { data, kind, look }] of Object.entries(cases)) {
    const isTemplate = look?.kind === "template";
    const isMatch = kind === "match" && !isTemplate;
    const isClock = kind === "timer";
    const context = await browser.newContext({
      viewport: isClock
        ? { width: 640, height: 240 }
        : kind === "card"
          ? { width: 757, height: 1052 }
          : { width: 1920, height: 1080 },
      storageState: saved(kind, data, look),
    });
    // No backend answers, whatever is running on this computer.
    await context.routeWebSocket(/.*/, () => {});
    // Only the image files. Asking Scryfall's API for anything is a mistake.
    const asked = [];
    await context.route(/scryfall/, (route) => {
      const { hostname, pathname } = new URL(route.request().url());
      if (hostname !== "cards.scryfall.io") asked.push(hostname);
      return hostname === "cards.scryfall.io" && !pathname.includes("missing")
        ? route.fulfill({ contentType: "image/png", body: pictureFile })
        : route.abort();
    });
    await context.route(`${UPLOADS}/*`, (route) =>
      route.fulfill({
        headers: uploadHeaders,
        body: uploads[new URL(route.request().url()).pathname.slice(1)],
      }),
    );
    // Many display fonts are taller than a line. The upload plays one here.
    if (name === "template-match-tall")
      await context.addInitScript(() => {
        window.FontFace = class extends FontFace {
          constructor(family, source, rest) {
            const tall = { ascentOverride: "120%", descentOverride: "50%" };
            super(family, source, { ...rest, ...tall });
          }
        };
      });
    // Others have digits as wide as they are tall.
    if (name.endsWith("-wide"))
      await context.addInitScript(() => {
        window.FontFace = class extends FontFace {
          constructor(family, source, rest) {
            const sizeAdjust = `${parseFloat(rest.sizeAdjust) * 1.7}%`;
            super(family, source, { ...rest, sizeAdjust });
          }
        };
      });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`${origin}/o/${kind}/TEST`);
    await page.locator("#root > div").waitFor();
    if (data.card || data.deck)
      await page.locator("[data-card]").first().waitFor();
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

    if (["standings", "bracket", "deck"].includes(kind)) {
      let clear = 0;
      for (let y = 0; y < image.height; y++)
        for (let x = 0; x < image.width; x++) if (alpha(x, y) !== 255) clear++;
      assert.equal(clear, 0, `${name}: the picture behind shows through`);
    }
    if (isTemplate && kind === "match") {
      assert.equal(alpha(960, 60), 255, `${name}: its frame is missing`);
      assert.equal(alpha(960, 600), 0, `${name}: it covers the table camera`);
    }
    if (look) {
      const { fonts, pictures } = await page.evaluate(() => ({
        fonts: [...document.fonts].filter(
          ({ family, status }) =>
            family.includes("upload-") && status === "loaded",
        ).length,
        pictures: [...document.querySelectorAll("img")].every(
          (image) => image.naturalWidth,
        ),
      }));
      assert(fonts === 1 && pictures, `${name}: an uploaded file is missing`);
    }
    if (kind === "commentary") {
      let covered = 0;
      for (let y = 0; y < 780; y++)
        for (let x = 0; x < image.width; x++) if (alpha(x, y) !== 0) covered++;
      assert.equal(covered, 0, `${name}: something covers the speakers`);
    }

    const spill = await page.evaluate(() =>
      [...document.querySelectorAll("#root *")]
        .filter((node) => {
          const box = node.getBoundingClientRect();
          const parent = node.parentElement.getBoundingClientRect();
          return (
            node.closest("svg") === null &&
            getComputedStyle(node).position !== "absolute" &&
            (box.left < parent.left - 1 ||
              box.right > parent.right + 1 ||
              // An inline box is as tall as the font, whatever its line is.
              (getComputedStyle(node).display !== "inline" &&
                (box.top < parent.top - 1 || box.bottom > parent.bottom + 1)))
          );
        })
        .map((node) => node.textContent),
    );
    assert.deepEqual(spill, [], `${name}: text leaves its box`);
    // Text that sits directly in a box, which the check above cannot see.
    const wide = await page.evaluate(() =>
      [...document.querySelectorAll("#root *")]
        .filter(
          (node) =>
            node.children.length === 0 &&
            getComputedStyle(node).display !== "inline" &&
            getComputedStyle(node).textOverflow !== "ellipsis" &&
            node.scrollWidth > node.clientWidth + 1,
        )
        .map((node) => node.textContent),
    );
    assert.deepEqual(wide, [], `${name}: text is wider than its box`);
    if (isTemplate) {
      const outside = await page.evaluate(() =>
        [...document.querySelectorAll("#root *")]
          .filter(
            (node) =>
              node.style.fontSize &&
              node.offsetHeight > node.parentElement.offsetHeight,
          )
          .map((node) => node.textContent),
      );
      assert.deepEqual(outside, [], `${name}: text is taller than its box`);
    }
    if (name === "template-match" || name === "template-match-tall") {
      const size = (label) =>
        page
          .getByText(label, { exact: true })
          .evaluate((node) => node.style.fontSize);
      assert.equal(await size("Ada Lovelace"), "56px");
      assert.equal(await size("25:27"), "64px");
      const thin = await page.evaluate(
        () =>
          [...document.querySelectorAll("div")].find(
            ({ style }) => style.left === "1580px" && style.top === "640px",
          ).offsetWidth,
      );
      assert.equal(thin, 10, "A thick border does not widen its box");
    }
    if (name === "template-match-long") {
      const size = await page
        .getByText(long, { exact: true })
        .nth(1)
        .evaluate((node) => node.style.fontSize);
      assert.equal(size, "28px", "A long name stops shrinking at half size");
    }
    assert.deepEqual(errors, [], `${name}: page errors`);
    assert.deepEqual(asked, [], `${name}: asked Scryfall for more than images`);
    if (kind === "deck" || kind === "card") {
      const boxes = await page.evaluate(() =>
        [...document.querySelectorAll("[data-card]")].map((node) => {
          const { bottom, height, left, right, top, width } =
            node.getBoundingClientRect();
          const mark = node.querySelector("[data-mark]");
          return {
            name: node.dataset.card,
            left,
            top,
            right,
            bottom,
            ratio: height / width,
            drawn: !!node.querySelector("img")?.naturalWidth,
            marked: mark && mark.getBoundingClientRect().toJSON(),
            nameEnd: node.querySelector("[data-name]")?.getBoundingClientRect()
              .bottom,
          };
        }),
      );
      const { companion, main = [], side = [] } = data.deck ?? {};
      const expected = data.card
        ? [data.card]
        : [...main, ...(companion ? [companion] : []), ...side];
      assert.deepEqual(
        boxes.map((box) => [box.name, box.drawn]),
        expected.map((card) => [
          card.name,
          !!card.image && !card.image.includes("missing"),
        ]),
        `${name}: cards or their pictures are missing`,
      );
      const floor = kind === "card" ? 1052 : 1080 - 48;
      for (const [index, box] of boxes.entries()) {
        const about = `${name}: ${box.name}`;
        assert(Math.abs(box.ratio - 88 / 63) < 0.01, `${about} is stretched`);
        if (box.marked) {
          const { bottom, left, right, top } = box.marked;
          assert(
            box.drawn || box.nameEnd <= top,
            `${about}: its mark covers its name`,
          );
          assert(
            left >= box.left && right <= box.right,
            `${about}: its mark is wider than the card`,
          );
          assert(
            !box.drawn || (box.bottom - bottom) / (box.bottom - box.top) > 0.12,
            `${about}: its mark covers the artist line`,
          );
        }
        assert(
          box.left >= 0 &&
            box.top >= 0 &&
            box.right <= page.viewportSize().width &&
            box.bottom <= floor,
          `${about} is cut off`,
        );
        for (const other of boxes.slice(index + 1))
          assert(
            box.right <= other.left ||
              other.right <= box.left ||
              box.bottom <= other.top ||
              other.bottom <= box.top,
            `${about} is under ${other.name}`,
          );
      }
    }

    if (name === "standings-timed") {
      for (const rank of ["01", "17", "01"])
        await page.getByText(rank, { exact: true }).waitFor({ timeout: 3000 });
    }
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
