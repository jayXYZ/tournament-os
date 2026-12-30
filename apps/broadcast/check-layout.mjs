// Run `pnpm build` first, or `pnpm perf:broadcast` at the root for both. Opens the built page in
// Chromium with a saved copy instead of a server, and checks what a unit test
// cannot: camera areas are see-through, text stays in its box, and a source
// that refreshes with no internet still shows its last picture.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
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

const server = await preview({
  root: import.meta.dirname,
  logLevel: "error",
  preview: { host: "127.0.0.1", port: 0 },
});
const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
const browser = await chromium.launch();
// Saved once, so a refresh fails if the page loses its saved copy.
const saved = (kind, data) => ({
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
});

// Pictures come back from the browser's own cache, which Playwright turns off
// for a page with routes. So a local server stands in for Scryfall here.
async function checkPicturesOffline() {
  const files = createServer((_, response) => {
    response.writeHead(200, {
      "Cache-Control": "public, max-age=31536000",
      "Content-Type": "image/png",
    });
    response.end(pictureFile);
  });
  await new Promise((resolve) => files.listen(0, "127.0.0.1", resolve));
  const host = `http://127.0.0.1:${files.address().port}`;
  try {
    for (const name of ["deck-80", "card"]) {
      const { kind } = cases[name];
      const data = JSON.parse(
        JSON.stringify(cases[name].data).replaceAll(
          "https://cards.scryfall.io",
          host,
        ),
      );
      const context = await browser.newContext({
        storageState: saved(kind, data),
      });
      await context.routeWebSocket(/.*/, () => {});
      const page = await context.newPage();
      const drawn = async () => {
        await page.locator("[data-card]").first().waitFor({ timeout: 13_000 });
        return await page.evaluate(
          () =>
            [...document.querySelectorAll("[data-card] img")].filter(
              (image) => image.naturalWidth,
            ).length,
        );
      };
      await page.goto(`${origin}/o/${kind}/TEST`);
      const online = await drawn();
      assert.equal(
        online,
        kind === "card" ? 1 : data.deck.main.length + data.deck.side.length + 1,
      );
      await page.evaluate(() => navigator.serviceWorker.ready);
      await context.setOffline(true);
      await page.reload();
      assert.equal(await drawn(), online, `${name}: pictures lost offline`);
      await context.close();
      console.log(`${name} offline: ok`);
    }
  } finally {
    files.closeAllConnections();
    files.close();
  }
}

try {
  await checkPicturesOffline();
  for (const [name, { data, kind }] of Object.entries(cases)) {
    const isMatch = kind === "match";
    const isClock = kind === "timer";
    const context = await browser.newContext({
      viewport: isClock
        ? { width: 640, height: 240 }
        : kind === "card"
          ? { width: 757, height: 1052 }
          : { width: 1920, height: 1080 },
      storageState: saved(kind, data),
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
